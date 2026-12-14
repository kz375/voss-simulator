import type { ReactNode } from 'react'
import { Box, ChartNoAxesCombined, Focus, Gamepad2, Grid3X3, Ruler, SlidersHorizontal } from 'lucide-react'
import type { Program } from '../core/blocks'
import type { Layout, LoaderAction } from '../core/field'
import type { Pose, Profile } from '../core/model'
import type { Frame, Replay } from '../core/simulation'
import type { Quality, View } from '../ui/Viewport'

export type Panel = 'robot'|'field'|'auto'|'import'|'brain'|'driver'|'tune'|'sweep'|'bench'|'calibrate'|'real'|'timing'|'replays'|'compare'|'batch'|'rules'|'settings'|'help'
export type Bottom = 'timeline'|'telemetry'|'tasks'|'log'|'collisions'
export type Inspector = 'motors'|'sensors'|'controller'
export type Source = { program: Program; bytes: Uint8Array<ArrayBuffer> }
export type Setup = { version?: string; profile: Profile; robots?: Record<string, unknown>; start: Pose; layout: Layout; quality?: Quality|'低'|'中'|'高'; speed?: number; sceneSize?: number; hideInspector?: boolean; mapRotation?: number; loads?: LoaderAction[] }

export const labels: Record<Panel,string> = {
  robot:'Robot setup', field:'Field setup', auto:'Autonomous route', import:'Import VEXcode', brain:'Virtual Brain', driver:'Driver practice',
  tune:'PID lab', sweep:'PID sweep', bench:'Test bench', calibrate:'Mechanism timing', real:'Real robot', timing:'Time analysis',
  replays:'Replays', compare:'Version compare', batch:'Batch test', rules:'Override rules', settings:'Settings', help:'Help',
}
export type Icon = typeof Box
/** The sidebar: five sections. A section with several tools opens them as tabs in one window. */
export type GroupId = 'workspace'|'setup'|'runs'|'tuning'|'analysis'
export const groups: {id:GroupId; label:string; icon:Icon; panels:Panel[]}[] = [
  {id:'workspace',label:'Workspace',icon:Grid3X3,panels:[]},
  {id:'setup',label:'Setup',icon:Box,panels:['robot','field','auto','import']},
  {id:'runs',label:'Real & replays',icon:Ruler,panels:['real','replays']},
  {id:'tuning',label:'Tuning',icon:SlidersHorizontal,panels:['tune','sweep','bench','calibrate','driver','brain']},
  {id:'analysis',label:'Analysis',icon:ChartNoAxesCombined,panels:['timing','compare','batch']},
]
export const groupOf = (panel?: Panel) => panel ? groups.find(g => g.panels.includes(panel)) : undefined
export const viewLabels: Record<View,string> = { orbit:'3D', top:'Top', follow:'Follow', drive:'Driver' }
export const viewIcons: Record<View,Icon> = { orbit:Box, top:Grid3X3, follow:Focus, drive:Gamepad2 }
export const bottomLabels: Record<Bottom,string> = { timeline:'Timeline', telemetry:'Telemetry', tasks:'Tasks', log:'Log', collisions:'Collisions' }
export const inspectorLabels: Record<Inspector,string> = { motors:'Motors', sensors:'Sensors', controller:'Controller' }

export const profileLabels: Record<Exclude<keyof Profile,'name'>,string> = {
  lengthMm:'Length (mm)', widthMm:'Width (mm)', massKg:'Mass (kg)', physicalTrackMm:'Track width, physical (mm)', wheelbaseMm:'Wheelbase (mm)',
  wheelDiameterMm:'Wheel diameter (mm)', wheelRatio:'Wheel turns per motor turn', physicalMmPerTurn:'Distance per motor turn (mm)', kinematicTrackMm:'Track width, kinematic (mm)',
  driveTauS:'Drive response time (s)', scrubRatio:'Turn scrub ratio', traction:'Traction', liftRps:'Lift speed up (turn/s)', liftDownRps:'Lift speed down (turn/s)', intakeRps:'Intake speed in (turn/s)', intakeOutRps:'Intake speed out (turn/s)',
  ratchetTurns:'Ratchet travel (turn)', liftTravelMmPerTurn:'Lift height per turn (mm)', bottomSwitchTurns:'Bottom switch position (turn)',
  batteryVolts:'Battery model (V)', inertialDriftDegS:'IMU drift (°/s)', leftEfficiency:'Left side response', rightEfficiency:'Right side response',
  intakeSeatTurns:'Intake turns past a stack before it jams', batteryPct:'Battery charge (%)', turnStartCwPct:'Turn right: start (% of 12 V)', turnStartCcwPct:'Turn left: start (% of 12 V)',
  turnKeepCwPct:'Turn right: keep turning (%)', turnKeepCcwPct:'Turn left: keep turning (%)', driveStartPct:'Drive straight: start (%)',
  frontDistX:'Distance12 (front) X mm', frontDistY:'Distance12 (front) Y mm', frontDistZ:'Distance12 (front) height mm', frontDistHeading:'Distance12 (front) facing °',
  sideDistX:'Distance16 (side) X mm', sideDistY:'Distance16 (side) Y mm', sideDistZ:'Distance16 (side) height mm', sideDistHeading:'Distance16 (side) facing °',
  opticalX:'Optical6 X mm', opticalY:'Optical6 Y mm', opticalZ:'Optical6 height mm',
  gpsX:'GPS14 real mount X mm', gpsY:'GPS14 real mount Y mm', gpsHeading:'GPS14 real mount angle °',
  gpsInstalled:'GPS14 fitted (1 yes, 0 no)', sideDistInstalled:'Distance16 (side) fitted (1 yes, 0 no)',
}
/** Profile fields grouped for the robot setup panel. */
export const profileGroups: { title: string; note?: string; keys: Exclude<keyof Profile,'name'>[] }[] = [
  { title:'Chassis', keys:['lengthMm','widthMm','massKg','physicalTrackMm','wheelbaseMm','wheelDiameterMm','wheelRatio','physicalMmPerTurn','kinematicTrackMm'] },
  { title:'Drive response', keys:['driveTauS','scrubRatio','traction','leftEfficiency','rightEfficiency','batteryVolts','batteryPct','inertialDriftDegS'] },
  { title:'Drive friction', note:'Voltage commands only (the autonomous PID). An output below “start” does not move the robot; once moving it keeps going down to “keep turning”. Fitted to the real robot.',
    keys:['turnStartCwPct','turnStartCcwPct','turnKeepCwPct','turnKeepCcwPct','driveStartPct'] },
  { title:'Mechanisms', keys:['liftRps','liftDownRps','intakeRps','intakeOutRps','intakeSeatTurns','ratchetTurns','liftTravelMmPerTurn','bottomSwitchTurns'] },
  { title:'Sensor mounts', note:'Robot frame: X to the right, Y forward, from the chassis center. Facing 0° = forward, 90° = right.',
    keys:['frontDistX','frontDistY','frontDistZ','frontDistHeading','sideDistX','sideDistY','sideDistZ','sideDistHeading','opticalX','opticalY','opticalZ','gpsX','gpsY','gpsHeading','sideDistInstalled','gpsInstalled'] },
]

/** Labels for a generic robot: its distance sensors all read from the front mount. */
export const genericProfileLabels: typeof profileLabels = {
  ...profileLabels,
  frontDistX:'Distance sensors X mm', frontDistY:'Distance sensors Y mm', frontDistZ:'Distance sensors height mm', frontDistHeading:'Distance sensors facing °',
  opticalX:'Optical sensor X mm', opticalY:'Optical sensor Y mm', opticalZ:'Optical sensor height mm',
  gpsX:'GPS real mount X mm', gpsY:'GPS real mount Y mm', gpsHeading:'GPS real mount angle °', gpsInstalled:'GPS fitted (1 yes, 0 no)',
}
/** The profile groups shown for the loaded robot (a generic robot has no lift, intake or side sensor). */
export function profileGroupsFor(generic: boolean) {
  if (!generic) return profileGroups
  return profileGroups.filter(g => g.title !== 'Mechanisms').map(g => g.title === 'Drive friction'
    ? { ...g, note: 'Voltage commands only (motors spun “at voltage”). An output below “start” does not move the robot; once moving it keeps going down to “keep turning”. Drivetrain blocks and velocity commands are not affected.' }
    : g.title === 'Sensor mounts' ? { ...g, keys: g.keys.filter(k => !k.startsWith('sideDist')) } : g)
}

export const keyButtons: Record<string,string> = {q:'ButtonL1',e:'ButtonL2',j:'ButtonR1',k:'ButtonR2',u:'ButtonUp',m:'ButtonDown',y:'ButtonY',i:'ButtonX',n:'ButtonB',h:'ButtonA',o:'ButtonLeft',p:'ButtonRight'}
export const gamepadMap: Record<number,string> = {4:'ButtonL1',6:'ButtonL2',5:'ButtonR1',7:'ButtonR2',12:'ButtonUp',13:'ButtonDown',3:'ButtonY',2:'ButtonX',0:'ButtonB',1:'ButtonA',14:'ButtonLeft',15:'ButtonRight'}
export const routeShort = ['ArcPath + Lift + Intake','Lift 1','Reverse + Out','Turn −60° + Home','Drive + Pick 3','Turn 125°','Drive + Lift 2','Reverse + Out','Turn −43.5° + Home','Drive + Pick 4','Turn 120°','Drive 1 ft','Reverse + Out']

export const emptyFrames: Frame[] = []
/** Variables the simulator barely reacts to, with the reason. */
export const weakInSim: Record<string,string> = {
  tuneHeadKp: 'Little effect here: both drive sides are identical, so the simulated robot never drifts off heading. Set Left side response to about 0.97 in Robot setup to give it something to correct.',
  tuneDriveKp: 'Little effect here: drive speed is set mostly by the decel profile (pidDecelK), as on the real robot.',
}
/** "set in N places" hint for a program variable. */
export function assignmentNote(program: { assignments?: Record<string, number> } | undefined, name: string) {
  const n = program?.assignments?.[name]
  if (n === undefined) return program?.assignments ? 'never set by the program: an override has no effect' : ''
  return n === 1 ? 'set in 1 place' : 'set in ' + n + ' places: the override replaces all of them'
}
const layoutNames = { relative:'Relative route (empty field)', match:'Match field', skills:'Skills field' } as const
/** One line saying which field, physics and start a background run will use. */
export const usesLine = (o: { layout: keyof typeof layoutNames; physics: string; start: Pose }) =>
  'Uses: ' + layoutNames[o.layout] + ' · ' + (o.physics==='physics'?'Physics':'Kinematic') + ' · start ' + Math.round(o.start.x) + ', ' + Math.round(o.start.y) + ' mm, ' + Math.round(o.start.heading) + '°'
export const wrapDegrees = (angle:number) => (angle%360+360)%360
export const setText = (error:unknown) => error instanceof Error ? error.message : String(error)
export const fileInput = (ref:{current:HTMLInputElement|null}) => ref.current?.click()
export const immutableSet = <T,>(values:T[], value:T) => values.includes(value)?values.filter(v=>v!==value):[...values,value]
export const projectName = (name:string) => name.replace(/\.(v5blocks|py)$/i,'').replace(/_/g,' ')

/**
 * Auto Viewer (data site), on the same GitHub Pages origin as VOSS, so the two hand runs over through the link
 * (core/link.ts). Elsewhere (local dev, tests) it is looked for at /override-auto-viewer/ on the same origin.
 */
const PAGES_VIEWER = 'https://kz375.github.io/override-auto-viewer/'
export const VIEWER_URL = typeof location === 'undefined' || location.hostname === 'kz375.github.io' || !/^https?:$/.test(location.protocol)
  ? PAGES_VIEWER : location.origin + '/override-auto-viewer/'
export const telemetryText = (r:Replay) => (r.console??[]).map(c=>c.text).join('\n')
/** Same text, same id: the Auto Viewer keeps one copy of a simulated run however often it is sent. */
function fingerprint(text:string){let h=2166136261;for(let i=0;i<text.length;i++)h=Math.imul(h^text.charCodeAt(i),16777619)>>>0;return h.toString(36)}
/** What VOSS hands the Auto Viewer: a simulated run's telemetry (#R/#S/#O lines), marked as simulated. */
export function viewerPayload(r:Replay){
  const text=telemetryText(r)
  return {kind:'voss-run',type:'voss-run',program:r.program,hash:r.hash,text,runId:'voss:'+r.hash.slice(0,12)+':'+fingerprint(text),sim:true}
}

/** Start a module worker; the offline single-file build inlines it instead. */
export async function startWorker(kind:'batch'|'jobs'): Promise<Worker> {
  if (import.meta.env.MODE==='offline') {
    const W = kind==='batch' ? (await import('../core/batch.worker?worker&inline')).default : (await import('../core/jobs.worker?worker&inline')).default
    return new W()
  }
  return kind==='batch'
    ? new Worker(new URL('../core/batch.worker.ts',import.meta.url),{type:'module'})
    : new Worker(new URL('../core/jobs.worker.ts',import.meta.url),{type:'module'})
}

export function ToolButton({ icon:Glyph, title, onClick, disabled, active }: {icon:Icon;title:string;onClick:()=>void;disabled?:boolean;active?:boolean}) {
  return <button className={'icon-button'+(active?' active':'')} aria-label={title} aria-pressed={active} title={title} onClick={onClick} disabled={disabled}><Glyph size={16}/></button>
}
export function Metric({name,value,unit}: {name:string;value:ReactNode;unit?:string}) {
  return <div className="metric"><span>{name}</span><b>{value} {unit&&<small>{unit}</small>}</b></div>
}
