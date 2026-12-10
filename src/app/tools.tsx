import { FileUp, Play, Trash2 } from 'lucide-react'
import { calibrationLimits, stepGaps, type CalibrationKey } from '../core/realrun'
import { steps as evenSteps } from '../core/jobs'
import { benchSupport, benchTests } from '../core/testbench'
import { download } from '../core/storage'
import { f2 } from '../ui/Telemetry'
import { assignmentNote, fileInput, Metric, profileLabels, ToolButton, usesLine, VIEWER_URL, weakInSim } from './shared'
import type { Studio } from './useStudio'

const pct = (n: number) => f2(n * 100, 0) + '%'

export function TimingPanel({ s }: { s: Studio }) {
  const t = s.timing?.timing
  const max = t ? Math.max(t.total, t.limitS) : 15
  return <>
    <p>Runs the whole route once without the 15 s cut-off, then shows where the time goes and which neighbouring steps use different mechanisms, so they could run together in an AND group. Uses the current start, physics and robot profile.</p>
    <p className="uses">{usesLine(s.options)}</p>
    <div className="dialog-actions"><button className="primary" disabled={!s.ready||s.busy} onClick={s.analyzeTiming}>{s.busy?'Running…':'Analyze timing'}</button>
      {s.timing&&<button onClick={()=>s.openReplay(s.timing!.replay)}>Open this run</button>}</div>
    {t&&<>
      <div className="wide-metrics">
        <Metric name="Route takes" value={f2(t.total)} unit="s"/>
        <Metric name="15 s limit" value={t.overBy>0?'+'+f2(t.overBy)+' s over':'fits ('+f2(t.limitS-t.total)+' s spare)'}/>
        <Metric name="Possible saving" value={f2(t.possible)} unit="s"/>
        <Metric name="Steps cut at 15 s" value={t.rows.filter(r=>r.overLimit).length}/>
      </div>
      {!t.finished&&<p className="bad">The route did not finish within the run budget; the numbers cover the part that ran.</p>}
      <div className="table-scroll"><table className="timing-table"><thead><tr><th>Step</th><th>Action</th><th>Uses</th><th>Start</th><th>Takes</th><th className="bar-col">0 s … {f2(max,0)} s</th></tr></thead><tbody>
        {t.rows.map(r=><tr key={r.step} className={r.overLimit?'over':''}>
          <td><code>{r.step}</code>{r.group&&<small className="tag">AND</small>}</td><td>{r.label}</td><td>{r.resources.join(' + ')||'—'}</td>
          <td>{f2(r.start)} s</td><td>{f2(r.duration)} s</td>
          <td className="bar-col"><div className="time-bar"><i style={{left:r.start/max*100+'%',width:Math.max(.4,r.duration/max*100)+'%'}}/><b style={{left:t.limitS/max*100+'%'}}/></div></td>
        </tr>)}
      </tbody></table></div>
      <h3>Where to save time</h3>
      {t.savings.length?<ol className="savings">{t.savings.slice(0,8).map((x,i)=><li key={i}><b>−{f2(x.seconds)} s</b> {x.note}</li>)}</ol>:<p className="muted">No neighbouring steps use different mechanisms.</p>}
      <p className="muted">These are hints: some actions must stay in order on the field (for example, outtake only after arriving). Taking the best non-overlapping ones saves about {f2(t.possible)} s.</p>
    </>}
  </>
}

export function BenchPanel({ s }: { s: Studio }) {
  const support = s.source ? benchSupport(s.source.program) : {}
  const r = s.bench?.results
  return <>
    <p>Runs short tests through your program’s own My Blocks (<code>TurnPID</code>, <code>PIDDrive</code>, <code>ElevatorTo</code>, <code>ArcPath…</code>) on an empty field. Each test is marked in the console with <code>#T,id,name</code> … <code>#T,id,end</code>, so the exported telemetry can be grouped the same way on the real robot.</p>
    <div className="bench-list">{benchTests.map(t=><label key={t.id} className={support[t.id]===false?'muted':''}>
      <input type="checkbox" disabled={support[t.id]===false} checked={s.benchPick.includes(t.id)} onChange={()=>s.setBenchPick(v=>v.includes(t.id)?v.filter(x=>x!==t.id):[...v,t.id])}/>
      <b>{t.id}</b> {t.name}<small>{support[t.id]===false?'This program lacks a My Block this test needs':t.note}</small></label>)}</div>
    <div className="dialog-actions"><button className="primary" disabled={!s.ready||s.busy||!s.benchPick.length} onClick={s.runBench}>Run tests</button>
      <button onClick={()=>s.setBenchPick(benchTests.map(t=>t.id))}>All</button><button onClick={()=>s.setBenchPick([])}>None</button>
      {r&&<button onClick={()=>download('voss-test-bench.json',r.map(({logs:_,...x})=>x))}>Export results</button>}</div>
    {s.running&&s.activeOptions.bench?.length&&<p>Running… watch the field. Results appear here when it finishes.</p>}
    {r&&<div className="table-scroll"><table><thead><tr><th>Test</th><th>Moves</th><th>Failed</th><th>Mean |error|</th><th>Max |error|</th><th>Mean time</th><th>Test time</th></tr></thead><tbody>
      {r.map(x=><tr key={x.id}><td><b>{x.id}</b> {x.name}</td><td>{x.count}</td><td className={x.fails?'bad':''}>{x.fails}</td>
        <td>{f2(x.meanAbsErr)}</td><td>{f2(x.maxAbsErr)}</td><td>{f2(x.meanS)} s</td><td>{f2(x.totalS,1)} s</td></tr>)}
    </tbody></table></div>}
    {r&&<details><summary>Every move</summary><div className="table-scroll"><table><thead><tr><th>Test</th><th>Type</th><th>Target</th><th>Error</th><th>Time</th><th>Result</th></tr></thead><tbody>
      {r.flatMap(x=>x.logs.map((l,i)=><tr key={x.id+i}><td>{x.id}</td><td>{l.tag}</td><td>{String(l.target)}</td><td>{typeof l.error==='number'?f2(l.error):String(l.error)}</td><td>{f2(l.duration)} s</td><td className={l.code<0?'bad':''}>{l.code}</td></tr>))}
    </tbody></table></div></details>}
    <p className="muted">Errors are in the program’s units: mm for drives, degrees for turns, turns for the lift. On the real robot, run the same moves and compare.</p>
  </>
}

export function SweepPanel({ s }: { s: Studio }) {
  const vars = s.sweepVars
  const total = vars.filter(v=>v.name&&v.values.length).reduce((n,v)=>n*v.values.length,1)
  const runs = total * s.sweepSeeds
  const known = s.source ? Object.values(s.source.program.variables) : []
  const rows = [...s.sweepRows].sort((a,b)=>a.score-b.score)
  const best = rows[0]
  // A best value sitting on the end of its range means the real optimum may lie outside it.
  const edges = best ? vars.filter(v=>v.values.length>1&&best.values[v.name]!==undefined&&(best.values[v.name]===v.values[0]||best.values[v.name]===v.values.at(-1)))
    .map(v=>v.name+(best.values[v.name]===v.values[0]?' (lowest)':' (highest)')) : []
  const setVar = (i: number, patch: Partial<{name:string;min:number;max:number;count:number}>) => s.setSweepVars(list=>list.map((v,k)=>{
    if(k!==i)return v
    const min=patch.min??v.values[0]??0, max=patch.max??v.values.at(-1)??0, count=patch.count??v.values.length
    return {name:patch.name??v.name, values:evenSteps(min,max,Math.max(1,Math.min(9,count)))}
  }))
  return <>
    <p>Tries every combination of the values below. Each combination runs the full route {s.sweepSeeds>1?s.sweepSeeds+' times (the first as-is, the rest with small random changes)':'once'}, then they are ranked by <b>score</b> = average time to finish + 2 s per failed action + 0.5 s per unexpected hit + 20 s if the route did not finish. Lower is better. Uses the current start, physics mode and robot profile.</p>
    <div className="sweep-vars">{vars.map((v,i)=><div key={i} className="sweep-row">
      <label>Variable<input list="sweep-names" value={v.name} onChange={e=>setVar(i,{name:e.target.value})}/></label>
      <label>From<input type="number" step="any" value={v.values[0]??0} onChange={e=>setVar(i,{min:Number(e.target.value)})}/></label>
      <label>To<input type="number" step="any" value={v.values.at(-1)??0} onChange={e=>setVar(i,{max:Number(e.target.value)})}/></label>
      <label>Values<input type="number" min="1" max="9" value={v.values.length} onChange={e=>setVar(i,{count:Number(e.target.value)})}/></label>
      <button onClick={()=>s.setSweepVars(list=>list.filter((_,k)=>k!==i))}>Remove</button>
      <small className="mono">{v.values.join(', ')}{v.name&&s.source?' · '+assignmentNote(s.source.program,v.name):''}</small>
      {weakInSim[v.name]&&<small className="warn-text">{weakInSim[v.name]}</small>}
    </div>)}</div>
    <datalist id="sweep-names">{known.map(n=><option key={n} value={n}/>)}</datalist>
    <div className="dialog-actions">
      <button onClick={()=>s.setSweepVars(list=>[...list,{name:'',values:[0]}])} disabled={vars.length>=4}>Add variable</button>
      <label className="inline">Runs per combination<input type="number" min="1" max="10" value={s.sweepSeeds} onChange={e=>s.setSweepSeeds(Math.max(1,Math.min(10,Number(e.target.value))))}/></label>
    </div>
    <p className="uses">{usesLine(s.options)}</p>
    <p className={runs>600?'bad':'muted'}>{total} combinations × {s.sweepSeeds} = {runs} runs{runs>600?' (limit 600)':''}. Runs in parallel in the background; you can keep using the simulator.</p>
    <div className="dialog-actions"><button className="primary" disabled={!s.ready||!!s.job||runs<1||runs>600} onClick={s.runSweep}>Start sweep</button>
      {s.job?.kind==='sweep'&&<button onClick={s.stopJobs}>Stop</button>}
      {best&&<button onClick={()=>{s.setOptions(o=>({...o,overrides:{...o.overrides,...best.values},source:'experiment'}));s.setPanel('tune')}}>Try the best in PID lab</button>}
      {rows.length>0&&<button onClick={()=>download('voss-pid-sweep.json',rows)}>Export</button>}</div>
    {s.job?.kind==='sweep'&&<><progress value={s.job.done} max={s.job.total}/><p>{s.job.done} / {s.job.total} combinations</p></>}
    {best&&<div className="info-box"><b>Best so far</b><span className="mono">{Object.entries(best.values).map(([k,v])=>k+' = '+v).join('   ')}</span><span>{f2(best.meanS)} s average · finishes {pct(best.finishRate)} · {f2(best.failsPerRun,1)} failed actions per run</span>
      {edges.length>0&&!s.job&&<span className="warn-text">At the edge of its range: {edges.join(', ')}. Widen that end of the range and sweep again; the best value may lie beyond it.</span>}</div>}
    {rows.length>0&&<div className="table-scroll"><table><thead><tr><th>#</th>{Object.keys(rows[0].values).map(k=><th key={k}>{k}</th>)}<th>Score</th><th>Avg time</th><th>Worst</th><th>Finished</th><th>Fails/run</th><th>Hits/run</th></tr></thead><tbody>
      {rows.slice(0,30).map((r,i)=><tr key={i} className={i===0?'best':''}><td>{i+1}</td>{Object.values(r.values).map((v,k)=><td key={k}>{v}</td>)}<td><b>{f2(r.score)}</b></td><td>{f2(r.meanS)} s</td><td>{f2(r.worstS)} s</td><td>{pct(r.finishRate)}</td><td>{f2(r.failsPerRun,1)}</td><td>{f2(r.hitsPerRun,1)}</td></tr>)}
    </tbody></table></div>}
    <p className="muted">Simulated results only point the way. Check the best values on the real robot before keeping them.</p>
  </>
}

export function RealPanel({ s }: { s: Studio }) {
  const real = s.real, cmp = s.realComparison, cal = s.calibration
  return <>
    <h3>Saved in VOSS</h3>
    {s.savedReal.length?<>
      <p className="muted">Runs opened from the Auto Viewer are kept here, so you can watch them again any time.</p>
      <div className="viewer-runs" role="group" aria-label="Saved real runs">{s.savedReal.map(v=>
        <div className="saved-run" key={v.key}>
          <button disabled={s.busy||!s.source||!v.run.odo.length} onClick={()=>s.watchSaved(v)}><span><Play size={13}/> {v.name}</span><small>{v.run.steps.length} steps · saved {new Date(v.saved).toLocaleString()}</small></button>
          <ToolButton icon={Trash2} title={'Remove “'+v.name+'” from VOSS'} onClick={()=>s.forgetReal(v.key)}/>
        </div>)}</div>
    </>:<p className="muted">Nothing saved yet. Runs you open from the Auto Viewer are saved here automatically.</p>}
    <h3>From the Auto Viewer</h3>
    {s.viewerList.length?<>
      <p className="muted">Runs saved in the Auto Viewer in this browser. Pick one to watch it here.</p>
      <div className="viewer-runs" role="group" aria-label="Auto Viewer runs">{s.viewerList.map(v=>
        <button key={v.id} className={real?.viewerId===v.id?'selected':''} onClick={()=>s.loadViewerRun(v)}>
          <span>{v.name}{v.note?<small> · {v.note}</small>:null}{v.run.simulated?<small className="sim-tag"> · simulated</small>:null}</span><small>{v.steps} steps · {v.samples?v.samples+' position samples':'no position samples'}</small></button>)}</div>
    </>:<p className="muted">No runs saved in the Auto Viewer in this browser yet. Record one there (or use its “Open in simulator”), or load a file below.</p>}
    <div className="dialog-actions"><button onClick={s.refreshViewerRuns}>Refresh list</button><a className="button-link" href={VIEWER_URL} target="_blank" rel="noopener">Open the Auto Viewer</a></div>
    {real&&<>
      <h3>Watch this run</h3>
      {real.simulated&&<p className="muted">Simulated run: it came from VOSS through the Auto Viewer, and is not saved with the real runs.</p>}
      <p>Plays “{real.name}” on the field: the robot moves along its recorded position (its own odometry), with the steps it ran. The lift and intake follow the step targets (estimated).</p>
      <div className="dialog-actions">
        <button className="primary" disabled={s.busy||!s.source||!real.odo.length} onClick={()=>void s.watchReal()}>{s.busy?'Preparing…':'Watch this run'}</button>
        <label className="inline"><input type="checkbox" checked={s.showGhost} onChange={()=>s.setShowGhost(v=>!v)}/> Simulated ghost (same program, same start)</label>
        <label className="inline"><input type="checkbox" checked={s.realObjects} disabled={s.options.layout==='relative'} onChange={()=>s.setRealObjects(v=>!v)}/> Field objects react (estimate)</label>
      </div>
      {!real.odo.length&&<p className="muted">This run has no #O position samples, so it cannot be played back. Step times still compare below.</p>}
      {s.options.layout==='relative'&&<p className="muted">The relative route has no field objects. Choose a match or skills layout in Field setup to see them.</p>}
    </>}
    <h3>Load a file</h3>
    <p>Load a real run recorded with the telemetry upgrade: the Auto Viewer’s JSON export, or text copied from the VEXcode console (it needs the <code>#S</code> lines; <code>#O</code> lines add the path). You can also drag the file onto the page.</p>
    <div className="dialog-actions"><button className="primary" onClick={()=>fileInput(s.realFile)}><FileUp size={16}/> Load robot log</button>
      {s.realRuns.length>1&&<select aria-label="Real run" value={s.realIndex} onChange={e=>s.setRealIndex(Number(e.target.value))}>{s.realRuns.map((r,i)=><option key={i} value={i}>{r.name} · {r.steps.length} steps</option>)}</select>}
      {real&&<label className="inline"><input type="checkbox" checked={s.showReal} onChange={()=>s.setShowReal(v=>!v)}/> Show real path on the field</label>}</div>
    {real&&<div className="wide-metrics">
      <Metric name="Steps" value={real.steps.length}/><Metric name="Path samples" value={real.odo.length}/>
      <Metric name="Last step ends" value={f2(Math.max(0,...real.steps.map(x=>x.end)))} unit="s"/>
      {real.info&&<><Metric name="Battery" value={real.info.battery} unit="%"/><Metric name="imuScale" value={real.info.imuScale}/><Metric name="mm per turn" value={real.info.mmPerTurn}/></>}
    </div>}
    {real&&!real.odo.length&&<p className="muted">This log has no #O samples, so there is no real path to draw. Step times still compare.</p>}
    {real&&<>
      <h3>Real vs simulation</h3>
      <p className="muted">Put the simulator start where the real robot started (Field setup), so the paths line up.</p>
      <div className="dialog-actions"><button className="primary" disabled={!s.ready||s.busy} onClick={s.runRealSim}>{s.busy?'Running…':'Simulate this run'}</button>
        {s.realSim&&<button onClick={()=>s.openReplay(s.realSim!)}>Open the simulated run</button>}</div>
      {cmp&&<>
        <div className="wide-metrics">
          <Metric name="Matched steps" value={cmp.matched+' / '+real.steps.length}/>
          <Metric name="Real ends" value={f2(cmp.realEnd)} unit="s"/><Metric name="Sim ends" value={f2(cmp.simEnd)} unit="s"/>
          <Metric name="Avg drive/turn gap" value={f2(cmp.meanDurationGap)} unit="s"/>
          <Metric name="Far from real" value={cmp.far+' / '+cmp.matched}/>
        </div>
        <p className="muted">Simulated with the battery charge this run started with{real.info?' ('+real.info.battery+'%)':''}. Red: time more than 15% off, the result differs (one side finished, the other stalled), or the error is far off.</p>
        <div className="table-scroll"><table className="compare-table"><thead><tr><th>#</th><th>Type</th><th>Target</th><th>Real time</th><th>Sim time</th><th>Δ time</th><th>Real err</th><th>Sim err</th><th>Real result</th><th>Sim result</th></tr></thead><tbody>
          {cmp.pairs.map((p,i)=>{
            const rd=p.real.end-p.real.start, sd=p.sim?p.sim.end-p.sim.start:undefined, d=sd===undefined?undefined:sd-rd, g=stepGaps(p)
            return <tr key={i} className={g.any?'over':''}><td>{p.real.n}</td><td>{p.real.type}</td><td>{p.real.target}</td>
              <td>{f2(rd)} s</td><td className={g.time?'bad':''}>{sd===undefined?'—':f2(sd)+' s'}</td><td>{d===undefined?'not in sim':(d>0?'+':'')+f2(d)}</td>
              <td className={p.real.ok?'':'bad'}>{f2(p.real.err)}</td><td className={g.error?'bad':''}>{p.sim?f2(p.sim.err):'—'}</td>
              <td className={p.real.ok?'':'bad'}>{p.real.res||'—'}</td><td className={g.result?'bad':''}>{p.sim?.res||'—'}</td></tr>})}
        </tbody></table></div>
      </>}
      <h3>Calibrate the simulator</h3>
      <p>Adjusts the chosen robot-profile values, one at a time, until the simulated step times match this real run as closely as possible (physics mode, about {(1+3*s.calibKeys.length*2)} runs). Nothing changes until you apply the result.</p>
      <p className="uses">{usesLine({...s.options,physics:'physics'})}</p>
      <div className="bench-list">{s.calibrationKeys.map(k=><label key={k}><input type="checkbox" checked={s.calibKeys.includes(k)} onChange={()=>s.setCalibKeys(v=>v.includes(k)?v.filter(x=>x!==k):[...v,k] as CalibrationKey[])}/>
        <b>{profileLabels[k]}</b><small>now {s.options.profile[k]} · allowed {calibrationLimits[k].join('–')}</small></label>)}</div>
      {real.simulated&&<p className="muted">This is a simulated run (sent from VOSS to the Auto Viewer), so it cannot calibrate the simulator. Use a run recorded on the robot.</p>}
      <div className="dialog-actions"><button className="primary" disabled={!s.ready||!!s.job||!s.calibKeys.length||real.simulated} onClick={s.runCalibration}>Calibrate</button>
        {s.job?.kind==='calibrate'&&<button onClick={s.stopJobs}>Stop</button>}
        {cal&&<button className="primary" disabled={!Object.keys(cal.changed).length} onClick={s.applyCalibration}>Apply to robot profile</button>}</div>
      {s.job?.kind==='calibrate'&&<><progress value={s.job.done} max={s.job.total}/><p>{s.job.done} / {s.job.total} simulated runs</p></>}
      {cal&&<>
        <p>Mismatch score {f2(cal.before,3)} → <b>{f2(cal.after,3)}</b> ({cal.before>0?f2((1-cal.after/cal.before)*100,0):'0'}% lower).</p>
        {Object.keys(cal.changed).length?<div className="table-scroll"><table><thead><tr><th>Value</th><th>Before</th><th>After</th></tr></thead><tbody>
          {Object.entries(cal.changed).map(([k,[a,b]])=><tr key={k}><td>{profileLabels[k as CalibrationKey]}</td><td>{a}</td><td><b>{b}</b></td></tr>)}
        </tbody></table></div>:<p className="muted">No change made the simulation closer to this run.</p>}
      </>}
    </>}
  </>
}
