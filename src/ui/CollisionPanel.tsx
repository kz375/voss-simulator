import { collisionSeverity, preloadId, severityLabel, type Collision, type Severity } from '../core/collision'
import type { Options } from '../core/simulation'
import { f2 } from './Telemetry'

const names: Record<string, string> = { 'North wall': '北侧围栏', 'South wall': '南侧围栏', 'East wall': '东侧围栏', 'West wall': '西侧围栏' }

export function collisionName(id: string) {
  if (Object.prototype.hasOwnProperty.call(names, id)) return names[id]
  if (id===preloadId) return 'Preload Pin'
  if (/^p\d+$/.test(id)) return 'Pin ' + id
  if (/^c\d+$/.test(id)) return 'Cup ' + id
  if (/^G\d+$/.test(id)) return 'Goal ' + id
  return id
}

type Props = {
  options: Options; collisions: Collision[]; selected?: Collision; active: boolean; canRun: boolean; canSeek: boolean;
  onSelect: (hit: Collision) => void; onRun: () => void;
}
export default function CollisionPanel({options, collisions, selected, active, canRun, canSeek, onSelect, onRun}:Props) {
  const enabled = options.physics === 'physics' && options.layout !== 'relative'
  const counts = collisions.reduce((n, hit) => { n[collisionSeverity(hit)]++; return n }, { hit: 0, bump: 0, ok: 0 } as Record<Severity, number>)
  return <section className="collision-report" aria-label="碰撞记录">
    <div className="collision-summary">
      <span>{enabled ? (options.layout==='match'?'Match':'Skills')+' · 实体物理' : '场地实体碰撞未启用'}</span>
      {collisions.length > 0 && <span className="collision-counts">
        {(['hit','bump','ok'] as Severity[]).map(s => <span key={s} className={'sev sev-'+s}>{severityLabel[s]} {counts[s]}</span>)}
      </span>}
      <button onClick={onRun} disabled={!canRun}>运行 Match 碰撞检查</button>
    </div>
    {collisions.length > 0 ? <div className="ordered-list collision-list">
      <div className="collision-row collision-head">
        <span>时间</span><span>接触对象</span><span>车体部位</span><span title="接触开始后 35 ms 内的水平冲量">初始冲量</span><span>撞前法向车速</span><span>接触点 X / Y / Z</span>
      </div>
      {collisions.map((hit, i) => { const sev = collisionSeverity(hit); return <button key={i} title={severityLabel[sev]} className={'collision-row row-'+sev+(hit===selected?' selected':'')} data-testid="collision-event" onClick={()=>onSelect(hit)} aria-pressed={hit===selected} disabled={!canSeek}>
        <code>{f2(hit.time,3)} s</code><span><i className={'sev-dot sev-'+sev}/>{collisionName(hit.with)}</span><span>{hit.part??'车体'}</span>
        <code>{hit.impulseNs===undefined?'—':f2(hit.impulseNs,3)+' N·s'}</code>
        <code>{hit.approachMmps===undefined?'—':f2(hit.approachMmps,0)+' mm/s'}</code>
        <code>{hit.point ? [hit.point.x, hit.point.y, hit.point.z].map(value=>f2(value,1)).join(' / ')+' mm' : '—'}</code>
      </button> })}
    </div> : <p className="collision-empty">{enabled ? (active?'等待接触记录。':'此运行没有碰撞记录。') : '使用 Match 或 Skills 的 Physics 模式检查赛件与车体接触。'}</p>}
  </section>
}
