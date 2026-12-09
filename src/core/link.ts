/**
 * Link between VOSS and the Auto Viewer (both on kz375.github.io, so they share BroadcastChannel and localStorage).
 * The same code runs in both pages: this file is the source, and the Auto Viewer carries a copy transpiled to plain
 * JavaScript (between its "voss-link" markers). Keep LINK_VERSION in step when the messages change.
 *
 * - Presence: each page says hello on load, when it becomes visible and every few seconds, and bye when it closes,
 *   so a page knows whether the other one is open (and which tab was used last) at the moment of a click.
 * - Hand-over to an open tab: an offer addressed to that tab; it takes the data and answers with an ack. No reload.
 * - Hand-over to a new tab: the data waits in localStorage under link.pending.<id> (with its time), the new tab is
 *   opened with ?link=<id>, takes it and answers with an ack. If storage was full, the new tab asks for it by id.
 * - Every hand-over ends in a result: ok, or blocked (pop-up), no-answer, timeout, version (refresh the other page)
 *   or refused (the other page said why).
 * - Pending entries older than two minutes, and the keys of the old hand-over (voss.run, vav.toSim), are removed.
 */
export const LINK_VERSION = 1
export const LINK_CHANNEL = 'kz375-voss-link'
export const PENDING_PREFIX = 'link.pending.'
export const PENDING_MAX_AGE_MS = 120000
export const LEGACY_KEYS = ['voss.run', 'vav.toSim']
const PEER_ALIVE_MS = 10000
const HEARTBEAT_MS = 4000
const TAB_ACK_MS = 2500
const NEW_TAB_ACK_MS = 20000
const FETCH_WAIT_MS = 2500

export type LinkApp = 'voss' | 'vav'
export type LinkFailure = 'blocked' | 'no-answer' | 'timeout' | 'version' | 'refused'
export type LinkResult = { ok: true; via: 'tab' | 'new-tab'; detail?: string } | { ok: false; reason: LinkFailure; detail?: string }
export type Received = { ok: boolean; reason?: string; detail?: string }
type Msg = {
  v: number; app: LinkApp; tab: string; t: 'hello' | 'who' | 'bye' | 'offer' | 'ack' | 'fetch'
  id?: string; to?: string; visible?: boolean; data?: unknown; ok?: boolean; reason?: string; detail?: string; appVersion?: string
}
export type LinkStorage = { getItem(k: string): string | null; setItem(k: string, v: string): void; removeItem(k: string): void; key(i: number): string | null; readonly length: number }
type Channel = { postMessage(m: unknown): void; close(): void; onmessage: ((e: { data: unknown }) => void) | null }
export type LinkOptions = {
  app: LinkApp; appVersion: string
  /** The other page's address (the new tab opens there with ?link=<id>). */
  peerUrl: string
  /** Takes data handed over by the other page; its answer goes back as the ack. */
  onReceive: (data: unknown) => Received | Promise<Received>
  storage?: LinkStorage; channel?: Channel; now?: () => number
  open?: (url: string) => unknown; visible?: () => boolean; heartbeat?: boolean
}
export type Peer = { tab: string; app: LinkApp; seen: number; visible: boolean; v: number; appVersion?: string }

const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4)

export function createLink(o: LinkOptions) {
  const storage: LinkStorage | undefined = o.storage ?? (typeof localStorage !== 'undefined' ? localStorage : undefined)
  const now = o.now ?? (() => Date.now())
  const visible = o.visible ?? (() => typeof document === 'undefined' || document.visibilityState !== 'hidden')
  const channel: Channel | undefined = o.channel ?? (typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel(LINK_CHANNEL) as unknown as Channel : undefined)
  const tab = uid(), other: LinkApp = o.app === 'voss' ? 'vav' : 'voss'
  const peers = new Map<string, Peer>()
  const waiting = new Map<string, (m: Msg) => void>()
  /** Data offered to a new tab whose storage copy could not be written: handed over when it asks by id. */
  const held = new Map<string, unknown>()
  const post = (m: Omit<Msg, 'v' | 'app' | 'tab'>) => channel?.postMessage({ v: LINK_VERSION, app: o.app, tab, appVersion: o.appVersion, ...m })

  async function receive(data: unknown, id: string) {
    let answer: Received
    try { answer = await o.onReceive(data) } catch (e) { answer = { ok: false, reason: 'error', detail: e instanceof Error ? e.message : String(e) } }
    post({ t: 'ack', id, ok: answer.ok, reason: answer.reason, detail: answer.detail })
    return answer
  }
  if (channel) channel.onmessage = e => {
    const m = e.data as Msg
    if (!m || typeof m !== 'object' || m.tab === tab) return
    if (m.t === 'ack' && m.id) { waiting.get(m.id)?.(m); return }
    if (m.app !== other) return
    if (m.v !== LINK_VERSION) {
      // The other page runs another version of the link: tell it, so it can ask for a refresh instead of waiting.
      if (m.t === 'offer' && m.to === tab && m.id) post({ t: 'ack', id: m.id, ok: false, reason: 'version', detail: 'link ' + m.v + ' vs ' + LINK_VERSION })
      return
    }
    if (m.t === 'hello' || m.t === 'who') peers.set(m.tab, { tab: m.tab, app: m.app, seen: now(), visible: Boolean(m.visible), v: m.v, appVersion: m.appVersion })
    if (m.t === 'who') post({ t: 'hello', visible: visible() })
    if (m.t === 'bye') peers.delete(m.tab)
    if (m.t === 'offer' && m.to === tab && m.id) {
      // An answer to our fetch goes to takeFromUrl, which takes it and answers; any other offer is taken here.
      const fetching = waiting.get('offer:' + m.id)
      if (fetching) fetching(m); else void receive(m.data, m.id)
    }
    if (m.t === 'fetch' && m.id && held.has(m.id)) post({ t: 'offer', id: m.id, to: m.tab, data: held.get(m.id) })
  }
  const wait = (key: string, ms: number) => new Promise<Msg | undefined>(resolve => {
    const timer = setTimeout(() => { waiting.delete(key); resolve(undefined) }, ms)
    waiting.set(key, m => { clearTimeout(timer); waiting.delete(key); resolve(m) })
  })
  const fromAck = (m: Msg | undefined, via: 'tab' | 'new-tab', none: LinkFailure): LinkResult =>
    !m ? { ok: false, reason: none } : m.ok ? { ok: true, via, detail: m.detail }
      : { ok: false, reason: m.reason === 'version' ? 'version' : 'refused', detail: m.detail ?? m.reason }

  /** The open page of the other app, if any: the visible one first, else the one heard from last. */
  function peer() {
    const alive = [...peers.values()].filter(p => p.app === other && now() - p.seen < PEER_ALIVE_MS)
    return alive.sort((a, b) => Number(b.visible) - Number(a.visible) || b.seen - a.seen)[0]
  }
  /**
   * Hand data to the other page. Call it straight from the click: when no page is open a new tab is opened, which a
   * browser allows only during the click. forceNew opens a new tab even if a page answered hello (Retry).
   */
  function send(data: unknown, forceNew = false): Promise<LinkResult> {
    const id = uid(), p = forceNew ? undefined : peer()
    if (p) {
      const answer = wait(id, TAB_ACK_MS)
      post({ t: 'offer', id, to: p.tab, data })
      return answer.then(m => { if (!m) peers.delete(p.tab); return fromAck(m, 'tab', 'no-answer') })
    }
    try { storage?.setItem(PENDING_PREFIX + id, JSON.stringify({ v: LINK_VERSION, ts: now(), from: o.app, data })) } catch { held.set(id, data) }
    if (!storage) held.set(id, data)
    const sep = o.peerUrl.includes('?') ? '&' : '?'
    const win = (o.open ?? ((url: string) => window.open(url, '_blank')))(o.peerUrl + sep + 'link=' + encodeURIComponent(id))
    if (!win) {
      try { storage?.removeItem(PENDING_PREFIX + id) } catch { /* nothing to remove */ }
      held.delete(id)
      return Promise.resolve({ ok: false, reason: 'blocked' })
    }
    return wait(id, NEW_TAB_ACK_MS).then(m => {
      held.delete(id)
      try { storage?.removeItem(PENDING_PREFIX + id) } catch { /* already taken */ }
      return fromAck(m, 'new-tab', 'timeout')
    })
  }
  /**
   * A page opened with ?link=<id> takes what waits for it (from storage, or by asking the sender) and answers.
   * Returns undefined when the address has no link id.
   */
  async function takeFromUrl(search: string): Promise<Received | undefined> {
    const id = new URLSearchParams(search).get('link')
    if (!id) return undefined
    let raw: string | null = null
    try { raw = storage?.getItem(PENDING_PREFIX + id) ?? null; storage?.removeItem(PENDING_PREFIX + id) } catch { raw = null }
    if (raw) {
      let entry: { v?: number; data?: unknown } = {}
      try { entry = JSON.parse(raw) } catch { /* damaged: treated as missing */ }
      if (entry.v !== undefined && entry.v !== LINK_VERSION) {
        post({ t: 'ack', id, ok: false, reason: 'version', detail: 'link ' + entry.v + ' vs ' + LINK_VERSION })
        return { ok: false, reason: 'version' }
      }
      if ('data' in entry) return receive(entry.data, id)
    }
    const offered = wait('offer:' + id, FETCH_WAIT_MS)
    post({ t: 'fetch', id })
    const m = await offered
    if (!m) return { ok: false, reason: 'missing' }
    return receive(m.data, id)
  }
  /** Remove hand-overs nobody took (older than two minutes) and the keys of the old hand-over. */
  function cleanup(keepLegacy = false) {
    if (!storage) return
    const keys: string[] = []
    try { for (let i = 0; i < storage.length; i++) { const k = storage.key(i); if (k) keys.push(k) } } catch { return }
    for (const k of keys) {
      try {
        if (k.startsWith(PENDING_PREFIX)) {
          const ts = Number(JSON.parse(storage.getItem(k) ?? '{}').ts)
          if (!(now() - ts < PENDING_MAX_AGE_MS)) storage.removeItem(k)
        } else if (!keepLegacy && LEGACY_KEYS.includes(k)) storage.removeItem(k)
      } catch { try { storage.removeItem(k) } catch { /* ignore */ } }
    }
  }
  post({ t: 'who', visible: visible() })
  let timer: ReturnType<typeof setInterval> | undefined
  const onVisible = () => post({ t: 'hello', visible: visible() })
  const onHide = () => post({ t: 'bye' })
  if (o.heartbeat !== false) {
    timer = setInterval(onVisible, HEARTBEAT_MS)
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisible)
    if (typeof window !== 'undefined') window.addEventListener('pagehide', onHide)
  }
  function close() {
    onHide()
    if (timer) clearInterval(timer)
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisible)
    if (typeof window !== 'undefined') window.removeEventListener('pagehide', onHide)
    channel?.close()
  }
  return { tab, send, takeFromUrl, cleanup, peer, close }
}
export type Link = ReturnType<typeof createLink>

/** What to tell the user about a result (in English, as the rest of VOSS). */
export function linkMessage(r: LinkResult, target: string) {
  if (r.ok) return r.via === 'tab' ? 'Sent to the open ' + target + ' tab' : 'Opened in a new ' + target + ' tab'
  switch (r.reason) {
    case 'blocked': return 'The browser blocked the new tab. Allow pop-ups for this site, then retry.'
    case 'no-answer': return 'The open ' + target + ' tab did not answer. Retry opens a new tab.'
    case 'timeout': return 'The new ' + target + ' tab did not answer. It may still be loading; retry or refresh it.'
    case 'version': return 'The ' + target + ' tab runs an older version. Refresh it, then retry.'
    case 'refused': return target + ' could not take the run' + (r.detail ? ': ' + r.detail : '') + '.'
  }
}
