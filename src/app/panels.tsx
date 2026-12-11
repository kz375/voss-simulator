import { ArrowDownToLine, FileUp, Gamepad2, History } from 'lucide-react'
import { blocking, diffPrograms } from '../core/blocks'
import { fieldWidth, type Layout } from '../core/field'
import { defaultProfile, isV32Source, motors, origin, v32, type Profile } from '../core/model'
import type { ReferenceCase } from '../core/reference'
import { variability } from '../core/simulation'
import { download } from '../core/storage'
import { f2 } from '../ui/Telemetry'
import { BenchPanel, RealPanel, SweepPanel, TimingPanel } from './tools'
import { LoadPlan } from './loaders'
import { assignmentNote, fileInput, genericProfileLabels, keyButtons, Metric, profileGroupsFor, profileLabels, ToolButton, weakInSim, type Panel } from './shared'
import type { Role } from '../core/rig'
import type { Studio } from './useStudio'

/** Tools built around the Override robot's program (its My Blocks, variables, lift and telemetry). */
const overrideOnly: Partial<Record<Panel,string>> = {
  tune:'PID lab overrides the Override program’s PID variables.', sweep:'PID sweep searches the Override program’s PID variables.',
  bench:'Test bench calls the Override program’s own My Blocks (TurnPID, PIDDrive, ElevatorTo…).',
  calibrate:'Mechanism timing fits the Override robot’s lift and intake.', real:'Real robot reads the Override program’s telemetry (#R/#S/#O lines) from the Auto Viewer.',
}
export function PanelBody({ s, panel }: { s: Studio; panel: Panel }) {
  if (s.generic && overrideOnly[panel]) return <><p>{overrideOnly[panel]}</p><p className="muted">This tool is for the built-in Override robot and is not available for <b>{s.source?.program.name}</b>. Everything under Setup, Driver practice, Virtual Brain, Time analysis, Version compare and Batch test works with any robot.</p></>
  switch (panel) {
    case 'import': return <ImportPanel s={s}/>
    case 'robot': return <RobotPanel s={s}/>
    case 'field': return <FieldPanel s={s}/>
    case 'auto': return <AutoPanel s={s}/>
    case 'brain': return <BrainPanel s={s}/>
    case 'driver': return <DriverPanel s={s}/>
    case 'tune': return <TunePanel s={s}/>
    case 'sweep': return <SweepPanel s={s}/>
    case 'bench': return <BenchPanel s={s}/>
    case 'real': return <RealPanel s={s}/>
    case 'timing': return <TimingPanel s={s}/>
    case 'replays': return <ReplaysPanel s={s}/>
    case 'compare': return <ComparePanel s={s}/>
    case 'calibrate': return <MechanismPanel s={s}/>
    case 'batch': return <BatchPanel s={s}/>
    case 'rules': return <RulesPanel/>
    case 'settings': return <SettingsPanel s={s}/>
    case 'help': return <HelpPanel/>
  }
}

function ImportPanel({ s }: { s: Studio }) {
  const { source } = s
  const errors = source ? blocking(source.program.issues) : [], warnings = source ? source.program.issues.filter(i => i.level === 'warning') : []
  const table = (rows: typeof errors) => <div className="table-scroll"><table><thead><tr><th>Block</th><th>Where</th><th>Reason</th></tr></thead><tbody>{rows.slice(0,200).map((i,n)=><tr key={n}><td>{i.type}</td><td><code>{i.owner} · {i.id}</code></td><td>{i.reason}</td></tr>)}</tbody></table></div>
  return <>
    <p>Load a VEXcode V5 Blocks project from this computer, or drag a <code>.v5blocks</code> file anywhere onto the page. Any robot works: a VEXcode Drivetrain is used as configured; without one, pick the drive motors in <button className="link" onClick={()=>s.setPanel('robot')}>Robot setup</button>. The last project you load opens again automatically next time.</p>
    {s.generic?<p className="muted">Motors other than the drive, motor groups and pistons run on their own timing; they do not pick up game pieces (the robot still pushes them). Distance and Optical sensors read from the front of the robot.</p>
      :isV32Source(source?.program.hash)&&<p className="muted">Override robot: lift, intake, bumper switch and preload are modelled in detail. Distance and Optical sensors read the field collision geometry; their mounts come from Robot setup. GPS reads the simulated field position.</p>}
    <div className="dialog-actions"><button className="primary" onClick={()=>fileInput(s.programFile)}><FileUp size={16}/> Choose .v5blocks or .py</button><button onClick={s.loadBuiltIn}>Load built-in V36</button></div>
    {source&&<><div className="info-box"><b>{source.program.name}</b><code className="hash">{source.program.hash}</code><span>Format {source.program.format} · VEXcode {source.program.version} · {Object.keys(source.program.procedures).length} My Blocks · {s.generic?'generic robot':'Override robot'}</span></div>
      <div className="wide-metrics"><Metric name="Reachable blocks" value={source.program.counts.active}/><Metric name="Supported" value={source.program.counts.supported}/><Metric name="Skipped or approximate" value={warnings.length}/><Metric name="Disabled" value={source.program.counts.disabled}/></div>
      {errors.length?<><p className="bad">{errors.length} problem{errors.length>1?'s':''} stop this project from running:</p>{table(errors)}</>:<p className="good">All checks passed. Ready to simulate.</p>}
      {warnings.length>0&&<><h3>Simplified in the simulator</h3><p className="muted">These blocks run, but the simulator skips them or gives a fixed reading.</p>{table(warnings)}</>}
    </>}
  </>
}

const roleNames: Record<Role,string> = { left:'Left drive', right:'Right drive', mechanism:'Mechanism', unused:'Not used' }
function WiringSection({ s }: { s: Studio }) {
  const program = s.source?.program, rig = s.rig
  if (!program || !rig || rig.kind !== 'generic') return null
  const d = rig.drivetrain
  const fmt = (n: number, digits = 1) => String(Math.round(n * 10 ** digits) / 10 ** digits)
  const others = program.motors.filter(m => !d || (m.name !== d.left && m.name !== d.right))
  return <>
    <h3>Drive</h3>
    {d ? <><p>From the program’s Drivetrain <code>{d.name}</code>, as configured in VEXcode.</p>
      <div className="wide-metrics"><Metric name="Motors" value={d.motorsPerSide+' + '+d.motorsPerSide}/><Metric name="Cartridge" value={d.rpm} unit="rpm"/><Metric name="Wheel" value={fmt(d.wheelDiameterMm/25.4,2)} unit="in"/><Metric name="Wheel turns per motor turn" value={fmt(d.ratio,3)}/><Metric name="Track width" value={fmt(d.trackMm,0)} unit="mm"/><Metric name="Heading sensor" value={d.sensor??'none'}/>{d.reversed&&<Metric name="Direction" value="reverse"/>}</div>
      <p className="muted">Each side is simulated as one motor (<code>{d.left}</code>, <code>{d.right}</code>). Turns with a heading sensor use VEXcode’s turn loop (1° threshold); without one they are worked out from the track width.</p></>
    : <><p>This program has no VEXcode Drivetrain. Choose which motors drive the wheels. Tick <b>Flip</b> for a motor that drives the robot backward when the program spins it forward.</p>
      {!rig.left.length||!rig.right.length?<p className="bad">Pick at least one left and one right drive motor, or the robot cannot drive.</p>:null}</>}
    {others.length>0&&<div className="table-scroll"><table aria-label="Motor wiring"><thead><tr><th>Motor</th><th>Port</th><th>Cartridge</th><th>Role</th><th>Flip</th></tr></thead><tbody>{others.map(m=>{
      const choice = s.wiring[m.name], inLeft = rig.left.find(x=>x.name===m.name), inRight = rig.right.find(x=>x.name===m.name)
      const role: Role = d ? 'mechanism' : choice?.role ?? (inLeft?'left':inRight?'right':'mechanism')
      return <tr key={m.name}><td>{m.name}</td><td>{m.port}</td><td>{m.rpm} rpm</td>
        <td>{d?roleNames.mechanism:<select aria-label={'Role of '+m.name} value={role} disabled={!s.canConfigure} onChange={e=>s.setMotorWiring(m.name,{role:e.target.value as Role,flip:choice?.flip})}>{(Object.keys(roleNames) as Role[]).map(r=><option key={r} value={r}>{roleNames[r]}</option>)}</select>}</td>
        <td>{!d&&(role==='left'||role==='right')?<input type="checkbox" aria-label={'Flip '+m.name} checked={Boolean(choice?.flip)} disabled={!s.canConfigure} onChange={e=>s.setMotorWiring(m.name,{role,flip:e.target.checked})}/>:'—'}</td></tr>})}</tbody></table></div>}
    {rig.pneumatics.length>0&&<p className="muted">Pistons (Digital Out): {rig.pneumatics.join(', ')}. Their state shows in the inspector; they do not move anything on the field.</p>}
    {rig.controller&&rig.controller.drive!=='none'&&<p className="muted">Controller drive: {rig.controller.drive==='tank'?'tank':rig.controller.drive+' arcade'} (from the VEXcode controller settings), active in Driver practice.</p>}
  </>
}

function RobotPanel({ s }: { s: Studio }) {
  const { options, canConfigure, cad } = s
  const labels = s.generic ? genericProfileLabels : profileLabels
  return <>
    {s.generic
      ? <p>This robot’s profile is saved for its device list, so later versions of the same program find it again. Sizes start from the program’s Drivetrain; response and friction are typical values to tune against the real robot.</p>
      : <p>Edit and save the robot profile. The program’s odometry uses its own <code>pidMmPerTurn</code>; the physical distance per motor turn below drives the simulated robot.</p>}
    <div className="form-grid"><label>Profile name<input value={options.profile.name} onChange={e=>s.editProfile('name',e.target.value)} disabled={!canConfigure}/></label></div>
    <WiringSection s={s}/>
    {profileGroupsFor(s.generic).map(group=><div key={group.title}><h3>{group.title}</h3>{group.note&&<p className="muted">{group.note}</p>}
      <div className="form-grid">{group.keys.map(key=><label key={key}>{labels[key]}<input type="number" step="any" value={options.profile[key]} onChange={e=>s.editProfile(key,e.target.value)} disabled={!canConfigure}/><small>{s.generic?(group.title==='Sensor mounts'?'Measure on the robot':'Estimate'):v32.hardware[key as keyof typeof v32.hardware]?.status??(group.title==='Sensor mounts'?'Measure on the robot':'Estimate')}</small></label>)}</div></div>)}
    <div className="dialog-actions"><button className="primary" onClick={()=>s.saveSettings()}>Save profile</button>
      {s.generic?<button disabled={!canConfigure} onClick={s.fillProfileFromProgram}>Fill in from the program</button>:<button onClick={()=>s.setOpt('profile',defaultProfile)}>Restore defaults</button>}
      <button onClick={()=>fileInput(s.profileFile)}>Import profile</button><button onClick={()=>download('voss-robot-profile.json',s.generic?{profile:options.profile,wiring:s.wiring}:options.profile)}>Export profile</button></div>
    <h3>3D model</h3><p>The built-in model is generated from the sizes above{s.generic?' (a plain chassis with its wheels)':''}. A GLB only changes the look; collisions still use the profile sizes.</p>
    <div className="dialog-actions"><button onClick={()=>fileInput(s.cadFile)}>Choose GLB 2.0</button>{cad&&<button onClick={()=>{URL.revokeObjectURL(cad.url);s.setCad(undefined)}}>Use built-in model</button>}</div>
    {cad&&<div className="form-grid">{(['scale','yaw','height'] as const).map((key,i)=><label key={key}>{['Scale','Yaw °','Height mm'][i]}<input type="number" step="any" value={cad[key]} onChange={e=>s.setCad({...cad,[key]:Number(e.target.value)})}/></label>)}</div>}
  </>
}

function FieldPanel({ s }: { s: Studio }) {
  const { options, canConfigure } = s
  return <>
    <p>Wall-to-wall width {fieldWidth} mm, origin at the field center. Heading 0° faces +Y, 90° faces +X. Alt-click two points to measure distance and angle.</p>
    <div className="dialog-actions"><button className={s.selectedTab==='view'?'active':''} onClick={()=>s.setSelectedTab('view')}>Start pose</button><button className={s.selectedTab==='layout'?'active':''} onClick={()=>s.setSelectedTab('layout')}>Layout</button><button className={s.selectedTab==='loads'?'active':''} onClick={()=>s.setSelectedTab('loads')}>Match loads</button></div>
    {s.selectedTab==='loads'?<LoadPlan s={s}/>:s.selectedTab==='view'?<div className="form-grid">{(['x','y','heading'] as const).map((key,i)=><label key={key}>{['X mm','Y mm','Heading °'][i]}<input type="number" step="any" value={options.start[key]} disabled={!canConfigure} onChange={e=>s.setAnchor({...options.start,[key]:Number(e.target.value)})}/></label>)}</div>:
    <div className="form-grid"><label>Field layout<select value={options.layout} disabled={!canConfigure} onChange={e=>s.setOpt('layout',e.target.value as Layout)}><option value="relative">Relative route · empty field</option><option value="match">Match · collision layout</option><option value="skills">Skills · collision layout</option></select></label>
      <label>Top-view rotation °<input type="number" min="0" max="359" step="1" value={s.mapRotation} onChange={e=>{if(e.currentTarget.value!==''&&e.currentTarget.validity.valid)s.setMapRotation(e.currentTarget.valueAsNumber)}}/></label></div>}
    {s.selectedTab!=='loads'&&<><p className="muted">Start points and planned-route dots use the robot center. The real start position still needs measuring.</p>
    <div className="dialog-actions"><button className="primary" onClick={()=>s.saveSettings()}>Save</button><button disabled={!canConfigure} onClick={()=>s.setAnchor(origin)}>Diagnostic start</button><button disabled={!canConfigure} onClick={()=>s.beginStartPick('position')}>Pick on the top view</button><button disabled={!canConfigure} onClick={()=>s.beginStartPick('heading')}>Pick heading on the top view</button></div></>}
  </>
}

function AutoPanel({ s }: { s: Studio }) {
  const { activeOptions, route, ideal, result, options, stackCheckStart } = s
  // The reference controller and the first-stack check were built for the V32 route.
  const isV32Program = s.source?.program.hash===v32.sources.blocks || s.source?.program.hash===v32.sources.legacyBlocks
  return <>
    <p>{activeOptions.source==='reference'?'Independent reference controller.':'Steps read from the project’s Autonomous blocks, with AND groups as one step.'}</p>
    <div className="table-scroll"><table><thead><tr><th>Step</th><th>Action</th><th>Planned distance</th><th>Planned end pose</th><th>Simulated time</th></tr></thead><tbody>{s.steps.map((name,i)=>{
      const step=result?.steps.find(x=>x.step===i+1)
      return <tr key={i}>
        <td><code>{i+1}</code></td><td>{route?String(route.steps[i][0]):name}</td><td>{route?f2(Number(route.steps[i][1]),1)+' mm':'—'}</td>
        <td>{ideal?f2(ideal.ends[i].x,0)+', '+f2(ideal.ends[i].y,0)+' · '+f2(ideal.ends[i].heading,1)+'°':'—'}</td><td>{step?f2((step.end??result!.duration)-step.start)+' s':'—'}</td>
      </tr>})}</tbody></table></div>
    <div className="dialog-actions"><button className="primary" onClick={()=>s.startRun({mode:'competition'})} disabled={!s.ready||s.busy}>Run 15 s</button><button onClick={()=>s.startRun({mode:'diagnostic'})} disabled={!s.ready||s.busy}>Full run</button>
      {isV32Program&&<button disabled={!s.ready||!s.canConfigure} title={`X ${stackCheckStart.x} mm · Y ${stackCheckStart.y} mm · heading ${stackCheckStart.heading}°`} onClick={()=>s.startRun({mode:'competition',source:'source',layout:'match',physics:'physics',start:stackCheckStart,crazy:false,overrides:{}})}>Check the first stack</button>}
      <button onClick={()=>s.setPanel('timing')}>Time analysis</button></div>
    {s.stepAnalysis.length>0&&<><h3>Run analysis</h3><p>5 ms simulation step · pose sampled every 50 ms. Overlap is estimated from the time each step’s logs cover.</p>
      <div className="table-scroll"><table><thead><tr><th>Step</th><th>Ended</th><th>Distance driven</th><th>Position error</th><th>Longest action</th><th>Result</th></tr></thead>
        <tbody>{s.stepAnalysis.map(a=><tr key={a.step}><td>{a.step}</td><td>{f2(a.ended)} s {a.cancelled?'· cut off':''}</td>
          <td>{f2(a.groundMm,1)} mm</td><td>{a.positionError===null?'—':f2(a.positionError,1)+' mm'}</td>
          <td>{a.dominant?a.dominant.tag+' '+f2(a.dominant.duration)+' s':'—'}</td><td className={a.failures.length?'bad':''}>{a.codes.join(' / ')||'—'}{a.collisions.length?' · contacts '+a.collisions.length:''}</td></tr>)}</tbody></table></div>
      <div className="dialog-actions"><button onClick={()=>download('voss-auto-report.json',s.stepAnalysis)}>Export analysis JSON</button></div></>}
    {isV32Program&&<><h3>Reference controller (V32 only)</h3><p>An independent controller written from the V32 data sheet, on the same virtual hardware. Runs the old 13-step route or single actions.</p>
    <div className="dialog-actions"><select aria-label="Reference test" value={options.referenceCase} onChange={e=>s.setOptions(o=>({...o,referenceCase:e.target.value as ReferenceCase}))}>
      <option value="full">13-step reference route</option><option value="forward">Forward 1 ft</option><option value="reverse">Reverse 0.5 ft</option>
      <option value="turn">Right turn 90°</option><option value="arc">10″ arc</option><option value="invalidArc">7″ (illegal radius)</option>
    </select><button onClick={()=>s.startRun({mode:'diagnostic',source:'reference'})} disabled={!s.source||s.busy}>Run reference</button>
    <button onClick={()=>{s.reset();s.setOptions(o=>({...o,source:'source',overrides:{}}))}}>Back to the program</button></div></>}
  </>
}

function BrainPanel({ s }: { s: Studio }) {
  const { data, options } = s
  return <>
    <div className="wide-metrics"><Metric name="Battery model" value={options.profile.batteryVolts} unit="V"/><Metric name="Sim time" value={f2(s.elapsed)} unit="s"/><Metric name="Devices" value={s.source?.program.devices.length??14}/></div>
    {data?.pistons&&<p>Pistons: {Object.entries(data.pistons).map(([name,on])=><code key={name}>{name} {on?'out':'in'} </code>)}</p>}
    <div className="table-scroll"><table><thead><tr><th>Device</th><th>Port</th><th>Encoder</th><th>Temp estimate</th><th>Load</th><th>Owner task</th></tr></thead><tbody>{(s.source?.program.motors??motors).map(m=><tr key={m.name}><td>{m.name}</td><td>{m.port}</td><td>{f2(data?.motors[m.name]?.turns??0,3)}</td><td>{f2(data?.motors[m.name]?.temp??22,1)}%</td><td>{f2((data?.motors[m.name]?.load??0)*100,1)}%</td><td>{data?.motorOwners[m.name]??'—'}</td></tr>)}</tbody></table></div>
    <h3>Brain screen and console</h3><pre>{s.sim.current?.runtime.messages.slice(-18).map(m=>m.text).join('\n')||'Program output appears here after a run.'}</pre>
  </>
}

function DriverPanel({ s }: { s: Studio }) {
  const { options } = s
  const drive = s.rig?.controller?.drive ?? 'none', bindings = s.rig?.controller?.bindings ?? []
  return <>
    <p>{s.generic
      ? drive==='none'?'The program’s own driver code runs. W/S (or ↑/↓) give Axis3 and Axis2, A/D give Axis1 and Axis4. A gamepad connected to the browser gives all four axes.'
        :'The VEXcode controller drive ('+(drive==='tank'?'tank: W/S drive, A/D turn by mixing the two sticks':drive+' arcade: W/S drive, A/D turn')+') runs together with the program’s driver code. A gamepad gives all four axes.'
      : 'Axis3 drives forward/back, Axis1 turns. Use WASD, the arrow keys, the sliders below or a gamepad connected to the browser.'}</p>
    {bindings.length>0&&<p className="muted">Buttons bound to motors: {bindings.map(b=>b.forward.slice(6)+'/'+b.reverse.slice(6)+' → '+b.motor).join(' · ')}</p>}
    <div className="dialog-actions"><button className="primary" disabled={s.busy||!s.ready} onClick={()=>s.startRun({mode:'driver',source:options.source==='reference'?'source':options.source})}><Gamepad2 size={17}/> Start driver</button><button onClick={()=>{s.setPanel(undefined);s.setView('drive')}}>Driver view</button><button onClick={s.stop} disabled={!s.running&&s.phase!=='paused'}>Stop driver</button></div>
    <div className="driver-fields">{(['Axis3','Axis1'] as const).map(a=><label key={a}>{s.generic?(a==='Axis3'?'Forward':'Turn'):a} <code>{s.virtual[a]}</code><input aria-label={a} type="range" min="-100" max="100" value={s.virtual[a]} onChange={e=>s.setVirtual(v=>({...v,[a]:Number(e.target.value)}))} onPointerUp={()=>s.setVirtual(v=>({...v,[a]:0}))} onPointerCancel={()=>s.setVirtual(v=>({...v,[a]:0}))}/></label>)}</div>
    <div className="dialog-actions">{Object.entries(keyButtons).map(([key,button])=><button key={key} className={s.held.includes(button)?'active':''} onPointerDown={e=>{e.currentTarget.setPointerCapture(e.pointerId);s.setHeld(v=>v.includes(button)?v:[...v,button])}} onPointerUp={()=>s.setHeld(v=>v.filter(x=>x!==button))} onPointerCancel={()=>s.setHeld(v=>v.filter(x=>x!==button))}>{button.slice(6)} <code>{key.toUpperCase()}</code></button>)}</div>
    {!s.generic&&<p>Down macro state <code>{String(s.sim.current?.runtime.get('driverMacroBusy')??0)}</code></p>}
  </>
}

const tuneFields: Record<string,string> = {
  tuneTurnKp:'Turn Kp', tuneTurnKd:'Turn Kd', tuneDriveKp:'Drive Kp', tuneHeadKp:'Heading Kp', pidDecelK:'Drive decel factor',
  pidCap:'Output cap %', pidMinOutput:'Min output %', pidTol:'Settle tolerance', arcCap:'Arc cap %', arcDecel:'Arc decel factor',
}
function TunePanel({ s }: { s: Studio }) {
  const { options, canConfigure } = s
  return <>
    <p>An override replaces the value every time the program sets that variable. Leave a box empty to use the program’s own value. To search many values automatically, use <button className="link" onClick={()=>s.setPanel('sweep')}>PID sweep</button>.</p>
    <div className="form-grid">{Object.entries(tuneFields).map(([key,label])=><label key={key} title={weakInSim[key]}>{label} <code>{key}</code><small className={weakInSim[key]||s.source?.program.assignments?.[key]!==1?'warn-text':''}>{weakInSim[key]?'little effect in the simulator · ':''}{assignmentNote(s.source?.program,key)}</small><input type="number" step="any" placeholder="program value" value={options.overrides[key]??''} disabled={!canConfigure} onChange={e=>{
      const overrides={...options.overrides};if(e.target.value==='')delete overrides[key];else overrides[key]=Number(e.target.value)
      s.setOptions(o=>({...o,overrides,source:Object.keys(overrides).length?'experiment':'source'}))
    }}/></label>)}</div>
    <div className="dialog-actions"><button className="primary" onClick={()=>{s.setBottom('telemetry');s.startRun({mode:'diagnostic',source:'experiment'})}} disabled={!s.ready||s.busy}>Run experiment</button><button onClick={()=>{s.reset();s.setOptions(o=>({...o,overrides:{},source:'source'}))}}>Clear overrides</button></div>
    <h3>Breakpoints</h3><div className="dialog-actions"><input aria-label="Block ID" placeholder="Block ID" value={s.breakText} onChange={e=>s.setBreakText(e.target.value)}/><button onClick={s.nextBreak}>Add or remove</button></div><pre>{s.breakpoints.join('\n')||'No breakpoints'}</pre>
  </>
}

function ReplaysPanel({ s }: { s: Studio }) {
  return <>
    <p>A replay keeps the simulated frames and settings, so you can scrub the timeline to check actions, faults and paths.</p>
    <div className="dialog-actions"><button className="primary" disabled={!s.result} onClick={()=>s.saveReplay()}>Save this run</button><button onClick={()=>fileInput(s.replayFile)}>Open replay JSON</button></div>
    <div className="library">{s.library.map(r=><div key={r.id}><button onClick={()=>s.openReplay(r.replay)}><History size={17}/>{r.title}</button><ToolButton icon={ArrowDownToLine} title="Export this replay" onClick={()=>download('voss-replay.json',r.replay)}/></div>)}{!s.library.length&&<p className="muted">No saved replays.</p>}</div>
  </>
}

function ComparePanel({ s }: { s: Studio }) {
  const { other, source, comparison } = s
  return <>
    <p>Run two projects with the same start, physics and settings, and compare the results.</p><div className="dialog-actions"><button className="primary" onClick={()=>fileInput(s.compareFile)}>Import project to compare</button><button disabled={!other||!!blocking(other.program.issues).length||!s.ready||s.busy} onClick={s.runPair}>Run both</button><button disabled={!s.overlay} onClick={()=>s.setOverlay(undefined)}>Hide compared path</button></div>
    {other&&source&&(()=>{const d=diffPrograms(source.program,other.program);return <div className="info-box"><b>{other.program.name}</b><div>Added {d.added} · removed {d.removed} · changed {d.changed} · devices {d.devicesChanged?'changed':'same'}</div>{d.proceduresAdded.length>0&&<div>New My Blocks: {d.proceduresAdded.join(', ')}</div>}{blocking(other.program.issues).length>0&&<span className="bad">{blocking(other.program.issues).length} compatibility issues</span>}</div>})()}
    {comparison&&<><div className="wide-metrics"><Metric name={comparison.a.program} value={f2(comparison.a.duration)} unit="s"/><Metric name={comparison.b.program} value={f2(comparison.b.duration)} unit="s"/><Metric name="Difference" value={f2(comparison.b.duration-comparison.a.duration)} unit="s"/><Metric name="B contacts" value={comparison.b.collisions.length}/></div><div className="dialog-actions"><button onClick={()=>s.openReplay(comparison.a)}>Replay A with B’s path</button><button onClick={()=>s.openReplay(comparison.b)}>Replay B</button></div></>}
  </>
}

function MechanismPanel({ s }: { s: Studio }) {
  const { fit, options } = s
  return <>
    <p>Fit lift or intake speed from measured turns and seconds. The model is <code>offset + turns / speed</code>; residuals show how well it fits. To calibrate the drive from a whole real run, use <button className="link" onClick={()=>s.setPanel('real')}>Real robot</button>.</p>
    <div className="dialog-actions"><select aria-label="Mechanism" value={s.fitTarget} onChange={e=>{const t=e.target.value as 'lift'|'intake';s.setFitTarget(t);s.setMeasurements(v32.historical[t==='lift'?'liftTurns':'intakeTurns'].map(a=>a.join(',')).join('\n'));s.setFit(undefined)}}><option value="lift">Lift</option><option value="intake">Intake</option></select><button onClick={()=>fileInput(s.calibrationFile)}>Import CSV</button></div>
    <label className="stack-label">Data · turns,seconds<textarea aria-label="Fit data" rows={5} value={s.measurements} onChange={e=>{s.setMeasurements(e.target.value);s.setFit(undefined)}}/></label>
    <div className="dialog-actions"><button className="primary" onClick={s.fitMeasurements}>Fit speed</button><button disabled={!fit||!s.canConfigure} onClick={()=>{if(fit){const profile:Profile={...options.profile,[s.fitTarget==='lift'?'liftRps':'intakeRps']:fit.turnsPerS};s.setOpt('profile',profile);s.saveSettings(profile)}}}>Save speed to profile</button></div>
    {fit&&<div className="wide-metrics"><Metric name="Speed" value={f2(fit.turnsPerS,4)} unit="turn/s"/><Metric name="Offset" value={f2(fit.offsetS,4)} unit="s"/><Metric name="RMSE" value={f2(fit.rmseS,4)} unit="s"/><Metric name="Samples" value={fit.count}/></div>}
    {fit&&<div className="table-scroll"><table aria-label="Fit residuals"><thead><tr><th>Turns</th><th>Measured s</th><th>Fit s</th><th>Residual s</th></tr></thead><tbody>{fit.samples.map((row,i)=><tr key={i}><td>{f2(row.turns,3)}</td><td>{f2(row.seconds,4)}</td><td>{f2(row.predictedS,4)}</td><td>{f2(row.residualS,4)}</td></tr>)}</tbody></table></div>}
    <h3>Still to measure</h3><ul>{v32.uncalibrated.items.map(x=><li key={x}>{x}</li>)}</ul>
  </>
}

function BatchPanel({ s }: { s: Studio }) {
  const { cmpStats, options } = s
  return <>
    <p>Headless full runs in a background worker, each with small random changes (reproducible by seed). The ranges are estimates.</p>
    <div className="form-grid"><label>Runs<input type="number" min="1" max="500" value={s.batchCount} disabled={s.batchWorking} onChange={e=>s.setBatchCount(Math.min(500,Math.max(1,Number(e.target.value))))}/></label><label>First seed<input type="number" value={options.seed} disabled={s.batchWorking} onChange={e=>s.setOptions(o=>({...o,seed:Number(e.target.value)>>>0}))}/></label></div>
    <p className="mono">±{variability.startMm} mm · ±{variability.headingDeg}° · ±{variability.batteryVolts} V · traction ±{variability.traction} · drift ±{variability.driftDegS}°/s</p>
    <div className="dialog-actions"><button className="primary" disabled={s.batchWorking||!s.source||!!blocking(s.source.program.issues).length} onClick={s.runBatch}>Run batch</button>{s.batchWorking&&<button onClick={()=>{s.worker.current?.terminate();s.setBatchWorking(false)}}>Cancel</button>}<button disabled={!cmpStats||s.batchWorking||s.busy} onClick={s.openWorst}>Replay the worst run</button><button disabled={!s.batchRows.length} onClick={()=>download('voss-batch.json',s.batchRows)}>Export results</button></div>
    <progress value={s.batchRows.length} max={s.batchCount}/><p>{s.batchRows.length} / {s.batchCount}</p>
    {cmpStats&&<><div className="wide-metrics"><Metric name="Mean" value={f2(cmpStats.mean)} unit="s"/><Metric name="Median" value={f2(cmpStats.median)} unit="s"/><Metric name="P95" value={f2(cmpStats.p95)} unit="s"/><Metric name="Done in 15 s" value={f2(cmpStats.completed*100,0)} unit="%"/><Metric name="Done, no faults" value={f2(cmpStats.success*100,0)} unit="%"/><Metric name="With contacts" value={f2(cmpStats.collisionRate*100,0)} unit="%"/><Metric name="Worst seed" value={cmpStats.worst.seed}/></div><pre>{JSON.stringify(cmpStats.failureReasons,null,2)}</pre></>}
  </>
}

function RulesPanel() {
  return <>
    <div className="info-box"><b>V5RC Override · 2.1</b><span>Rules checked against the 2026-10-08 release</span></div>
    <p>The relative route has no scoring. The field layouts show a partial score from the colored upper halves of pins seated in goals. Toggle ownership, yellow pins, stacks, the autonomous bonus and win points need the full rules and contact checks.</p>
    <p>R10 caps total motor power at 88 W; R11 caps a subsystem at 55 W. Check each real motor’s SKU. The virtual load is a separate running estimate.</p>
    <div className="dialog-actions"><a href="https://manuals.vex.com/v5/override/v2.1/game/" target="_blank" rel="noreferrer">Official scoring rules</a><a href="https://manuals.vex.com/v5/override/v2.1/appendix-a/" target="_blank" rel="noreferrer">Official field specs</a></div>
  </>
}

function SettingsPanel({ s }: { s: Studio }) {
  return <>
    <div className="form-grid"><label>Speed<select value={s.speed} onChange={e=>s.setSpeed(+e.target.value)}>{[.25,.5,1,2,4].map(v=><option key={v} value={v}>{v}×</option>)}</select></label>
      <label>3D view height<input type="range" min="310" max="820" value={s.sceneSize} onChange={e=>s.setSceneSize(+e.target.value)}/></label></div>
    <div className="dialog-actions"><button className="primary" onClick={()=>s.saveSettings()}>Save settings</button><button onClick={()=>s.setHideInspector(v=>!v)}>Show or hide the inspector</button></div>
    <p>Settings and replays are stored in this browser (IndexedDB). Export JSON to move them to another browser.</p>
  </>
}

function HelpPanel() {
  return <>
    <ol>
      <li>Pick a mode (15 s match, 60 s skills, full run or driver) and press <b>Run</b>.</li>
      <li>Check the result in the timeline, telemetry, tasks, log and collisions tabs below the field.</li>
      <li>Drag a new <code>.v5blocks</code> from VEXcode onto the page to run it. Drag a robot log (Auto Viewer export or console text) to compare with the real robot.</li>
      <li><b>Time analysis</b> shows where the 15 s go and which steps could run together. <b>PID sweep</b> tries many tuning values. <b>Test bench</b> runs turn, drive and lift tests with your own My Blocks.</li>
      <li><b>Real robot</b> lists the runs saved in the Auto Viewer and plays any of them on the field (▶ in the timeline), next to a see-through simulated ghost of the same program, lined up step by step (the step badges show which side was faster). It compares every step and can calibrate the simulator to match. In the Auto Viewer, <b>⋯ → Open in simulator</b> does the same in one click, and VOSS keeps the run under <b>Saved in VOSS</b> to watch again.</li>
      <li>The sidebar has five sections: <b>Workspace</b>, <b>Setup</b>, <b>Real &amp; replays</b>, <b>Tuning</b> and <b>Analysis</b>. Each opens its tools as tabs.</li>
    </ol>
    <p><kbd>Space</kbd> pauses or resumes. <kbd>Esc</kbd> closes a panel or leaves full-screen.</p>
    <p>Physics, mechanisms and collisions are model estimates. Measure the real start position and field setup.</p>
  </>
}
