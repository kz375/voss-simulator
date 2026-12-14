import { useRef } from 'react'
import {
  Activity, ArrowDownToLine, ArrowRight, ArrowUp, Box, Braces, Cable, ChevronDown, CircleHelp, CodeXml, Crosshair, Cpu, Flag, FolderOpen,
  Gauge, Layers3, Maximize, Navigation, Pause, Play, RotateCcw, RotateCw, Save, Settings2, SkipForward, Square, X, ZoomIn, ZoomOut,
} from 'lucide-react'
import { collisionSeverity } from '../core/collision'
import { motors, v32 } from '../core/model'
import { withResources } from '../core/rig'
import { SIM_VERSION, type Options, type RunMode } from '../core/simulation'
import { download } from '../core/storage'
import CollisionPanel, { collisionName } from '../ui/CollisionPanel'
import { Chart, f2, Logs } from '../ui/Telemetry'
import Viewport, { type View } from '../ui/Viewport'
import { LoaderBar } from './loaders'
import { PanelBody } from './panels'
import {
  bottomLabels, emptyFrames, inspectorLabels, groupOf, groups, labels, Metric, telemetryText, ToolButton, viewIcons, viewLabels, wrapDegrees,
  type Bottom, type GroupId, type Inspector, type Panel,
} from './shared'
import { useStudio } from './useStudio'

const layerNames = { planned:'Planned route', actual:'Physical path', odom:'Odometry', collider:'Colliders', objects:'Field objects', grid:'Grid' } as const

export default function App(){
  const s = useStudio()
  // Each section reopens on the tab used last.
  const lastTab = useRef<Partial<Record<GroupId,Panel>>>({})
  const openGroup = groupOf(s.panel)
  if (openGroup && s.panel) lastTab.current[openGroup.id] = s.panel
  const { options, phase, running, isReplay, data, activeOptions, result, collisions, logs } = s
  // Before a run the time axis spans the mode's limit (60 s for skills), then the run's own length.
  const axisEnd = result?.duration ?? Math.max(activeOptions.mode==='skills'?60:15, s.elapsed)
  return <div className={'studio'+(s.focus?' focus-mode':'')+(s.hideInspector?' no-inspector':'')}>
    <input ref={s.programFile} type="file" accept=".v5blocks,.py" className="hidden" onChange={e=>s.importProgram(e)}/>
    <input ref={s.compareFile} type="file" accept=".v5blocks,.py" className="hidden" onChange={e=>s.importProgram(e,true)}/>
    <input ref={s.replayFile} type="file" accept=".json" className="hidden" onChange={e=>s.readFile(e,s.replayLoad)}/>
    <input ref={s.profileFile} type="file" accept=".json" className="hidden" onChange={e=>s.readFile(e,s.profileLoad)}/>
    <input ref={s.calibrationFile} type="file" accept=".csv,.txt" className="hidden" onChange={e=>s.readFile(e,s.measurementLoad)}/>
    <input ref={s.cadFile} type="file" accept=".glb" className="hidden" onChange={e=>s.readFile(e,s.glbLoad)}/>
    <input ref={s.realFile} type="file" accept=".json,.txt,.log" className="hidden" onChange={e=>s.readFile(e,s.loadReal)}/>
    <header className="topbar">
      <div className="brand"><div className="brand-symbol"><Box size={23} strokeWidth={2.6}/></div><div><strong>VOSS</strong><small>SIMULATION STUDIO</small></div></div>
      <span className="top-divider"/><div className="top-project"><FolderOpen size={16}/><b>{s.programHeading}</b><ChevronDown size={13} className="muted"/></div>
      <div className="top-fill"/>
      <span className="build-version" data-testid="app-version">v{SIM_VERSION}</span>
      <ToolButton icon={CircleHelp} title="Help" onClick={()=>{s.setPickingStart(undefined);s.setPanel('help')}}/>
      <ToolButton icon={Settings2} title="Settings" onClick={()=>{s.setPickingStart(undefined);s.setPanel('settings')}}/>
    </header>
    <div className="toolbar">
      <div className="toolbar-label"><span className="workspace-dot"/><strong>Workspace</strong></div>
      <div className="control-toggles">
        <select aria-label="Run mode" value={options.mode} disabled={!s.canConfigure} onChange={e=>{
          const mode=e.target.value as RunMode
          s.reset();s.setOptions(o=>({...o,mode,layout:mode==='skills'?'skills':mode!=='driver'&&o.layout==='skills'?'match':o.layout}))
        }}>
          <option value="competition">15 s match</option><option value="skills">60 s skills</option><option value="diagnostic">Full run</option><option value="driver">Driver</option>
        </select>
        <select aria-label="Physics mode" value={options.physics} disabled={!s.canConfigure} onChange={e=>s.setOpt('physics',e.target.value as Options['physics'])}><option value="physics">Physics</option><option value="kinematic">Kinematic</option></select>
        {(s.source?.program.hash===v32.sources.blocks||s.source?.program.hash===v32.sources.legacyBlocks)&&<select aria-label="Control mode" value={options.crazy?'crazy':'normal'} disabled={!s.canConfigure} onChange={e=>s.setOpt('crazy',e.target.value==='crazy')}><option value="normal">Normal</option><option value="crazy">CrazyMode (V32)</option></select>}
      </div>
      <div className="run-controls">
        <select aria-label="Simulation speed" value={s.speed} onChange={e=>s.setSpeed(Number(e.target.value))}>
          {[.25,.5,1,2,4].map(v=><option key={v} value={v}>{v}×</option>)}
        </select>
        <ToolButton icon={RotateCcw} title="Reset" onClick={s.reset}/>
        <ToolButton icon={SkipForward} title="Step 5 ms" onClick={s.single} disabled={phase!=='paused'&&phase!=='running'}/>
        <ToolButton icon={Square} title="Stop" onClick={s.stop} disabled={phase!=='paused'&&phase!=='running'}/>
        <button className="run-button" disabled={s.busy||(!s.ready&&!running)} onClick={()=>phase==='running'||phase==='paused'?s.pause():s.startRun()}>
          {running?<Pause size={16} fill="currentColor"/>:<Play size={16} fill="currentColor"/>}{running?'Pause':phase==='paused'?'Resume':'Run'}
        </button>
      </div>
      <div className="clock"><small>{(activeOptions.mode==='competition'||activeOptions.mode==='skills')&&!activeOptions.limitS?'AUTO LEFT':'SIM TIME'}</small><b data-testid="clock">{f2(s.remaining)}<i> s</i></b></div>
    </div>
    <div className="workbody">
      <aside className="sidebar">
        <div className="project-card"><div className="project-icon"><Cpu size={18}/></div><div><strong>{s.programHeading}</strong><small>VEX V5RC · 2026–27</small></div></div>
        <nav className="nav-group" aria-label="Sections">{groups.map(({id,label,icon:Glyph,panels})=>{
          const selected=id==='workspace'?!s.panel:groupOf(s.panel)?.id===id
          const badge=id==='runs'?s.savedReal.length+s.library.length:0
          return <button key={id} className={selected?'selected':''} aria-label={label} aria-current={selected?'page':undefined}
            onClick={()=>{s.setPickingStart(undefined);s.setPanel(panels.length?lastTab.current[id]??panels[0]:undefined)}}>
            <Glyph size={16}/><span>{label}</span>{badge>0&&<small>{badge}</small>}</button>})}</nav>
        <div className="sidebar-footer"><button onClick={()=>s.setPanel('rules')}><Flag size={15}/>Game rules <code>2.1</code></button><button onClick={()=>s.setPanel('settings')}><Settings2 size={15}/>Settings <code>v{SIM_VERSION}</code></button></div>
      </aside>
      <main className="main-space">
        <div className="view-header"><div className="view-title"><Box size={17}/><h1>Field</h1><span className="view-sep"/><span>{activeOptions.layout==='relative'?'Relative route':activeOptions.layout==='match'?'Head-to-head match':'Skills'}</span></div>
          <div className="view-tools"><ToolButton icon={Layers3} title="Paths and objects" active={s.showLayers} onClick={()=>s.setShowLayers(!s.showLayers)}/><ToolButton icon={Maximize} title="Full-screen field" active={s.focus} onClick={()=>s.setFocus(v=>!v)}/><ToolButton icon={Gauge} title="Show or hide the inspector" onClick={()=>s.setHideInspector(h=>!h)}/></div>
        </div>
        <section className="scene" style={{height:s.sceneSize}} aria-label="3D view">
          <Viewport options={s.sceneOptions} frame={s.sceneFrame} openingPreload={s.openingPreload} frames={s.pickingStart?emptyFrames:s.frames} overlay={s.pickingStart?undefined:s.overlay}
            realPath={s.pickingStart?undefined:s.realOverlay} ghost={s.pickingStart?undefined:s.ghost} poll={s.pickingStart?undefined:s.poll} view={s.view} mapRotation={s.mapRotation} layers={s.layers} plan={s.ideal} cad={s.cad}
            collision={s.pickingStart?undefined:s.selectedCollision} cameraCommand={s.cameraCommand} pickingStart={s.pickingStart} startHeading={options.start.heading}
            onPickStart={s.pickStart} onStart={s.setAnchor} onMeasure={(mm,deg)=>s.setMeasure(f2(mm,1)+' mm · '+f2(deg,1)+'°')}/>
          <div className="scene-top"><div className="view-tabs">{(Object.keys(viewIcons) as View[]).map(k=>{const Glyph=viewIcons[k];return <button className={s.view===k?'active':''} key={k} aria-pressed={s.view===k} onClick={()=>{if(k!=='top')s.setPickingStart(undefined);s.setView(k)}}><Glyph size={14}/>{viewLabels[k]}</button>})}</div>
            <div className="scene-info"><span className={'signal '+(running?'running':'')}/>{s.realReplay?'REAL RUN':isReplay?'REPLAY':running?'RUNNING':phase==='paused'?'PAUSED':phase==='done'?result?.status:'Ready'}</div></div>
          {s.pickingStart&&<div className="start-picker"><Crosshair size={15}/><span role="status">{s.pickingStart==='heading'?'Click where the robot should face':'Click the field to set the start'}</span><button onClick={s.cancelStartPick}>Cancel</button></div>}
          {s.showLayers&&<div className="layer-popover">{(Object.keys(layerNames) as (keyof typeof layerNames)[]).map(key=><label key={key}><input type="checkbox" checked={s.layers[key]} onChange={()=>s.setLayers(l=>({...l,[key]:!l[key]}))}/>{layerNames[key]}</label>)}
            {s.realRuns.length>0&&<label><input type="checkbox" checked={s.showReal} onChange={()=>s.setShowReal(v=>!v)}/>Real robot path</label>}</div>}
          <div className="camera-stack" aria-label="View tools">
            <ToolButton icon={ZoomIn} title="Zoom in" onClick={()=>s.camera('in')}/>
            <ToolButton icon={ZoomOut} title="Zoom out" onClick={()=>s.camera('out')}/>
            <ToolButton icon={Crosshair} title="Reset camera" onClick={()=>{if(s.view==='top')s.setMapRotation(0);s.camera('fit')}}/>
            {s.view==='top'&&<>
              <div className="camera-divider"/>
              <ToolButton icon={RotateCcw} title="Rotate map 90° left" onClick={()=>s.setMapRotation(a=>wrapDegrees(a-90))}/>
              <ToolButton icon={RotateCw} title="Rotate map 90° right" onClick={()=>s.setMapRotation(a=>wrapDegrees(a+90))}/>
              <output className="map-bearing" aria-label="Map rotation">{s.mapRotation}°</output>
              <div className="camera-divider"/>
              <ToolButton icon={Navigation} title="Set the start heading" active={s.pickingStart==='heading'} disabled={!s.canConfigure} onClick={()=>s.beginStartPick('heading')}/>
            </>}
          </div>
          <div className="scene-pose" aria-label="Robot pose">
            <span>Heading <strong>{f2(wrapDegrees(s.displayedHeading),1)}°</strong></span>
            {data&&!s.pickingStart&&<span>Speed <strong>{f2(data.speed,0)} mm/s</strong></span>}
            {s.carriesStack&&<strong data-testid="held-stack">Claw holds a stack</strong>}
            {s.carriesPreload&&<strong data-testid="held-preload">Claw holds the preload</strong>}
          </div>
          <div className="scene-bottom"><div className="legend">{s.ideal&&<span><i className="legend-plan"/>Planned</span>}<span><i className="legend-real"/>Physical</span><span><i className="legend-odom"/>{result?.odomSource==='program'||s.sim.current?.odomSource==='program'?'Odometry (program)':'Odometry'}</span>{s.overlay&&<span><i className="legend-compare"/>Compared</span>}{s.realOverlay&&<span><i className="legend-robot"/>Real robot</span>}{s.ghost&&<span><i className="legend-ghost"/>Simulated (ghost, aligned by step)</span>}</div>
            <div className="axes"><b>X</b><ArrowRight size={13} style={{transform:'rotate('+s.axesRotation+'deg)'}}/><b>Y</b><ArrowUp size={13} style={{transform:'rotate('+s.axesRotation+'deg)'}}/><span>mm</span></div>
          </div>
          {s.selectedCollision&&!s.pickingStart&&<output className="collision-point" data-testid="collision-point">
            {collisionName(s.selectedCollision.with)} · {f2(s.selectedCollision.time,3)} s
          </output>}
          {s.measure&&<output className="measure-tag"><Crosshair size={14}/>{s.measure}</output>}
          <LoaderBar s={s}/>
        </section>
        <div className="resize-row" role="separator" aria-label="Resize the 3D view" tabIndex={0} onKeyDown={e=>{if(e.key==='ArrowUp'||e.key==='ArrowDown'){e.preventDefault();s.setSceneSize(v=>Math.max(310,Math.min(820,v+(e.key==='ArrowDown'?24:-24))))}}} onPointerDown={e=>{e.currentTarget.setPointerCapture(e.pointerId)}} onPointerMove={e=>{if(e.currentTarget.hasPointerCapture(e.pointerId))s.setSceneSize(v=>Math.max(310,Math.min(820,v+e.movementY)))}}><div/></div>
        <section className="telemetry-area">
          <div className="bottom-header"><div className="bottom-tabs">{(Object.keys(bottomLabels) as Bottom[]).map(tab=><button key={tab} className={s.bottom===tab?'active':''} aria-label={bottomLabels[tab]} onClick={()=>{s.setBottom(tab);if(tab==='collisions')s.setLayers(l=>({...l,collider:true}));else s.setSelectedCollision(undefined)}}>{bottomLabels[tab]}{tab==='log'&&logs.length>0&&<small>{logs.length}</small>}{tab==='collisions'&&collisions.length+s.ruleNotes.length>0&&<small className={s.ruleNotes.length||collisions.some(hit=>collisionSeverity(hit)==='hit')?'sev-badge-hit':''} title="Red: an unexpected hit or a rule check">{collisions.length+s.ruleNotes.length}</small>}</button>)}</div>
            <div className="bottom-actions">{result&&<><ToolButton icon={Save} title="Save replay" onClick={()=>s.saveReplay()}/><ToolButton icon={ArrowDownToLine} title="Export replay" onClick={()=>download('voss-replay.json',result)}/>
              <ToolButton icon={CodeXml} title="Export telemetry text (#R/#S/#O)" disabled={!result.console?.length} onClick={()=>download('voss-telemetry.txt',telemetryText(result))}/>
              <ToolButton icon={Activity} title="Open in Auto Viewer" disabled={!result.console?.length} onClick={()=>s.sendToViewer(result)}/></>}</div></div>
          {s.bottom==='timeline'&&<div className="timeline">
            <div className="timeline-top"><span>{result&&<button className="play-button" aria-label={s.playing?'Pause replay':'Play replay'} title={s.playing?'Pause replay':'Play replay'} onClick={s.togglePlay} disabled={running||phase==='paused'}>{s.playing?<Pause size={13} fill="currentColor"/>:<Play size={13} fill="currentColor"/>}</button>}
              <i className="yellow-dot"/>{s.realReplay?'Real run · '+s.realReplay.real.name:isReplay?'Replay':s.mission} <b>{s.activeStep || '—'} / {s.steps.length||'—'}</b></span>
              {s.realReplay&&<span className="muted real-note">Position: robot's own odometry · lift, intake{s.realReplay.real.objects?', field objects':''}: estimated</span>}<code>{f2(s.elapsed)} s</code></div>
            <input type="range" aria-label="Replay time" min="0" max={axisEnd} step=".05" disabled={!result?.frames.length} value={s.elapsed} onChange={e=>s.seek(Number(e.target.value))}/>
            <div className="tick-labels">{[0,1,2,3,4,5].map(t=><span key={t}>{f2(axisEnd*t/5,0)}s</span>)}</div>
            {s.realReplay?<div className="step-list">{s.realReplay.real.steps.map(step=>{
              const pair=s.realReplay!.real.pairs?.find(p=>p.real.n===step.n)
              const delta=pair?.sim?(pair.sim.end-pair.sim.start)-(step.end-step.start):undefined
              return <button key={step.n} className={(s.activeStep===step.n?'current':s.elapsed>=step.end?'past':'')+(step.ok?'':' failed')}
                title={step.type+' target '+step.target+' · error '+step.err+' · '+f2(step.end-step.start)+' s'+(delta!==undefined?' · simulation '+(delta>=0?'+':'')+f2(delta)+' s':'')} onClick={()=>s.seek(step.start)}>
                <code>{String(step.n).padStart(2,'0')}</code>{step.type==='AND'?'AND group':step.type+' '+step.target}
                {delta!==undefined&&Math.abs(delta)>=.05&&<small className={'delta '+(delta>0?'sim-slower':'sim-faster')}>{delta>0?'sim +':'sim −'}{f2(Math.abs(delta))}s</small>}</button>})}</div>
            :<div className="step-list">{s.steps.map((name,i)=><button key={i} className={s.activeStep===i+1?'current':s.activeStep>i+1?'past':''} title={name} onClick={()=>{const step=result?.steps.find(x=>x.step===i+1);if(step)s.seek(step.start);else s.setPanel('auto')}}><code>{String(i+1).padStart(2,'0')}</code>{name}</button>)}</div>}
          </div>}
          {s.bottom==='telemetry'&&<Chart frames={s.graphFrames} onSeek={s.seek} time={s.elapsed}/>}
          {s.bottom==='tasks'&&<div className="task-pane"><div><code>{s.shown?.procedure||'—'} · {s.shown?.block||'—'}</code><button onClick={s.nextBreak} disabled={!s.shown?.block}>{s.breakpoints.includes(s.shown?.block??'')?'Remove breakpoint here':'Breakpoint here'}</button></div><div className="ordered-list">{s.taskRows.filter(t=>t.stage!=='boot').map(t=><button className="log-row" onClick={()=>s.seek(Math.max(0,t.start))} key={t.id}><code>#{t.id} {t.parent?'↳ '+t.parent:''}</code><span>{t.name}</span><span>{t.resource??'stage thread'}</span><code>{f2(t.start)} s</code><span>{t.state}</span></button>)}</div></div>}
          {s.bottom==='log'&&<Logs logs={logs} onSeek={s.seek}/>}
          {s.bottom==='collisions'&&<CollisionPanel options={activeOptions} collisions={collisions} rules={s.ruleNotes} selected={s.selectedCollision} active={running}
            canRun={s.ready&&!s.busy&&phase!=='running'&&phase!=='paused'} onRun={()=>s.startRun({layout:'match',physics:'physics',mode:'competition'})}
            canSeek={Boolean(result?.frames.length)} onSelect={hit=>{s.seek(hit.time);s.setSelectedCollision(hit);s.setLayers(l=>({...l,collider:true}))}}/>}
        </section>
      </main>
      <aside className="inspector">
        <div className="inspector-head"><div><Activity size={16}/><h2>Inspector</h2></div><span className={s.statusClass}><i className="signal"/>{isReplay?'Replay':running?'Live':phase==='paused'?'Paused':'Idle'}</span></div>
        <div className="inspector-tabs">{(Object.keys(inspectorLabels) as Inspector[]).map(tab=><button key={tab} className={tab===s.inspector?'active':''} onClick={()=>s.setInspector(tab)}>{inspectorLabels[tab]}</button>)}</div>
        <div className="inspector-content">
          {s.inspector==='motors'&&<><div className="inspector-caption"><span><Cable size={15}/> Virtual motors</span><code>{s.source?.program.motors.length??11} DEVICES</code></div>
            {['Drive','Lift','Intake','Aux'].map(resource=><div className="motor-group" key={resource}>
              <div className="motor-group-title">{({Drive:'Drive',Lift:'Lift',Intake:'Intake',Aux:'Other'} as Record<string,string>)[resource]} <small>{resource.toUpperCase()}</small></div>
              {(s.source&&s.rig?withResources(s.source.program.motors,s.rig):motors).filter(m=>m.resource===resource).map(m=>{
                const sample=data?.motors[m.name],rpm=sample?.rpm??0,ratio=Math.min(100,Math.abs(rpm/m.rpm)*100)
                return <div className="motor-row" key={m.name}><span className="port">{String(m.port).padStart(2,'0')}</span><div className="motor-display"><span>{m.name}</span><div><i style={{width:ratio+'%'}}/></div></div><code>{f2(rpm,0)} <small>RPM</small></code></div>
              })}
            </div>)}
          </>}
          {s.inspector==='sensors'&&<div className="metrics"><Metric name={s.generic?'Rotation':'Inertial · 21'} value={f2(data?.inertia??0)} unit="°"/><Metric name="Heading" value={f2(((data?.inertia??0)%360+360)%360)} unit="°"/>{!s.generic&&<><Metric name="LiftBumper · H" value={data?.bumper===false?'Released':'Pressed'}/><Metric name="Lift position" value={f2(data?.lift??0,3)} unit="turn"/></>}
            {data?.pistons&&Object.entries(data.pistons).map(([name,on])=><Metric key={name} name={name+' · piston'} value={on?'Out (high)':'In (low)'}/>)}<Metric name="Odometry X" value={f2(data?.odom.x??0,1)} unit="mm"/><Metric name="Odometry Y" value={f2(data?.odom.y??0,1)} unit="mm"/><Metric name="Physical X" value={f2(data?.local.x??0,1)} unit="mm"/><Metric name="Physical Y" value={f2(data?.local.y??0,1)} unit="mm"/>
            {data?.sensors?<>
              <Metric name={s.generic?'Distance · front':'Distance12 · front'} value={data.sensors.front===undefined?'—':f2(data.sensors.front,0)} unit={data.sensors.front===undefined?'':'mm'}/>
              {!s.generic&&<Metric name="Distance16 · side" value={data.sensors.side===undefined?'—':f2(data.sensors.side,0)} unit={data.sensors.side===undefined?'':'mm'}/>}
              <Metric name={s.generic?'Optical':'Optical6'} value={data.sensors.optical.found?'hue '+f2(data.sensors.optical.hue,0)+' · '+f2(data.sensors.optical.brightness,0)+'%':'Nothing near'}/>
              <Metric name={s.generic?'GPS':'GPS14'} value={data.sensors.gps.quality?f2(data.sensors.gps.x,0)+', '+f2(data.sensors.gps.y,0)+' mm · '+f2(data.sensors.gps.heading,1)+'°':'No signal'}/>
            </>:<p className="muted">Distance, optical and GPS readings appear on a field layout (match or skills).</p>}</div>}
          {s.inspector==='controller'&&<><div className="metrics"><Metric name="Active controller" value={data?.mode??'—'}/><Metric name="Distance feedback" value={f2(data?.progress??0,1)} unit="mm"/><Metric name="Heading error" value={f2(data?.headingError??0,1)} unit="°"/><Metric name="Lift target" value={String(data?.vars.elevatorTarget??'—')}/><Metric name="Latest result" value={s.latestLog?s.latestLog.tag+' '+s.latestLog.code:'—'}/><Metric name="Collisions" value={collisions.length}/><Metric name="Partial score" value={result?.score?result.score.red+' / '+result.score.blue:'—'}/></div><button className="normal-button" onClick={()=>s.setBottom('telemetry')}>Open telemetry chart</button></>}
        </div>
        <div className="inspector-foot"><span><i className="signal"/> Virtual hardware</span><span>5 ms fixed step</span></div>
      </aside>
    </div>
    <footer className="statusbar"><span><span className="signal"/>{s.programHeading}</span><span><Braces size={13}/>{activeOptions.bench?.length?'Test bench':activeOptions.source==='reference'?'Reference controller':options.source==='experiment'||options.crazy?'Experiment values':s.source?.program.kind==='python'?'Python subset':'Running the real blocks'}</span><span>{s.source?.program.hash.slice(0,12)??'Loading'}</span><div className="top-fill"/>{s.job&&<span className="job-status">{s.job.kind==='sweep'?'PID sweep':'Calibration'} {s.job.done}/{s.job.total}</span>}<span>{activeOptions.layout==='relative'?'Relative route · no field objects':activeOptions.physics==='physics'?'Physics · partial scoring':'Kinematic · no field objects'}</span><span>v{SIM_VERSION}</span></footer>
    {s.toast&&<div className="toast" role="status">{s.toast}</div>}
    {s.linkNote&&<div className={'toast link-note'+(s.linkNote.ok?'':' error')} role={s.linkNote.ok?'status':'alert'} data-testid="link-note"><span>{s.linkNote.text}</span>
      {s.linkNote.retry&&<button onClick={s.linkNote.retry}>Retry</button>}<ToolButton icon={X} title="Dismiss" onClick={()=>s.setLinkNote(undefined)}/></div>}
    {s.error&&<div className="toast error" role="alert"><span>{s.error}</span><ToolButton icon={X} title="Dismiss" onClick={()=>s.setError('')}/></div>}
    {s.panel&&<div className="dialog-scrim" onMouseDown={e=>{if(e.target===e.currentTarget)s.setPanel(undefined)}}>
      <section className="dialog" role="dialog" aria-modal="true" aria-label={labels[s.panel]}>
        <div className="dialog-head"><div><small>{(groupOf(s.panel)?.label??'VOSS').toUpperCase()}</small><h2>{labels[s.panel]}</h2></div><ToolButton icon={X} title="Close" onClick={()=>s.setPanel(undefined)}/></div>
        {(()=>{const group=groupOf(s.panel);return group&&group.panels.length>1&&<div className="dialog-tabs" role="tablist" aria-label={group.label}>
          {group.panels.map(p=><button key={p} role="tab" aria-selected={s.panel===p} className={s.panel===p?'active':''} onClick={()=>s.setPanel(p)}>{labels[p]}</button>)}</div>})()}
        <div className="dialog-body"><PanelBody s={s} panel={s.panel}/></div>
      </section>
    </div>}
  </div>
}
