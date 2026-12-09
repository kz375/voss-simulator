import { ArrowDownToLine, ArrowUpFromLine, ListOrdered, PackagePlus, Plus, Trash2, X } from 'lucide-react'
import { loaders, stationOf, type LoaderAction, type LoadStock, type PinColor } from '../core/field'
import { actionNotes, describeAction } from '../core/loading'
import { f2 } from '../ui/Telemetry'
import type { Studio } from './useStudio'

const pinNames = { red: 'Red/yellow', blue: 'Blue/yellow', yellow: 'Yellow/yellow', any: 'Any pin' } as const
const short = (i: number) => (loaders[i].color === 'red' ? 'Red ' : 'Blue ') + (loaders[i].y > 0 ? 'N' : 'S')
const stockText = (s: LoadStock) => 'Cups ' + s.cups + ' · R/Y pins ' + s.red + ' · B/Y ' + s.blue + ' · Y/Y ' + s.yellow
const stockTotal = (s: LoadStock) => s.cups + s.red + s.blue + s.yellow

/**
 * Loader bar on the 3D view: drop Match Loads into a loader through its top, and raise or lower it. During a run
 * each click happens at the current time; before a run it goes into the plan, in place at the start.
 */
export function LoaderBar({ s }: { s: Studio }) {
  if (!s.loadsEnabled) return null
  const o = s.liveSim?.options ?? s.activeOptions, layout = o.layout
  const station = stationOf(layout, s.loaderPick), stock = s.loadStock.stock[station]
  const left = stockTotal(s.loadStock.stock.red) + stockTotal(s.loadStock.stock.blue)
  if (!s.showLoads) return <button className="loader-chip" onClick={() => s.setShowLoads(true)} title="Match loads and loaders">
    <PackagePlus size={14}/>Match loads<b>{left} left</b></button>
  const warn = actionNotes(o.mode, layout, o.start.x, { time: 0, loader: s.loaderPick, action: 'cup' })
  const raised = s.loaderRaised(s.loaderPick)
  const replay = s.isReplay && !s.liveSim
  const pins = [...(['red', 'blue', 'yellow'] as const).filter(c => stock[c] > 0), ...(s.onArrival ? ['any' as const] : [])]
  const pin = pins.includes(s.loadPin) ? s.loadPin : pins[0]
  const go = (a: LoaderAction['action']) => s.loadNow(a, pin)
  const queued = s.liveSim ? s.liveSim.waitingAt(s.loaderPick) : s.loadActions.filter(a => a.on === 'arrive' && a.loader === s.loaderPick).length
  return <section className="loader-bar" aria-label="Match loads">
    <div className="loader-head"><b>Match loads</b><span>{s.liveSim ? 'Live · at ' + f2(s.elapsed) + ' s' : replay ? 'Replay · new plan' : 'Before the run · at 0 s'}</span>
      <button className="icon" title="Plan list" aria-label="Plan list" onClick={() => { s.setSelectedTab('loads'); s.setPanel('field') }}><ListOrdered size={13}/></button>
      <button className="icon" title="Close" aria-label="Close match loads" onClick={() => s.setShowLoads(false)}><X size={13}/></button></div>
    <div className="loader-pick" role="radiogroup" aria-label="Loader">{loaders.map(l =>
      <button key={l.i} role="radio" aria-checked={s.loaderPick === l.i} className={'loader-' + l.color + (s.loaderPick === l.i ? ' active' : '')}
        onClick={() => s.setLoaderPick(l.i)}>{short(l.i)}{s.loaderRaised(l.i) ? ' ↑' : ''}</button>)}</div>
    <div className="loader-actions">
      <select aria-label="Pin type" value={pin ?? ''} disabled={!pin} onChange={e => s.setLoadPin(e.target.value as PinColor | 'any')}>
        {pins.length ? pins.map(c => <option key={c} value={c}>{pinNames[c]}{c === 'any' ? ' (own color first)' : ' (' + stock[c] + ')'}</option>) : <option value="">No pins left</option>}
      </select>
      <button disabled={!pin} onClick={() => go('pin')}>Pin</button>
      <button disabled={!stock.cups} onClick={() => go('cup')}>Cup</button>
      <button disabled={!pin || !stock.cups} onClick={() => go('stack')}>Pin in cup</button>
      <button onClick={() => go(raised ? 'lower' : 'raise')} title={raised ? 'Lower the tube' : 'Raise the tube'}>
        {raised ? <ArrowDownToLine size={13}/> : <ArrowUpFromLine size={13}/>}{raised ? 'Lower' : 'Raise'}</button>
    </div>
    <label className="loader-arrive"><input type="checkbox" checked={s.opensOnArrival(s.loaderPick)} disabled={Boolean(s.liveSim) && s.opensOnArrival(s.loaderPick)}
      onChange={e => s.setOpensOnArrival(s.loaderPick, e.target.checked)}/>
      Open {loaders[s.loaderPick].name} when the robot arrives (the tube goes up while the robot is in the Load Zone)</label>
    <label className="loader-arrive"><input type="checkbox" checked={s.onArrival} onChange={e => s.setOnArrival(e.target.checked)}/>
      Load after the robot’s visit (once it has taken what was there and left, the next load goes in)</label>
    {queued > 0 && <p className="loader-queue">{queued} waiting for the robot at {loaders[s.loaderPick].name}</p>}
    <div className="loader-foot"><span>{station === 'red' ? 'Red' : 'Blue'} station · {stockText(stock)}</span>
      {s.loadActions.length > 0 && <span>{s.loadActions.length} in {s.liveSim ? 'this run' : 'the plan'}</span>}</div>
    {warn.map((n, i) => <p key={i} className="loader-warn">{n.rule} · {n.text.replace(/^[^:]*: /, '')}</p>)}
  </section>
}

/** Field setup → Match loads: the plan, as a list to edit. */
export function LoadPlan({ s }: { s: Studio }) {
  const { options, canConfigure } = s
  const plan = options.loads ?? []
  const layout = options.layout
  const refused = s.liveSim || s.isReplay ? [] : s.loadStock.refused
  const set = (i: number, change: Partial<LoaderAction>) => s.setLoads(plan.map((a, n) => n === i ? { ...a, ...change } : a))
  const runLoads = s.result?.options.loads
  return <>
    <p>Match Loads dropped in through the top of a loader, and loaders raised or lowered, at match times. 0 s means in place before the start. Click <b>Pin</b>, <b>Cup</b> or <b>Pin in cup</b> on the 3D view to add to this list, or during a run to load live (the run keeps them; <b>Use the last run’s loads</b> copies them here).</p>
    {layout === 'relative' ? <p className="muted">Pick the Match or Skills layout to use the loaders.</p> : <>
      <div className="table-scroll"><table className="load-table"><thead><tr><th>When</th><th>Time s</th><th>Loader</th><th>What</th><th>Pin</th><th/></tr></thead><tbody>
        {plan.map((a, i) => <tr key={i} className={refused.includes(a) ? 'bad' : ''} title={refused.includes(a) ? 'None left in the station: not loaded' : describeAction(a)}>
          <td><select value={a.on ?? 'time'} disabled={!canConfigure} aria-label="When" onChange={e => set(i, { on: e.target.value === 'arrive' ? 'arrive' : undefined })}>
            <option value="time">At a time</option><option value="arrive">Robot arrives</option></select></td>
          <td>{a.on === 'arrive' ? '—' : <input type="number" step="0.1" min="0" max="90" value={a.time} disabled={!canConfigure} aria-label="Time" onChange={e => set(i, { time: Math.max(0, Number(e.target.value) || 0) })}/>}</td>
          <td><select value={a.loader} disabled={!canConfigure} aria-label="Loader" onChange={e => set(i, { loader: Number(e.target.value) })}>{loaders.map(l => <option key={l.i} value={l.i}>{l.name}</option>)}</select></td>
          <td><select value={a.action} disabled={!canConfigure} aria-label="Action" onChange={e => { const action = e.target.value as LoaderAction['action']; set(i, { action, pin: action === 'pin' || action === 'stack' ? a.pin ?? 'red' : undefined }) }}>
            <option value="pin">Pin</option><option value="cup">Cup</option><option value="stack">Pin in cup</option><option value="raise">Raise</option><option value="lower">Lower</option></select></td>
          <td>{a.action === 'pin' || a.action === 'stack' ? <select value={a.pin ?? 'yellow'} disabled={!canConfigure} aria-label="Pin type" onChange={e => set(i, { pin: e.target.value as PinColor | 'any' })}>
            {(['red', 'blue', 'yellow', 'any'] as const).map(c => <option key={c} value={c}>{pinNames[c]}</option>)}</select> : '—'}</td>
          <td><button className="icon" title="Remove" aria-label="Remove" disabled={!canConfigure} onClick={() => s.setLoads(plan.filter((_, n) => n !== i))}><Trash2 size={13}/></button></td>
        </tr>)}
      </tbody></table></div>
      {!plan.length && <p className="muted">No loads planned.</p>}
      {plan.some(a => a.on === 'arrive') && <p className="muted">“Robot arrives” · Raise: the tube goes up while the robot is in the loader’s Load Zone and down when it leaves. Other “Robot arrives” loads go in one at a time, in list order for each loader: after the robot has been and left with the loader empty, once the tube is down. They are skipped when the station has run out.</p>}
      {(s.result?.loaded?.length ?? 0) > 0 && <><h3>Last run</h3><p className="muted">{s.result!.loaded!.map(a => f2(a.time) + ' s ' + describeAction(a)).join(' · ')}</p></>}
      <div className="dialog-actions">
        <button disabled={!canConfigure} onClick={() => s.setLoads([...plan, { time: plan.at(-1)?.time ?? 0, loader: s.loaderPick, action: 'stack', pin: layout === 'skills' ? 'red' : stationOf(layout, s.loaderPick) }])}><Plus size={14}/> Add</button>
        <button disabled={!canConfigure || !plan.length} onClick={() => s.setLoads([...plan].sort((a, b) => a.time - b.time))}>Sort by time</button>
        <button disabled={!canConfigure || !plan.length} onClick={() => s.setLoads([])}>Clear</button>
        <button disabled={!canConfigure || !runLoads?.length || runLoads === options.loads} onClick={s.keepRunLoads}>Use the last run’s loads</button>
        <button className="primary" onClick={() => s.saveSettings()}>Save</button>
      </div>
      <p className="muted">{(['red', 'blue'] as const).filter(c => layout === 'match' || c === 'red').map(c => (c === 'red' ? 'Red' : 'Blue') + ' station left: ' + stockText(s.loadStock.stock[c])).join(' · ')}</p>
      <p className="muted">{layout === 'skills' ? 'Robot Skills: 3 red/yellow pins, 4 blue/yellow pins and 7 cups, loaded at the red loaders at any time (RSC2, RSC4).'
        : 'Match: each alliance has 10 cups, 10 alliance/yellow pins and one yellow/yellow pin; they go in only during the Driver Controlled Period, at the alliance’s own loaders (SG11). Use the Driver mode to load during a run.'}
        {' '}Robots take loads only from the opening under the tube. The Collisions tab lists the rule checks of each run.</p>
    </>}
  </>
}
