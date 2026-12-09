import { collisionSeverity, partName, preloadId, severityLabel, type Collision, type RuleNote, type Severity } from '../core/collision'
import type { Options } from '../core/simulation'
import { f2 } from './Telemetry'

const names: Record<string, string> = {}

export function collisionName(id: string) {
  if (Object.prototype.hasOwnProperty.call(names, id)) return names[id]
  if (id===preloadId) return 'Preload Pin'
  if (/^p\d+$/.test(id)) return 'Pin ' + id
  if (/^c\d+$/.test(id)) return 'Cup ' + id
  if (/^m\d+$/.test(id)) return 'Match Load ' + id
  if (/^G\d+$/.test(id)) return 'Goal ' + id
  return id
}

type Props = {
  options: Options; collisions: Collision[]; rules?: RuleNote[]; selected?: Collision; active: boolean; canRun: boolean; canSeek: boolean;
  onSelect: (hit: Collision) => void; onRun: () => void;
}
export default function CollisionPanel({options, collisions, rules = [], selected, active, canRun, canSeek, onSelect, onRun}:Props) {
  const enabled = options.physics === 'physics' && options.layout !== 'relative'
  const counts = collisions.reduce((n, hit) => { n[collisionSeverity(hit)]++; return n }, { hit: 0, bump: 0, ok: 0 } as Record<Severity, number>)
  return <section className="collision-report" aria-label="Collision log">
    <div className="collision-summary">
      <span>{enabled ? (options.layout==='match'?'Match':'Skills')+' · physics' : 'Field collisions are off'}</span>
      {collisions.length > 0 && <span className="collision-counts">
        {(['hit','bump','ok'] as Severity[]).map(s => <span key={s} className={'sev sev-'+s}>{severityLabel[s]} {counts[s]}</span>)}
      </span>}
      <button onClick={onRun} disabled={!canRun}>Run Match collision check</button>
    </div>
    {rules.length > 0 && <div className="rule-notes" aria-label="Rule checks">
      {rules.map((note, i) => <button key={i} className="rule-row" data-testid="rule-note" disabled={!canSeek} onClick={()=>onSelect({ time: note.time, with: note.loader === undefined ? note.rule : 'Loader ' + (note.loader + 1) })}>
        <code>{f2(note.time,2)} s</code><b>{note.rule}</b><span>{note.text}</span></button>)}
    </div>}
    {collisions.length > 0 ? <div className="ordered-list collision-list">
      <div className="collision-row collision-head">
        <span>Time</span><span>Object</span><span>Robot part</span><span title="Horizontal impulse in the first 35 ms of contact">Impulse</span><span>Approach speed</span><span>Contact X / Y / Z</span>
      </div>
      {collisions.map((hit, i) => { const sev = collisionSeverity(hit); return <button key={i} title={severityLabel[sev]} className={'collision-row row-'+sev+(hit===selected?' selected':'')} data-testid="collision-event" onClick={()=>onSelect(hit)} aria-pressed={hit===selected} disabled={!canSeek}>
        <code>{f2(hit.time,3)} s</code><span><i className={'sev-dot sev-'+sev}/>{collisionName(hit.with)}</span><span>{partName(hit.part)}</span>
        <code>{hit.impulseNs===undefined?'—':f2(hit.impulseNs,3)+' N·s'}</code>
        <code>{hit.approachMmps===undefined?'—':f2(hit.approachMmps,0)+' mm/s'}</code>
        <code>{hit.point ? [hit.point.x, hit.point.y, hit.point.z].map(value=>f2(value,1)).join(' / ')+' mm' : '—'}</code>
      </button> })}
    </div> : <p className="collision-empty">{enabled ? (active?'Waiting for contacts.':'No contacts in this run.') : 'Use Physics mode with the Match or Skills layout to check contacts.'}</p>}
  </section>
}
