import { useMemo, useState } from 'react'
import type { Frame, Replay } from '../core/simulation'
import { codeDescription } from '../core/runtime'

const metric = {
  '行驶速度': { field: 'speed', unit: 'mm/s', color: '#ffd85f' },
  '位置误差': { field: 'error', unit: 'mm / °', color: '#f78c98' },
  '航向误差': { field: 'headingError', unit: '°', color: '#57cced' },
  '左侧输出': { field: 'left', unit: '% / V', color: '#a892ff' },
  '右侧输出': { field: 'right', unit: '% / V', color: '#67e5a5' },
  'PID P': { field: 'proportional', unit: '%', color: '#ffd85f' },
  'PID D': { field: 'derivative', unit: '%', color: '#f78c98' },
  '升降位置': { field: 'lift', unit: 'turn', color: '#f5a0df' },
} as const
export const f2 = (n: number, digits=2) => Number.isFinite(n) ? n.toFixed(digits) : '—'
export function Chart({ frames, onSeek, time }: {frames:Frame[]; onSeek:(t:number)=>void;time:number}) {
  const [key,setKey]=useState<keyof typeof metric>('行驶速度')
  const [zoom,setZoom]=useState(false)
  const [hover,setHover]=useState<number>()
  const selected=metric[key]
  const graph = useMemo(()=>{
    const minT=zoom?Math.max(0,(frames.at(-1)?.time??0)-5):0
    const maxT=Math.max(1,frames.at(-1)?.time??0)
    const points=frames.flatMap(f=>f.time>=minT && f[selected.field]!==null?[[f.time,Number(f[selected.field])]]:[])
    const max=Math.max(1,...points.map(p=>p[1]))
    const min=Math.min(0,...points.map(p=>p[1]))
    const x=(t:number)=>40+(t-minT)/(maxT-minT)*940
    const y=(v:number)=>126-(v-min)/(max-min)*103
    return {min,max,points,minT,maxT,x,y,path:points.map(([t,v],i)=>(i?'L':'M')+x(t).toFixed(2)+' '+y(v).toFixed(2)).join(' ')}
  },[frames,selected,zoom])
  const cursor=hover??time
  const value=graph.points.reduce<number[]|undefined>((best,p)=>!best||Math.abs(p[0]-cursor)<Math.abs(best[0]-cursor)?p:best,undefined)
  return <div className="chart">
    <div className="chart-legend"><select aria-label="遥测指标" value={key} onChange={e=>setKey(e.target.value as keyof typeof metric)}>{Object.keys(metric).map(k=><option key={k}>{k}</option>)}</select>
      <button className={zoom?'active':''} onClick={()=>setZoom(!zoom)}>近 5 秒</button>
      <span>{value?f2(value[1])+' '+selected.unit+' ／ '+f2(cursor)+' s':'等待运行数据'}</span>
    </div>
    <svg viewBox="0 0 1000 150" preserveAspectRatio="none" role="img" aria-label="实时遥测曲线"
      onPointerMove={e=>{const b=e.currentTarget.getBoundingClientRect(); setHover(Math.max(graph.minT,Math.min(graph.maxT,graph.minT+((e.clientX-b.left)/b.width*1000-40)/940*(graph.maxT-graph.minT))))}}
      onPointerLeave={()=>setHover(undefined)} onClick={()=>hover!==undefined&&onSeek(hover)}>
      {[24,50,76,102,127].map(y=><line key={y} x1="40" x2="980" y1={y} y2={y} stroke="#2a323e"/>)}
      {Array.from({length:11},(_,i)=><line key={i} x1={40+i*94} x2={40+i*94} y1="21" y2="128" stroke="#242e3c"/>)}
      <text x="3" y="27" fill="#8d99ac" fontSize="15">{f2(graph.max,0)}</text><text x="3" y="128" fill="#8d99ac" fontSize="15">{f2(graph.min,0)}</text>
      <text x="40" y="145" fill="#8d99ac" fontSize="13">{f2(graph.minT,1)} s</text><text x="935" y="145" fill="#8d99ac" fontSize="13">{f2(graph.maxT,1)} s</text>
      <path d={graph.path} fill="none" stroke={selected.color} strokeWidth="2" vectorEffect="non-scaling-stroke"/>
      {cursor>=graph.minT&&cursor<=graph.maxT&&graph.points.length>0&&<line x1={graph.x(cursor)} x2={graph.x(cursor)} y1="20" y2="128" stroke="#d3dbea" strokeDasharray="3 4"/>}
    </svg>
  </div>
}
export function Logs({ logs,onSeek }: {logs:Replay['logs'];onSeek:(time:number)=>void}) {
  return <div className="ordered-list">{logs.length===0&&<p className="muted">运行后的动作结果会出现在这里。</p>}
    {[...logs].reverse().map((l,i)=><button className="log-row" key={i} onClick={()=>onSeek(l.time)}><code>{f2(l.time)} s</code><b>{l.tag}</b><span>{codeDescription[l.tag]?.[l.code]??'源码记录'}</span><code className={l.code<0?'bad':'good'}>{l.code}</code><code>{typeof l.error==='number'?f2(l.error):l.error}</code></button>)}
  </div>
}
