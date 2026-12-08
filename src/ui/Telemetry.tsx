import { useMemo, useState } from 'react'
import type { Frame, Replay } from '../core/simulation'
import { codeDescription } from '../core/runtime'

const metric = {
  'Speed': { field: 'speed', unit: 'mm/s', color: '#8fc79e' },
  'Position error': { field: 'error', unit: 'mm / °', color: '#e08585' },
  'Heading error': { field: 'headingError', unit: '°', color: '#86b9c8' },
  'Left output': { field: 'left', unit: '% / V', color: '#b3a6d9' },
  'Right output': { field: 'right', unit: '% / V', color: '#8fc79e' },
  'PID P': { field: 'proportional', unit: '%', color: '#d8b673' },
  'PID D': { field: 'derivative', unit: '%', color: '#e08585' },
  'Lift position': { field: 'lift', unit: 'turn', color: '#d9a3c6' },
  'Real vs simulation': { field: 'gap', unit: 'mm apart', color: '#c9a6ff' },
} as const
export const f2 = (n: number, digits=2) => Number.isFinite(n) ? n.toFixed(digits) : '—'
export function Chart({ frames, onSeek, time }: {frames:Frame[]; onSeek:(t:number)=>void;time:number}) {
  const hasGap=frames.some(f=>f.gap!==undefined)
  const [chosen,setKey]=useState<keyof typeof metric>('Speed')
  const key=chosen==='Real vs simulation'&&!hasGap?'Speed':chosen
  const choices=(Object.keys(metric) as (keyof typeof metric)[]).filter(k=>k!=='Real vs simulation'||hasGap)
  const [zoom,setZoom]=useState(false)
  const [hover,setHover]=useState<number>()
  const selected=metric[key]
  const graph = useMemo(()=>{
    const minT=zoom?Math.max(0,(frames.at(-1)?.time??0)-5):0
    const maxT=Math.max(1,frames.at(-1)?.time??0)
    const points=frames.flatMap(f=>f.time>=minT && f[selected.field]!==null && f[selected.field]!==undefined?[[f.time,Number(f[selected.field])]]:[])
    const max=Math.max(1,...points.map(p=>p[1]))
    const min=Math.min(0,...points.map(p=>p[1]))
    const x=(t:number)=>40+(t-minT)/(maxT-minT)*940
    const y=(v:number)=>126-(v-min)/(max-min)*103
    return {min,max,points,minT,maxT,x,y,path:points.map(([t,v],i)=>(i?'L':'M')+x(t).toFixed(2)+' '+y(v).toFixed(2)).join(' ')}
  },[frames,selected,zoom])
  const cursor=hover??time
  const value=graph.points.reduce<number[]|undefined>((best,p)=>!best||Math.abs(p[0]-cursor)<Math.abs(best[0]-cursor)?p:best,undefined)
  return <div className="chart">
    <div className="chart-legend"><select aria-label="Telemetry channel" value={key} onChange={e=>setKey(e.target.value as keyof typeof metric)}>{choices.map(k=><option key={k}>{k}</option>)}</select>
      <button className={zoom?'active':''} onClick={()=>setZoom(!zoom)}>Last 5 s</button>
      <span>{value?f2(value[1])+' '+selected.unit+' @ '+f2(cursor)+' s':'Waiting for data'}</span>
    </div>
    <svg viewBox="0 0 1000 150" preserveAspectRatio="none" role="img" aria-label="Telemetry chart"
      onPointerMove={e=>{const b=e.currentTarget.getBoundingClientRect(); setHover(Math.max(graph.minT,Math.min(graph.maxT,graph.minT+((e.clientX-b.left)/b.width*1000-40)/940*(graph.maxT-graph.minT))))}}
      onPointerLeave={()=>setHover(undefined)} onClick={()=>hover!==undefined&&onSeek(hover)}>
      {[24,50,76,102,127].map(y=><line key={y} x1="40" x2="980" y1={y} y2={y} stroke="#30353c"/>)}
      {Array.from({length:11},(_,i)=><line key={i} x1={40+i*94} x2={40+i*94} y1="21" y2="128" stroke="#2a2e33"/>)}
      <text x="3" y="27" fill="#7f8690" fontSize="15">{f2(graph.max,0)}</text><text x="3" y="128" fill="#7f8690" fontSize="15">{f2(graph.min,0)}</text>
      <text x="40" y="145" fill="#7f8690" fontSize="13">{f2(graph.minT,1)} s</text><text x="935" y="145" fill="#7f8690" fontSize="13">{f2(graph.maxT,1)} s</text>
      <path d={graph.path} fill="none" stroke={selected.color} strokeWidth="2" vectorEffect="non-scaling-stroke"/>
      {cursor>=graph.minT&&cursor<=graph.maxT&&graph.points.length>0&&<line x1={graph.x(cursor)} x2={graph.x(cursor)} y1="20" y2="128" stroke="#c9cdd3" strokeDasharray="3 4"/>}
    </svg>
  </div>
}
export function Logs({ logs,onSeek }: {logs:Replay['logs'];onSeek:(time:number)=>void}) {
  return <div className="ordered-list">{logs.length===0&&<p className="muted">Action results appear here after a run.</p>}
    {[...logs].reverse().map((l,i)=><button className="log-row" key={i} onClick={()=>onSeek(l.time)}><code>{f2(l.time)} s</code><b>{l.tag}</b><span>{codeDescription[l.tag]?.[l.code]??'Logged by the program'}</span><code className={l.code<0?'bad':'good'}>{l.code}</code><code>{typeof l.error==='number'?f2(l.error):l.error}</code></button>)}
  </div>
}
