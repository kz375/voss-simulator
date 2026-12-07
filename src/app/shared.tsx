import type { ReactNode } from 'react'
import {
  Box, ChartNoAxesCombined, ClipboardList, Cpu, FileUp, Flag, FlaskConical, Focus, Gamepad2, GitCompareArrows,
  Grid3X3, History, ListChecks, Ruler, SlidersHorizontal, Timer, Wrench,
} from 'lucide-react'
import type { Program } from '../core/blocks'
import type { Layout } from '../core/field'
import type { Pose, Profile } from '../core/model'
import type { Frame, Replay } from '../core/simulation'
import type { Quality, View } from '../ui/Viewport'

export type Panel = 'robot'|'field'|'auto'|'import'|'brain'|'driver'|'tune'|'sweep'|'bench'|'calibrate'|'real'|'timing'|'replays'|'compare'|'batch'|'rules'|'settings'|'help'
export type Bottom = 'timeline'|'telemetry'|'tasks'|'log'|'collisions'
export type Inspector = 'motors'|'sensors'|'controller'
export type Source = { program: Program; bytes: Uint8Array<ArrayBuffer> }
export type Setup = { version?: string; profile: Profile; start: Pose; layout: Layout; quality?: Quality|'低'|'中'|'高'; speed?: number; sceneSize?: number; hideInspector?: boolean; mapRotation?: number }

export const labels: Record<Panel,string> = {
  robot:'Robot setup', field:'Field setup', auto:'Autonomous route', import:'Import VEXcode', brain:'Virtual Brain', driver:'Driver practice',
  tune:'PID lab', sweep:'PID sweep', bench:'Test bench', calibrate:'Mechanism timing', real:'Real robot', timing:'Time analysis',
  replays:'Replays', compare:'Version compare', batch:'Batch test', rules:'Override rules', settings:'Settings', help:'Help',
}
export type Icon = typeof Box
export const nav: {section:string; links:{p?:Panel;label?:string;icon:Icon}[]}[] = [
  {section:'Project',links:[{label:'Workspace',icon:Grid3X3},{p:'robot',icon:Box},{p:'field',icon:Flag},{p:'auto',icon:ClipboardList},{p:'import',icon:FileUp}]},
  {section:'Tuning',links:[{p:'tune',icon:SlidersHorizontal},{p:'sweep',icon:Wrench},{p:'bench',icon:ListChecks},{p:'calibrate',icon:FlaskConical},{p:'driver',icon:Gamepad2},{p:'brain',icon:Cpu}]},
  {section:'Analysis',links:[{p:'real',icon:Ruler},{p:'timing',icon:Timer},{p:'replays',icon:History},{p:'compare',icon:GitCompareArrows},{p:'batch',icon:ChartNoAxesCombined}]},
]
export const viewLabels: Record<View,string> = { orbit:'3D', top:'Top', follow:'Follow', drive:'Driver' }
export const viewIcons: Record<View,Icon> = { orbit:Box, top:Grid3X3, follow:Focus, drive:Gamepad2 }
export const bottomLabels: Record<Bottom,string> = { timeline:'Timeline', telemetry:'Telemetry', tasks:'Tasks', log:'Log', collisions:'Collisions' }
export const inspectorLabels: Record<Inspector,string> = { motors:'Motors', sensors:'Sensors', controller:'Controller' }
export const qualityLabels: Record<Quality,string> = { low:'Low', medium:'Medium', high:'High' }
export const legacyQuality: Record<string,Quality> = { '低':'low', '中':'medium', '高':'high', low:'low', medium:'medium', high:'high' }

export const profileLabels: Record<Exclude<keyof Profile,'name'>,string> = {
  lengthMm:'Length (mm)', widthMm:'Width (mm)', massKg:'Mass (kg)', physicalTrackMm:'Track width, physical (mm)', wheelbaseMm:'Wheelbase (mm)',
  wheelDiameterMm:'Wheel diameter (mm)', wheelRatio:'Wheel turns per motor turn', physicalMmPerTurn:'Distance per motor turn (mm)', kinematicTrackMm:'Track width, kinematic (mm)',
  driveTauS:'Drive response time (s)', scrubRatio:'Turn scrub ratio', traction:'Traction', liftRps:'Lift speed under load (turn/s)', intakeRps:'Intake speed under load (turn/s)',
  ratchetTurns:'Ratchet travel (turn)', liftTravelMmPerTurn:'Lift height per turn (mm)', bottomSwitchTurns:'Bottom switch position (turn)',
  batteryVolts:'Battery model (V)', inertialDriftDegS:'IMU drift (°/s)', leftEfficiency:'Left side response', rightEfficiency:'Right side response',
  frontDistX:'Distance12 (front) X mm', frontDistY:'Distance12 (front) Y mm', frontDistZ:'Distance12 (front) height mm', frontDistHeading:'Distance12 (front) facing °',
  sideDistX:'Distance16 (side) X mm', sideDistY:'Distance16 (side) Y mm', sideDistZ:'Distance16 (side) height mm', sideDistHeading:'Distance16 (side) facing °',
  opticalX:'Optical6 X mm', opticalY:'Optical6 Y mm', opticalZ:'Optical6 height mm',
  gpsX:'GPS14 real mount X mm', gpsY:'GPS14 real mount Y mm', gpsHeading:'GPS14 real mount angle °',
}
/** Profile fields grouped for the robot setup panel. */
export const profileGroups: { title: string; note?: string; keys: Exclude<keyof Profile,'name'>[] }[] = [
  { title:'Chassis', keys:['lengthMm','widthMm','massKg','physicalTrackMm','wheelbaseMm','wheelDiameterMm','wheelRatio','physicalMmPerTurn','kinematicTrackMm'] },
  { title:'Drive response', keys:['driveTauS','scrubRatio','traction','leftEfficiency','rightEfficiency','batteryVolts','inertialDriftDegS'] },
  { title:'Mechanisms', keys:['liftRps','intakeRps','ratchetTurns','liftTravelMmPerTurn','bottomSwitchTurns'] },
  { title:'Sensor mounts', note:'Robot frame: X to the right, Y forward, from the chassis center. Facing 0° = forward, 90° = right.',
    keys:['frontDistX','frontDistY','frontDistZ','frontDistHeading','sideDistX','sideDistY','sideDistZ','sideDistHeading','opticalX','opticalY','opticalZ','gpsX','gpsY','gpsHeading'] },
]

export const keyButtons: Record<string,string> = {q:'ButtonL1',e:'ButtonL2',j:'ButtonR1',k:'ButtonR2',u:'ButtonUp',m:'ButtonDown',y:'ButtonY'}
export const gamepadMap: Record<number,string> = {4:'ButtonL1',6:'ButtonL2',5:'ButtonR1',7:'ButtonR2',12:'ButtonUp',13:'ButtonDown',3:'ButtonY'}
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

/** Auto Viewer (data site). Same GitHub Pages origin, so a run can be handed over through localStorage; postMessage covers other origins. */
export const VIEWER_URL = 'https://kz375.github.io/override-auto-viewer/'
export const telemetryText = (r:Replay) => (r.console??[]).map(c=>c.text).join('\n')
export function openInViewer(r:Replay){
  const payload={type:'voss-run',program:r.program,hash:r.hash,text:telemetryText(r)}
  try{localStorage.setItem('voss.run',JSON.stringify(payload))}catch{/* storage full or blocked: postMessage still works */}
  const viewer=window.open(VIEWER_URL+'?from=voss','_blank')
  const onMessage=(e:MessageEvent)=>{
    if(e.source!==viewer||e.data?.type!=='voss-viewer-ready')return
    viewer?.postMessage(payload,'*');window.removeEventListener('message',onMessage)
  }
  window.addEventListener('message',onMessage)
  setTimeout(()=>window.removeEventListener('message',onMessage),30000)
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
