import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react'
import { analyzeSteps } from '../core/analysis'
import { createPreloadPin, preloadId, type Collision } from '../core/collision'
import { blocking, parseBlocks, routeSteps, type Program } from '../core/blocks'
import { genericProfile, rigFor, type Wiring } from '../core/rig'
import { parseProgram } from '../core/python'
import { halfField, loaderSpec, stockAfter, type LoaderAction, type PinColor } from '../core/field'
import { validLoad } from '../core/loading'
import { combos, type CalibrationResult, type SweepRow, type SweepVar } from '../core/jobs'
import { competitionStackCheckStart, defaultProfile, DEG, firstStackCheckStart, fitTiming, idealRoute, legacyRoute, localToField, origin, routeForSource, validateProfile, v32, type Pose, type Profile } from '../core/model'
import { calibrationKeys, compareRuns, parseRealFile, profileForReal, parseRealLines, readSavedReal, realKey, realPath, rememberRun, simAsReal, viewerRuns, viewerRunsKey, type CalibrationKey, type RealRun, type SavedReal, type ViewerEntry } from '../core/realrun'
import { alignedTime, buildRealReplay, frameAt, frameLookup, isRealReplay } from '../core/realReplay'
import { batchStats, defaults, DT, headless, modeLimitS, perturb, Simulation, SIM_VERSION, v32PreloadAlliance, type BatchRow, type Frame, type Options, type Replay } from '../core/simulation'
import { loadReplays, readReplay, storeGet, storePut, validateGlb } from '../core/storage'
import { createLink, linkMessage, type Link, type Received } from '../core/link'
import { benchResults, benchTests, type BenchResult } from '../core/testbench'
import { timingAnalysis, type Timing } from '../core/timing'
import { f2 } from '../ui/Telemetry'
import type { Cad, Layers, StartPicker, View } from '../ui/Viewport'
import {
  gamepadMap, immutableSet, keyButtons, projectName, routeShort, setText, startWorker, VIEWER_URL, viewerPayload, wrapDegrees,
  type Bottom, type Inspector, type Panel, type Setup, type Source,
} from './shared'

/** Name the workers parse with: the extension tells them which parser to use. */
const workerName=(p:Program)=>p.kind==='python'&&!/\.py$/i.test(p.name)?p.name+'.py':p.name
const initialLayers: Layers = {planned:true,actual:true,odom:true,collider:false,objects:true,grid:false}
export const workspaceDefaults: Options = {...defaults,layout:'match',start:competitionStackCheckStart}
export const defaultSweep: SweepVar[] = [
  {name:'tuneTurnKp',values:[0.9,1.2,1.5]},
  {name:'tuneTurnKd',values:[0.08,0.12,0.16]},
  {name:'pidDecelK',values:[0.16,0.2,0.24]},
]
export type Job = { kind: 'sweep'|'calibrate'; done: number; total: number; startedAt: number }

type LastProgram = { name: string; bytes: Uint8Array<ArrayBuffer>; saved: string }
/**
 * A robot's identity for saving its profile: the program's device list (types, names, ports). Later versions of a
 * team's program usually keep the same devices, so they find the same saved robot.
 */
export const robotKey = (p: Program) => p.devices.map(d => d.type + ':' + d.name + ':' + d.port.join(',')).sort().join('|')
/** A robot file: profile and wiring (older files hold only the profile). */
export function readRobotFile(value: unknown): { profile: Profile; wiring?: Wiring } {
  const v = value as { profile?: unknown; wiring?: unknown } | null
  if (v && typeof v === 'object' && 'profile' in v) {
    const wiring = v.wiring && typeof v.wiring === 'object' ? cleanWiring(v.wiring as Record<string, unknown>) : undefined
    return { profile: validateProfile(v.profile), wiring }
  }
  return { profile: validateProfile(value) }
}
function cleanWiring(raw: Record<string, unknown>): Wiring {
  const out: Wiring = {}
  for (const [name, entry] of Object.entries(raw).slice(0, 40)) {
    const e = entry as { role?: unknown; flip?: unknown } | null
    if (e && ['left', 'right', 'mechanism', 'unused'].includes(String(e.role))) out[name.slice(0, 80)] = { role: e.role as Wiring[string]['role'], flip: e.flip === true }
  }
  return out
}
export function useStudio(){
  const [source,setSource]=useState<Source>(), [baseline,setBaseline]=useState<Source>(), [other,setOther]=useState<Source>()
  const [options,setOptions]=useState<Options>(workspaceDefaults), [phase,setPhase]=useState<'idle'|'running'|'paused'|'done'|'replay'>('idle')
  const [panel,setPanel]=useState<Panel>(), [bottom,setBottom]=useState<Bottom>('timeline'), [inspector,setInspector]=useState<Inspector>('motors')
  const [cameraCommand,setCameraCommand]=useState<{type:'in'|'out'|'fit';serial:number}>()
  const camera=(type:'in'|'out'|'fit')=>setCameraCommand(x=>({type,serial:(x?.serial??0)+1}))
  const [view,setView]=useState<View>('orbit'), [layers,setLayers]=useState<Layers>(initialLayers)
  const [pickingStart,setPickingStart]=useState<StartPicker>()
  const [mapRotation,setMapRotation]=useState(0)
  const [speed,setSpeed]=useState(1), [shown,setShown]=useState<Frame>(), [frames,setFrames]=useState<Frame[]>([]), [result,setResult]=useState<Replay>()
  const [selectedCollision,setSelectedCollision]=useState<Collision>()
  const [activeStep,setActiveStep]=useState(0), [toast,setToast]=useState(''), [error,setError]=useState('')
  const [breakpoints,setBreakpoints]=useState<string[]>([]), [breakText,setBreakText]=useState(''), [overlay,setOverlay]=useState<Frame[]>()
  const [selectedTab,setSelectedTab]=useState<'layout'|'view'|'loads'>('view'), [showLayers,setShowLayers]=useState(false)
  const [focus,setFocus]=useState(false), [hideInspector,setHideInspector]=useState(false), [sceneSize,setSceneSize]=useState(560)
  const [measure,setMeasure]=useState(''), [cad,setCad]=useState<Cad>()
  const [library,setLibrary]=useState<{id:string;title:string;replay:Replay}[]>([]), [batchRows,setBatchRows]=useState<BatchRow[]>([]), [batchCount,setBatchCount]=useState(10), [batchWorking,setBatchWorking]=useState(false)
  const [comparison,setComparison]=useState<{a:Replay;b:Replay}>(), [busy,setBusy]=useState(false)
  const [virtual,setVirtual]=useState({Axis1:0,Axis3:0}), [held,setHeld]=useState<string[]>([])
  // Robot profiles: the Override robot's, and other robots' by device list (robotKey), each with its motor wiring.
  const [overrideProfile,setOverrideProfile]=useState<Profile>(defaultProfile)
  const [robots,setRobots]=useState<Record<string,{profile:Profile;wiring?:Wiring}>>({})
  const [wiring,setWiring]=useState<Wiring>({})
  const robotsRef=useRef(robots), overrideRef=useRef(overrideProfile)
  robotsRef.current=robots;overrideRef.current=overrideProfile
  const [fitTarget,setFitTarget]=useState<'lift'|'intake'>('lift'), [measurements,setMeasurements]=useState('0.35,0.31\n0.67,0.53\n1.45,1.15')
  const [fit,setFit]=useState<ReturnType<typeof fitTiming>>(), [armStepper,setArmStepper]=useState(0)
  // New analysis tools
  const [timing,setTiming]=useState<{timing:Timing;replay:Replay}>()
  const [benchPick,setBenchPick]=useState<string[]>(benchTests.map(t=>t.id)), [bench,setBench]=useState<{results:BenchResult[];replay:Replay}>()
  const [sweepVars,setSweepVars]=useState<SweepVar[]>(defaultSweep), [sweepSeeds,setSweepSeeds]=useState(2), [sweepRows,setSweepRows]=useState<SweepRow[]>([])
  const [realRuns,setRealRuns]=useState<RealRun[]>([]), [realIndex,setRealIndex]=useState(0), [showReal,setShowReal]=useState(true)
  const [realSim,setRealSim]=useState<Replay>(), [calibKeys,setCalibKeys]=useState<CalibrationKey[]>(['driveTauS','traction','scrubRatio','liftRps','intakeRps'])
  const [calibration,setCalibration]=useState<CalibrationResult>(), [job,setJob]=useState<Job>()
  // Real-run replays: runs saved by the Auto Viewer, playback, the simulated ghost and field objects.
  const [viewerList,setViewerList]=useState<ViewerEntry[]>([]), [playing,setPlaying]=useState(false)
  const [showGhost,setShowGhost]=useState(true), [realObjects,setRealObjects]=useState(true), [pendingWatch,setPendingWatch]=useState(false)
  // Real runs kept in VOSS: every run opened from the Auto Viewer is saved here to watch again later.
  const [savedReal,setSavedReal]=useState<SavedReal[]>([])
  const savedRef=useRef<SavedReal[]>([])
  const storeSavedReal=(next:SavedReal[])=>{savedRef.current=next;setSavedReal(next);storePut('realRuns',next).catch(()=>setError('Could not save the run in this browser'))}
  // Read the saved list once; every change waits for it, so a run handed over while the page loads is added to it, not written over it.
  const savedLoad=useRef<Promise<void>>(undefined)
  const savedReady=()=>savedLoad.current??=storeGet<unknown>('realRuns').then(value=>{const list=readSavedReal(value);savedRef.current=list;setSavedReal(list)}).catch(()=>undefined)
  const rememberReal=(run:RealRun)=>{if(!run.simulated)void savedReady().then(()=>storeSavedReal(rememberRun(savedRef.current,run)))}
  const forgetReal=(key:string)=>void savedReady().then(()=>storeSavedReal(savedRef.current.filter(x=>x.key!==key)))
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(()=>{void savedReady()},[])

  const programFile=useRef<HTMLInputElement>(null), compareFile=useRef<HTMLInputElement>(null), replayFile=useRef<HTMLInputElement>(null), calibrationFile=useRef<HTMLInputElement>(null), cadFile=useRef<HTMLInputElement>(null), profileFile=useRef<HTMLInputElement>(null), realFile=useRef<HTMLInputElement>(null)
  const sim=useRef<Simulation | undefined>(undefined), generation=useRef(0), worker=useRef<Worker | undefined>(undefined), pressed=useRef(new Set<string>())
  const jobWorkers=useRef<Worker[]>([])
  const batchRun=useRef<{program:Program;options:Options} | undefined>(undefined)
  const live=useRef({phase,speed,virtual,held,pickingStart})
  const ready=Boolean(source&&(options.source==='reference'||!blocking(source.program.issues).length))
  /** The robot the loaded program runs on (see core/rig.ts). */
  const rig=useMemo(()=>source?rigFor(source.program,wiring):undefined,[source,wiring])
  const generic=rig?.kind==='generic'
  const isReplay=phase==='replay', running=phase==='running'
  const canConfigure=!busy&&phase!=='running'&&phase!=='paused'
  const data=shown
  // While a run is live, show the options it really uses (test bench, overrides from the button that started it).
  const runningOptions=sim.current&&phase!=='idle'&&!isReplay ? sim.current.options : undefined
  const activeOptions=isReplay&&result ? result.options : runningOptions ?? options
  const graphFrames=phase==='replay'&&result?result.frames:frames
  const collisions=result?.collisions??sim.current?.hardware.collisions??[]
  const ruleNotes=result?.rules??sim.current?.hardware.ruleNotes??[]
  const logs=result?.logs ?? sim.current?.runtime.logs ?? []
  const taskRows=result?.tasks??sim.current?.runtime.tasks??[]
  const latestLog=logs.at(-1)
  const elapsed=data?.time??0
  const stepMap = useMemo(()=>source ? routeSteps(source.program) : new Map<string,{step:number;end:boolean;label:string}>(),[source])
  const benchRun = activeOptions.source==='reference'&&activeOptions.referenceCase!=='full'
  const testBench = Boolean(activeOptions.bench?.length)
  const route = testBench ? undefined : activeOptions.source==='reference'
    ? (benchRun?undefined:legacyRoute)
    : routeForSource(isReplay?result?.hash:source?.program.hash)
  const stackCheckStart=source?.program.hash===v32.sources.legacyBlocks?firstStackCheckStart:competitionStackCheckStart
  const benchIds=activeOptions.bench?.join(',')
  const realSteps=isRealReplay(result)?result.real.steps:undefined
  const steps = useMemo(()=>realSteps ? realSteps.map(x=>x.type==='AND'?'AND group '+x.target:x.type+' '+x.target)
    : benchIds ? benchTests.filter(t=>benchIds.split(',').includes(t.id)).flatMap(t=>t.calls.map(c=>t.id+' '+c.proc+(c.args.length?'('+c.args.join(', ')+')':'')))
    : benchRun ? ['Reference · '+activeOptions.referenceCase]
    : route===legacyRoute ? routeShort
    : route ? route.steps.map(step=>String(step[0]))
    : [...new Map([...stepMap.values()].map(a=>[a.step,a.label])).values()],[route,stepMap,benchRun,activeOptions.referenceCase,benchIds,realSteps])
  const stepAnalysis=useMemo(()=>result?analyzeSteps(result):[],[result])
  const cmpStats=useMemo(()=>batchStats(batchRows),[batchRows])
  const ideal=useMemo(()=>route?idealRoute(route):undefined,[route])
  const real=realRuns[realIndex]
  const realReplay=isRealReplay(result)&&isReplay?result:undefined
  const ghostFrames=realReplay&&showGhost?realReplay.real.sim?.frames:undefined
  const ghostAt=useMemo(()=>ghostFrames?frameLookup(ghostFrames):undefined,[ghostFrames])
  // The ghost is aligned by step: each paired step starts and ends with the real one.
  const ghost=ghostAt&&shown?ghostAt(alignedTime(realReplay?.real.align,shown.time)):undefined
  const refreshViewerRuns=useCallback(()=>setViewerList(viewerRuns()),[])
  const realOverlay=useMemo(()=>real&&showReal?realPath(real,activeOptions.start,localToField):undefined,[real,showReal,activeOptions.start])
  const realComparison=useMemo(()=>{
    const simRun=realSim ?? (result?.console?.length && !result.options.bench?.length ? result : undefined)
    return real&&simRun ? {sim:simRun,...compareRuns(real,simAsReal(simRun))} : undefined
  },[real,realSim,result])

  useEffect(()=>{live.current={phase,speed,virtual,held,pickingStart}},[phase,speed,virtual,held,pickingStart])
  useEffect(()=>{
    let active=true
    const setup=storeGet<Setup>('setup').then(settings=>{
      if(!active||!settings)return
      const saved=validateProfile(settings.profile)
      // 145 mm per turn was the default before the lift was calibrated from the ElevatorTo levels.
      const profile=saved.liftTravelMmPerTurn===145?{...saved,liftTravelMmPerTurn:defaults.profile.liftTravelMmPerTurn}:saved
      const legacyDefault=settings.version===undefined&&settings.layout==='relative'&&
        settings.start.x===origin.x&&settings.start.y===origin.y&&settings.start.heading===origin.heading
      const {start,layout}=legacyDefault?workspaceDefaults:settings
      const loads=Array.isArray(settings.loads)?settings.loads.filter(validLoad):undefined
      setOverrideProfile(profile);overrideRef.current=profile
      if(settings.robots&&typeof settings.robots==='object'){
        const list:Record<string,{profile:Profile;wiring?:Wiring}>={}
        for(const [key,value] of Object.entries(settings.robots).slice(0,40)){try{list[key]=readRobotFile(value)}catch{/* skip a damaged entry */}}
        setRobots(list);robotsRef.current=list
      }
      setOptions(o=>({...o,profile,start,layout,...(loads?.length?{loads}:{})}))
      // settings.quality from older versions is ignored: the view always renders at the highest quality.
      if(typeof settings.speed==='number'&&[.25,.5,1,2,4].includes(settings.speed))setSpeed(settings.speed)
      if(settings.sceneSize&&settings.sceneSize>=310&&settings.sceneSize<=820)setSceneSize(settings.sceneSize)
      if(typeof settings.hideInspector==='boolean')setHideInspector(settings.hideInspector)
      if(typeof settings.mapRotation==='number'&&Number.isFinite(settings.mapRotation))setMapRotation(wrapDegrees(settings.mapRotation))
    }).catch(()=>undefined)
    const loadReference=async ()=>{
      const embedded=document.getElementById('voss-reference')?.textContent
      const bytes=embedded
        ? Uint8Array.from(atob(embedded),character=>character.charCodeAt(0))
        : await fetch(import.meta.env.BASE_URL+'reference/v36.v5blocks').then(async response=>{
            if(!response.ok)throw new Error('Could not load the built-in V36 project')
            return new Uint8Array(await response.arrayBuffer())
          })
      return {program:await parseBlocks(bytes,'Override V36'),bytes}
    }
    // The last project loaded in this browser (if any) opens instead of the built-in V36.
    const loadLast=async():Promise<Source|undefined>=>{
      const last=await storeGet<LastProgram|null>('lastProgram').catch(()=>undefined)
      if(!last||!(last.bytes instanceof Uint8Array)||typeof last.name!=='string'||last.bytes.length>5*1024*1024)return
      try{
        const bytes=new Uint8Array(last.bytes)
        return {program:{...await parseProgram(bytes,last.name),name:projectName(last.name)},bytes}
      }catch{return}
    }
    Promise.all([loadReference(),setup]).then(async([reference])=>{
      if(!active)return
      if(reference.program.hash!==v32.sources.v36) throw new Error('Built-in V36 project failed its SHA-256 check')
      setBaseline(reference)
      const last=await loadLast()
      if(!active)return
      setSource(last??reference)
      if(last)setToast('Opened your last project: '+last.program.name)
    }).catch(e=>{if(active)setError(setText(e))})
    setup.then(loadReplays).then(book=>{if(active)setLibrary(book)}).catch(()=>undefined)
    return ()=>{active=false;generation.current++;sim.current?.dispose();worker.current?.terminate();jobWorkers.current.forEach(w=>w.terminate())}
  },[])
  useEffect(()=>{if(!toast)return;const id=setTimeout(()=>setToast(''),3500);return ()=>clearTimeout(id)},[toast])
  // A newly loaded program brings its robot: the Override profile, or the profile and wiring saved for this robot,
  // or a first profile worked out from the program's Drivetrain.
  const programKey=source?source.program.hash:''
  const lastKind=useRef<'override'|'generic'>('override')
  useEffect(()=>{
    if(!source)return
    const program=source.program, kind=rigFor(program).kind, was=lastKind.current
    lastKind.current=kind
    if(kind==='override'){
      // Another Override program keeps the profile as it is (edits included); coming back from another robot restores it.
      setWiring({});if(was!=='override')setOptions(o=>({...o,profile:overrideRef.current}))
      return
    }
    const saved=robotsRef.current[robotKey(program)]
    setWiring(saved?.wiring??{})
    setOptions(o=>({...o,profile:saved?.profile??genericProfile(program)}))
    const note=saved?'its saved robot profile':rigFor(program).drivetrain?'robot profile filled in from its Drivetrain':'check the drive motors in Robot setup'
    setToast(t=>(t?t+' · ':'')+note)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  },[programKey])
  // Runs use the wiring chosen in Robot setup.
  useEffect(()=>{setOptions(o=>JSON.stringify(o.rig)===JSON.stringify(rig)?o:{...o,rig})},[rig])
  const capture = useCallback((s:Simulation) => {
    const current=s.frame
    setShown(current);setActiveStep(current.step);setFrames([...s.frames])
    if(s.finished){setResult(s.result());setPhase('done')}
  },[])
  const reset=useCallback(()=>{
    generation.current++;sim.current?.dispose();sim.current=undefined
    setPhase('idle');setShown(undefined);setFrames([]);setResult(undefined);setActiveStep(0);setArmStepper(0);setError('');setPlaying(false)
    pressed.current.clear();setHeld([]);setVirtual({Axis1:0,Axis3:0});setSelectedCollision(undefined);setPickingStart(undefined)
  },[])
  const startRun=useCallback(async (override?: Partial<Options>, persist=true)=>{
    if(!source||((override?.source??options.source)!=='reference'&&blocking(source.program.issues).length))return
    reset()
    const token=generation.current
    setBusy(true)
    try {
      const s=await Simulation.create(source.program,{...options,bench:undefined,limitS:undefined,profile:validateProfile(options.profile),...override})
      if(token!==generation.current){s.dispose();return}
      for(const id of breakpoints)s.runtime.breakpoints.add(id)
      sim.current=s;setPhase('running');capture(s)
      if(override&&persist)setOptions(o=>({...o,...override,bench:undefined,limitS:undefined}))
      if(override?.mode!=='driver')setPanel(undefined)
    }catch(e){setError(setText(e))}
    finally{setBusy(false)}
  },[source,options,breakpoints,reset,capture])
  const seekTo=useCallback((time:number)=>{
    if(!result?.frames.length)return
    setSelectedCollision(undefined)
    const idx=result.frames.findIndex(f=>f.time>=time-1e-8)
    const i=idx<0?result.frames.length-1:idx
    setShown(result.frames[i]);setFrames(result.frames.slice(0,i+1));setActiveStep(result.frames[i].step);setPhase('replay')
  },[result])
  /** Seek from the interface (slider, steps, chart, logs); playback continues from there. */
  const userSeek=useRef({serial:0,time:0})
  const seek=useCallback((time:number)=>{userSeek.current={serial:userSeek.current.serial+1,time};seekTo(time)},[seekTo])
  const pause=()=>setPhase(p=>p==='running'?'paused':p==='paused'?'running':p)
  const stop=()=>{if(sim.current&&!sim.current.finished){sim.current.stop();capture(sim.current)}}
  const single=()=>{
    if(!sim.current||sim.current.finished)return
    setPhase('paused');sim.current.step(1);capture(sim.current)
  }
  useEffect(()=>{
    let handle=0,last=performance.now(),carry=0,lastView=0
    const loop=(now:number)=>{
      handle=requestAnimationFrame(loop)
      const state=live.current,s=sim.current
      const delta=Math.min(.12,(now-last)/1000);last=now
      if(state.phase!=='running'||!s){carry=0;return}
      if(s.options.mode==='driver'){
        const pad=navigator.getGamepads?.()?.find(p=>p?.connected)
        const keys=pressed.current
        const axis3=(keys.has('w')||keys.has('arrowup')?100:0)-(keys.has('s')||keys.has('arrowdown')?100:0)
        const axis1=(keys.has('d')||keys.has('arrowright')?100:0)-(keys.has('a')||keys.has('arrowleft')?100:0)
        // Keys and sliders give forward and turn. A tank drive gets them as left and right sticks; a gamepad gives all four axes.
        const forward=axis3||state.virtual.Axis3, turn=axis1||state.virtual.Axis1
        const tank=s.rig.controller?.drive==='tank'
        const stick=(i:number,sign=1)=>(pad?.axes[i]??0)*100*sign
        s.hardware.axes={
          Axis1:turn||stick(2),Axis2:(tank?forward-turn:forward)||stick(3,-1),
          Axis3:(tank?forward+turn:forward)||stick(1,-1),Axis4:turn||stick(0),
        }
        // Older Override programs read Axis1 for turning from the left stick.
        if(!s.rig.controller||s.rig.kind==='override')s.hardware.axes={Axis1:turn||stick(0),Axis3:forward||stick(1,-1)}
        s.hardware.buttons=new Set([...state.held,...[...keys].map(k=>keyButtons[k]).filter(Boolean),...Object.entries(gamepadMap).filter(([b])=>pad?.buttons[Number(b)]?.pressed).map(([,key])=>key)])
      }
      carry+=delta*state.speed
      const n=Math.floor(carry/DT)
      if(n>0){s.step(n);carry-=n*DT}
      if(s.runtime.pauseRequested){setPhase('paused');setBottom('tasks')}
      if(s.finished||s.runtime.pauseRequested||now-lastView>=48){capture(s);lastView=now}
    }
    handle=requestAnimationFrame(loop)
    return ()=>cancelAnimationFrame(handle)
  },[capture,armStepper])
  useEffect(()=>{
    const handler=(event:KeyboardEvent)=>{
      const key=event.key.toLowerCase()
      if(event.type==='keyup'){pressed.current.delete(key);return}
      if(event.key==='Escape'){
        if(live.current.pickingStart){setPickingStart(undefined);setPanel('field')}
        else {setPanel(undefined);setFocus(false)}
        return
      }
      if(event.target instanceof HTMLElement&&event.target.closest('input,textarea,select,[contenteditable]'))return
      if(event.code==='Space'&&!event.repeat&&!(event.target instanceof HTMLButtonElement)){
        event.preventDefault();setPhase(p=>p==='running'?'paused':p==='paused'?'running':p);return
      }
      if(live.current.phase==='running'&&sim.current?.options.mode==='driver'&&(['w','a','s','d','arrowup','arrowdown','arrowleft','arrowright'].includes(key)||keyButtons[key])){
        event.preventDefault();pressed.current.add(key)
      }
    }
    const clear=()=>{pressed.current.clear();setHeld([]);setVirtual({Axis1:0,Axis3:0})}
    window.addEventListener('keydown',handler);window.addEventListener('keyup',handler);window.addEventListener('blur',clear)
    return ()=>{window.removeEventListener('keydown',handler);window.removeEventListener('keyup',handler);window.removeEventListener('blur',clear)}
  },[])
  const setOpt=<K extends keyof Options>(key:K,value:Options[K])=>{
    reset();setOptions(o=>({...o,[key]:value}))
  }
  const loadProgram=async (file:File,compare=false)=>{
    try {
      if(file.size>5*1024*1024)throw new Error('Project is larger than 5 MiB')
      const bytes=new Uint8Array(await file.arrayBuffer())
      // Parse by the real file name (.py picks the Python parser), then show a tidier name.
      const program={...await parseProgram(bytes,file.name),name:projectName(file.name)}
      // A newly loaded program runs as itself, not through the V32 reference controller.
      if(compare)setOther({program,bytes});else {
        reset();setSource({program,bytes});setOptions(o=>o.source==='reference'?{...o,source:'source'}:o);setPanel('import');setTiming(undefined);setBench(undefined);setRealSim(undefined)
        // Stored before the toast says so: a reload right after still finds it.
        await rememberProgram(file.name,bytes)
      }
      // Keep the robot note the program change may have just shown.
      setToast(t=>program.name+' loaded (read-only)'+(t&&/robot profile|drive motors/.test(t)?' · '+t:''))
    }catch(e){setError(setText(e))}
  }
  /** The last project loaded opens again next time, so it does not have to be loaded again. */
  const rememberProgram=(name:string,bytes:Uint8Array<ArrayBuffer>|undefined)=>
    storePut<LastProgram|null>('lastProgram',bytes?{name,bytes,saved:new Date().toISOString()}:null).catch(()=>undefined)
  const loadBuiltIn=()=>{if(!baseline)return;reset();setSource(baseline);void rememberProgram('',undefined);setToast('Built-in V36 loaded')}
  const importProgram=async (event:ChangeEvent<HTMLInputElement>,compare=false)=>{
    const file=event.target.files?.[0];event.target.value='';if(!file)return
    await loadProgram(file,compare)
  }
  const loadReal=async (file:File)=>{
    if(file.size>20*1024*1024)throw new Error('Log file is larger than 20 MiB')
    const runs=parseRealFile(await file.text(),projectName(file.name.replace(/\.(json|txt|log)$/i,'')))
    if(!runs.length)throw new Error('No #S step records found. Use a run recorded with the telemetry upgrade (the Auto Viewer export or the VEXcode console).')
    setRealRuns(runs);setRealIndex(runs.length-1);setShowReal(true);setCalibration(undefined);setRealSim(undefined)
    setToast(runs.length+' real run'+(runs.length>1?'s':'')+' loaded')
  }
  const dropLoader=useRef({loadProgram,loadReal})
  dropLoader.current={loadProgram,loadReal}
  useEffect(()=>{
    // Drag a .v5blocks exported from VEXcode (or a robot log) anywhere onto the page.
    const over=(e:DragEvent)=>{if(e.dataTransfer?.types.includes('Files'))e.preventDefault()}
    const drop=(e:DragEvent)=>{
      const file=e.dataTransfer?.files?.[0];if(!file)return
      e.preventDefault()
      if(/\.(v5blocks|py)$/i.test(file.name))void dropLoader.current.loadProgram(file)
      else if(/\.(json|txt|log)$/i.test(file.name))dropLoader.current.loadReal(file).then(()=>setPanel('real')).catch(err=>setError(setText(err)))
      else setError('Drop a .v5blocks / .py project, or a robot log (.json / .txt)')
    }
    window.addEventListener('dragover',over);window.addEventListener('drop',drop)
    return ()=>{window.removeEventListener('dragover',over);window.removeEventListener('drop',drop)}
  },[])
  const readFile=async (e:ChangeEvent<HTMLInputElement>,fn:(f:File)=>Promise<void>)=>{
    const f=e.target.files?.[0];e.target.value='';if(!f)return
    try{await fn(f)}catch(e){setError(setText(e))}
  }
  const saveSettings=async (profile=options.profile)=>{
    try {
      const validated=validateProfile(profile)
      setToast('Saving settings')
      // The profile shown is the loaded program's robot: the Override robot's, or this robot's own entry.
      let overrideSaved=overrideProfile, robotList=robots
      if(generic&&source){robotList={...robots,[robotKey(source.program)]:{profile:validated,wiring}};setRobots(robotList)}
      else {overrideSaved=validated;setOverrideProfile(validated)}
      await storePut<Setup>('setup',{version:SIM_VERSION,profile:overrideSaved,robots:robotList,start:options.start,layout:options.layout,speed,sceneSize,hideInspector,mapRotation,loads:options.loads})
      setToast('Settings saved in this browser')
    }catch(e){setToast('');setError(setText(e))}
  }
  const saveReplay=async (replay=result)=>{
    if(!replay)return
    try {
      const entry={id:crypto.randomUUID(),title:replay.program+' · '+f2(replay.duration)+' s',replay}
      const next=[entry,...library].slice(0,20)
      await storePut('replays',next);setLibrary(next);setToast('Replay saved')
    }catch(e){setError(setText(e))}
  }
  const openReplay=(replay:Replay)=>{
    reset();setResult(replay);setShown(replay.frames[0]??replay.final);setFrames(replay.frames.slice(0,1));setPhase('replay');setPanel(undefined)
  }
  /* ----- Replay playback (play / pause at the chosen speed) ----- */
  const playTime=useRef(0)
  const playback=useRef({playing,result,time:0,seek:(_:number)=>{},isReplay})
  playback.current={playing,result,time:shown?.time??0,seek:seekTo,isReplay}
  useEffect(()=>{
    if(!playing)return
    let handle=0,last=performance.now(),time=playback.current.time,lastView=0,serial=userSeek.current.serial
    playTime.current=time
    const endTime=playback.current.result?.duration??0
    if(time>=endTime-1e-6)time=0
    const loop=(now:number)=>{
      const state=playback.current
      if(!state.playing||!state.result||!state.isReplay){setPlaying(false);return}
      // The slider or a step button moved the time: continue from there.
      if(serial!==userSeek.current.serial){serial=userSeek.current.serial;time=userSeek.current.time}
      // Real time even when frames are slow; a long gap (tab in the background) does not jump ahead.
      time=Math.min(state.result.duration,time+Math.min(.5,(now-last)/1000)*live.current.speed);last=now
      playTime.current=time
      // The 3D view follows playTime every frame (poll); the rest of the interface updates ~30 times a second.
      if(now-lastView>=33||time>=state.result.duration){state.seek(time);lastView=now}
      if(time>=state.result.duration){setPlaying(false);return}
      handle=requestAnimationFrame(loop)
    }
    handle=requestAnimationFrame(loop)
    return ()=>cancelAnimationFrame(handle)
  },[playing])
  const togglePlay=()=>{if(result?.frames.length){if(!isReplay)seek(shown?.time??0);setPlaying(p=>!p)}}
  /** Read by the 3D view every animation frame while a run or replay plays, so the robot moves at the display's rate. */
  const pollState=useRef({playing,result,showGhost})
  pollState.current={playing,result,showGhost}
  const poll=useCallback(()=>{
    const running=sim.current
    if(live.current.phase==='running'&&running)return {frame:running.frame}
    const state=pollState.current
    if(!state.playing||!state.result)return undefined
    const t=playTime.current, replay=state.result
    const real=isRealReplay(replay)?replay.real:undefined
    return {frame:frameAt(replay.frames,t),ghost:real?.sim&&state.showGhost?frameAt(real.sim.frames,alignedTime(real.align,t)):undefined}
  },[])
  /* ----- Auto Viewer link (core/link.ts): its saved runs (same site storage), runs it hands over, runs sent to it ----- */
  const link=useRef<Link|undefined>(undefined)
  const [linkNote,setLinkNote]=useState<{text:string;ok:boolean;retry?:()=>void}>()
  useEffect(()=>{if(!linkNote?.ok)return;const id=setTimeout(()=>setLinkNote(undefined),4000);return ()=>clearTimeout(id)},[linkNote])
  const receiveRef=useRef<(d:unknown)=>Received>(()=>({ok:false,reason:'not ready'}))
  /** A run handed over by the Auto Viewer. A run in progress here is left alone: the run waits in Real robot. */
  receiveRef.current=(d:unknown)=>{
    const data=d as {kind?:string;type?:string;id?:unknown;name?:unknown;lines?:unknown;sim?:unknown}|null
    if(!data||(data.kind??data.type)!=='vav-run'||!Array.isArray(data.lines))return {ok:false,reason:'not a run'}
    const run=parseRealLines(data.lines.map(l=>String((l as {s?:unknown})?.s??l??'')),String(data.name||'Auto Viewer run').slice(0,80))
    if(!run.steps.length)return {ok:false,reason:'the run has no #S step records'}
    if(data.id)run.viewerId=String(data.id).slice(0,80)
    if(data.sim)run.simulated=true
    rememberReal(run)
    setRealRuns([run]);setRealIndex(0);setShowReal(true);setRealSim(undefined);setCalibration(undefined)
    const busyHere=live.current.phase==='running'||live.current.phase==='paused'
    if(busyHere)setToast('Run “'+run.name+'” received: open Real robot to watch it after this run')
    else{setPanel('real');setPendingWatch(true);setToast('Run “'+run.name+'” received from the Auto Viewer')}
    try{window.focus()}catch{/* the browser decides */}
    return {ok:true}
  }
  useEffect(()=>{
    refreshViewerRuns()
    const onStorage=(e:StorageEvent)=>{if(e.key===viewerRunsKey)refreshViewerRuns()}
    window.addEventListener('storage',onStorage)
    const l=link.current=createLink({app:'voss',appVersion:SIM_VERSION,peerUrl:VIEWER_URL,onReceive:d=>receiveRef.current(d)})
    const params=new URLSearchParams(location.search)
    // Older Auto Viewer pages (cached) still hand over with ?from=viewer and vav.toSim.
    let onMessage:((e:MessageEvent)=>void)|undefined
    if(params.get('from')==='viewer'){
      history.replaceState(null,'',location.pathname)
      let handled=false
      try{
        const raw=localStorage.getItem('vav.toSim')
        if(raw){localStorage.removeItem('vav.toSim');handled=receiveRef.current({...JSON.parse(raw),kind:'vav-run'}).ok}
      }catch{/* fall back to postMessage */}
      if(!handled&&window.opener){
        onMessage=e=>{if(e.source===window.opener&&e.data?.type==='vav-run'){receiveRef.current({...e.data,kind:'vav-run'});window.removeEventListener('message',onMessage!)}}
        window.addEventListener('message',onMessage)
        window.opener.postMessage({type:'voss-sim-ready'},'*')
      }
    }
    l.cleanup()
    if(params.get('link')){
      history.replaceState(null,'',location.pathname)
      void l.takeFromUrl(params.toString()).then(r=>{if(r&&!r.ok)setError(r.reason==='missing'?'The run from the Auto Viewer was not found. Send it again from the Auto Viewer.':'Could not take the run from the Auto Viewer: '+(r.detail??r.reason))})
    }
    return ()=>{window.removeEventListener('storage',onStorage);if(onMessage)window.removeEventListener('message',onMessage);l.close();link.current=undefined}
  },[refreshViewerRuns])
  /** Send the shown run to the Auto Viewer (its open tab, or a new one). Called straight from the click. */
  const sendToViewer=(replay=result,forceNew=false)=>{
    if(!replay||!link.current)return
    const payload=viewerPayload(replay)
    setLinkNote({text:'Sending to the Auto Viewer…',ok:true})
    void link.current.send(payload,forceNew).then(r=>setLinkNote(r.ok?{text:linkMessage(r,'Auto Viewer'),ok:true}:
      {text:linkMessage(r,'Auto Viewer'),ok:false,retry:()=>sendToViewer(replay,r.reason==='no-answer'||r.reason==='timeout'||r.reason==='version')}))
  }
  const runBatch=async ()=>{
    if(!source||blocking(source.program.issues).length)return
    const configuration:Options={...options,mode:'diagnostic'}
    batchRun.current={program:source.program,options:configuration}
    worker.current?.terminate()
    setBatchRows([]);setBatchWorking(true)
    let next: Worker
    try { next=await startWorker('batch') }catch(e){setError(setText(e));setBatchWorking(false);return}
    worker.current=next
    next.onmessage=({data})=>{
      if(data.error){setError(data.error);setBatchWorking(false);next.terminate()}
      if(data.row)setBatchRows(r=>[...r,data.row])
      if(data.done){setBatchRows(data.rows);setBatchWorking(false);next.terminate();setToast('Batch finished')}
    }
    next.onerror=e=>{setError(e.message);setBatchWorking(false);next.terminate()}
    next.postMessage({bytes:source.bytes,name:workerName(source.program),options:configuration,count:batchCount})
  }
  const runPair=async ()=>{
    if(!source||!other||blocking(other.program.issues).length||blocking(source.program.issues).length)return
    setBusy(true)
    try{
      const comparisonOptions={...options,mode:'diagnostic',source:options.source==='reference'?'source':options.source} as const
      const pair=await Promise.all([headless(source.program,comparisonOptions),headless(other.program,comparisonOptions)])
      setComparison({a:pair[0],b:pair[1]});setOverlay(pair[1].frames)
    }catch(e){setError(setText(e))}finally{setBusy(false)}
  }
  const openWorst=async()=>{
    const run=batchRun.current
    if(!run||!cmpStats)return
    setBusy(true)
    try{
      const worst=await headless(run.program,{...perturb(run.options,cmpStats.worst.seed),record:true})
      openReplay(worst)
    }catch(e){setError(setText(e))}finally{setBusy(false)}
  }

  /* ----- Time analysis: one full (diagnostic) run, then where the time goes ----- */
  const analyzeTiming=async()=>{
    if(!source||blocking(source.program.issues).length)return
    setBusy(true)
    try{
      await new Promise(r=>setTimeout(r,20))
      const replay=await headless(source.program,{...options,mode:'diagnostic',source:'source',bench:undefined,limitS:undefined,profile:validateProfile(options.profile)})
      setTiming({timing:timingAnalysis(replay,source.program,15),replay})
    }catch(e){setError(setText(e))}finally{setBusy(false)}
  }
  /* ----- Test bench: runs live so you can watch it ----- */
  const runBench=()=>{
    if(!benchPick.length)return
    setBench(undefined)
    void startRun({mode:'diagnostic',source:'source',layout:'relative',bench:benchPick,limitS:300},false)
  }
  useEffect(()=>{
    if(phase==='done'&&result?.options.bench?.length&&result!==bench?.replay)setBench({results:benchResults(result),replay:result})
  },[phase,result,bench])

  /* ----- Background jobs (PID sweep, calibration) in workers ----- */
  const stopJobs=()=>{jobWorkers.current.forEach(w=>w.terminate());jobWorkers.current=[];setJob(undefined)}
  const runSweep=async()=>{
    if(!source||blocking(source.program.issues).length)return
    const list=combos(sweepVars.filter(v=>v.name&&v.values.length))
    if(!list.length||list.length*sweepSeeds>600){setError('Choose between 1 and 600 runs in total');return}
    stopJobs();setSweepRows([])
    const count=Math.max(1,Math.min(list.length,(navigator.hardwareConcurrency||4)-1,6))
    const opts={...options,profile:validateProfile(options.profile)}
    setJob({kind:'sweep',done:0,total:list.length,startedAt:performance.now()})
    let finished=0
    for(let i=0;i<count;i++){
      const part=list.filter((_,k)=>k%count===i)
      let w:Worker
      try{w=await startWorker('jobs')}catch(e){setError(setText(e));stopJobs();return}
      jobWorkers.current.push(w)
      w.onmessage=({data})=>{
        if(data.error){setError(data.error);stopJobs();return}
        if(data.row){setSweepRows(r=>[...r,data.row]);setJob(j=>j&&{...j,done:j.done+1})}
        if(data.done){w.terminate();if(++finished===count){jobWorkers.current=[];setJob(undefined);setToast('PID sweep finished')}}
      }
      w.onerror=e=>{setError(e.message);stopJobs()}
      w.postMessage({kind:'sweep',bytes:source.bytes,name:workerName(source.program),options:opts,combos:part,seeds:sweepSeeds})
    }
  }
  const runRealSim=async()=>{
    if(!source||blocking(source.program.issues).length||!real)return
    setBusy(true)
    try{
      await new Promise(r=>setTimeout(r,20))
      setRealSim(await simulateReal(real))
    }catch(e){setError(setText(e))}finally{setBusy(false)}
  }
  /** The program run in the simulator for as long as the real run lasted (diagnostic mode, from the simulator's start). */
  const simulateReal=async(run:RealRun)=>{
    const end=Math.max(15,...run.steps.map(x=>x.end),run.odo.at(-1)?.t??0)
    return headless(source!.program,{...options,mode:'diagnostic',source:'source',bench:undefined,limitS:Math.min(90,end+3),profile:profileForReal(validateProfile(options.profile),run)})
  }
  /** Play a real run back on the field, with the simulated run of the same program as a ghost. */
  const watchReal=async(run=real,fresh=false)=>{
    if(!run||!source)return
    setBusy(true)
    try{
      await new Promise(r=>setTimeout(r,20))
      let simRun=fresh||realSim&&run!==real?undefined:realSim
      if(showGhost&&!blocking(source.program.issues).length&&!simRun){simRun=await simulateReal(run);setRealSim(simRun)}
      const replay=await buildRealReplay({real:run,options:{...options,profile:validateProfile(options.profile)},
        program:{name:source.program.name,hash:source.program.hash,motors:source.program.motors},objects:realObjects,sim:showGhost?simRun:undefined})
      openReplay(replay);setBottom('timeline');setPlaying(true)
    }catch(e){setError(setText(e))}finally{setBusy(false)}
  }
  const loadViewerRun=(entry:ViewerEntry)=>{
    rememberReal(entry.run)
    setRealRuns([entry.run]);setRealIndex(0);setShowReal(true);setCalibration(undefined);setRealSim(undefined)
    setToast(entry.run.simulated?'Loaded the simulated run “'+entry.run.name+'” (not kept with the real runs)':'Loaded “'+entry.run.name+'” from the Auto Viewer and saved it in VOSS')
  }
  /** Watch a run saved in VOSS. */
  const watchSaved=(entry:SavedReal)=>{
    setRealRuns([entry.run]);setRealIndex(0);setShowReal(true);setCalibration(undefined);setRealSim(undefined)
    void watchReal(entry.run,true)
  }
  useEffect(()=>{
    if(!pendingWatch||!source||!real)return
    setPendingWatch(false);void watchReal(real)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  },[pendingWatch,source,real])
  const runCalibration=async()=>{
    if(!source||blocking(source.program.issues).length||!real||real.simulated||!calibKeys.length)return
    stopJobs();setCalibration(undefined)
    let w:Worker
    try{w=await startWorker('jobs')}catch(e){setError(setText(e));return}
    jobWorkers.current=[w]
    setJob({kind:'calibrate',done:0,total:1+3*calibKeys.length*2,startedAt:performance.now()})
    w.onmessage=({data})=>{
      if(data.error){setError(data.error);stopJobs();return}
      if(data.progress)setJob(j=>j&&{...j,done:data.progress.done,total:data.progress.total})
      if(data.done){w.terminate();jobWorkers.current=[];setJob(undefined);setCalibration(data.result);setToast('Calibration finished')}
    }
    w.onerror=e=>{setError(e.message);stopJobs()}
    w.postMessage({kind:'calibrate',bytes:source.bytes,name:workerName(source.program),options:{...options,physics:'physics',profile:validateProfile(options.profile)},real,keys:calibKeys})
  }
  const applyCalibration=()=>{
    if(!calibration)return
    setOpt('profile',calibration.profile);void saveSettings(calibration.profile);setRealSim(undefined)
    setToast('Calibrated values saved to the robot profile')
  }

  const setAnchor=(p:Pose)=>{if(canConfigure)setOpt('start',p)}
  const beginStartPick=(target:StartPicker)=>{
    if(!canConfigure)return
    if(view!=='top')camera('fit')
    setView('top');setPanel(undefined);setShowLayers(false);setMeasure('');setPickingStart(target)
  }
  const cancelStartPick=()=>{setPickingStart(undefined);setPanel('field')}
  const pickStart=(target:Pose)=>{
    if(!canConfigure)return
    let p=target
    if(pickingStart==='heading'){
      const dx=target.x-options.start.x,dy=target.y-options.start.y
      if(Math.hypot(dx,dy)<30){setToast('Click a point outside the robot');return}
      p={...options.start,heading:wrapDegrees(Math.round(Math.atan2(dx,dy)/DEG))}
    }
    const heading=p.heading*DEG, sin=Math.abs(Math.sin(heading)), cos=Math.abs(Math.cos(heading))
    const {widthMm:w,lengthMm:l}=options.profile
    if(Math.abs(p.x)+(w*cos+l*sin)/2>halfField||Math.abs(p.y)+(w*sin+l*cos)/2>halfField){
      setToast('Leave room for the whole robot inside the walls')
      return
    }
    setAnchor(p);setSelectedTab('view');setPanel('field')
    setToast(pickingStart==='heading'?'Start heading set to '+p.heading+'°':'Start set to '+p.x+' / '+p.y+' mm')
  }
  const nextBreak=()=>{
    const node=breakText.trim()||shown?.block
    if(!node)return
    setBreakpoints(xs=>immutableSet(xs,node))
    if(sim.current) {
      if(sim.current.runtime.breakpoints.has(node))sim.current.runtime.breakpoints.delete(node)
      else sim.current.runtime.breakpoints.add(node)
    }
    setBreakText('')
  }
  const editProfile=(key:keyof Profile,value:string)=>{
    const next={...options.profile,[key]:key==='name'?value:Number(value)}
    setOptions(o=>({...o,profile:next}))
  }
  const fitMeasurements=()=>{
    setFit(undefined)
    try {
      const rows=measurements.trim().split(/\r?\n/).map(row=>row.trim()).filter(Boolean)
      if(/^turns,\s*seconds$/i.test(rows[0]??''))rows.shift()
      setFit(fitTiming(rows.map(row=>row.split(',').map(Number))))
      setError('')
    } catch(e) {setError(setText(e))}
  }
  const programHeading=source?.program.name??'Override V36'
  useEffect(()=>{document.title='VOSS · '+programHeading},[programHeading])
  const missionNames:Record<string,string>={competition:'15 s match',skills:'60 s skills',diagnostic:'Full run',driver:'Driver'}
  const mission=activeOptions.bench?.length?'Test bench':missionNames[options.mode]
  const statusClass=running?'good':phase==='paused'?'warn':error?'bad':''
  const limit=modeLimitS[activeOptions.mode]
  const remaining=(activeOptions.mode==='competition'||activeOptions.mode==='skills')&&!activeOptions.limitS?Math.max(0,limit-elapsed):elapsed
  const displayedHeading=pickingStart?options.start.heading:data?.pose.heading??options.start.heading
  const axesRotation=view==='top'?mapRotation:0
  const carriesStack=!pickingStart&&data?.pieces.some(piece=>piece.held&&piece.stackOn)
  const sceneOptions=pickingStart?options:activeOptions
  const sceneFrame=pickingStart?undefined:data
  const preloadAlliance=v32PreloadAlliance(sceneOptions,source?.program.hash)
  const openingPreload=useMemo(()=>preloadAlliance?createPreloadPin(sceneOptions.profile,sceneOptions.start,0,preloadAlliance):undefined,
    [preloadAlliance,sceneOptions.profile,sceneOptions.start])
  const carriesPreload=sceneFrame?sceneFrame.pieces.some(piece=>piece.id===preloadId&&piece.held):Boolean(openingPreload)
  // Match Loads: the loader chosen in the loader bar, the pin type, and actions done live or added to the plan.
  const [loaderPick,setLoaderPick]=useState(0), [loadPin,setLoadPin]=useState<PinColor|'any'>('red'), [showLoads,setShowLoads]=useState(false)
  /** Clicks add loads for the robot's next arrival at the loader instead of loading now (or at 0 s). */
  const [onArrival,setOnArrival]=useState(false)
  const liveSim=sim.current&&(phase==='running'||phase==='paused')&&!sim.current.finished?sim.current:undefined
  const loadActions=liveSim?.options.loads??(isReplay&&result?result.options.loads:options.loads)??[]
  const loadLayout=liveSim?.options.layout??activeOptions.layout
  // Stock after the loads done (during or after a run) or planned for set times (arrival loads depend on the run).
  const loadDone=liveSim?undefined:isReplay&&result?result.loaded:undefined
  const loadStock=useMemo(()=>stockAfter(loadLayout,liveSim?[...liveSim.loadedSoFar]:loadDone??loadActions.filter(a=>a.on!=='arrive')),[loadLayout,loadActions,liveSim,loadDone,sceneFrame])
  const loadsEnabled=sceneOptions.layout!=='relative'&&sceneOptions.physics==='physics'&&!pickingStart
  /** Whether loader i opens (raises) while the robot is in its Load Zone. */
  const opensOnArrival=(i:number)=>liveSim?liveSim.opensOnArrival(i):loadActions.some(a=>a.on==='arrive'&&a.action==='raise'&&a.loader===i)
  const setOpensOnArrival=(i:number,on:boolean)=>{
    if(liveSim){if(on)liveSim.queueOnArrival({loader:i,action:'raise'});capture(liveSim);return}
    const rest=(options.loads??[]).filter(a=>!(a.on==='arrive'&&a.action==='raise'&&a.loader===i))
    setLoads(on?[{time:0,loader:i,action:'raise',on:'arrive'},...rest]:rest)
  }
  /** Whether a loader is (or, before the run, will start) raised. */
  const loaderRaised=(i:number)=>liveSim||isReplay?(sceneFrame?.loaders?.[i]??0)>loaderSpec.travel/2:
    (options.loads??[]).filter(a=>a.loader===i&&a.on!=='arrive'&&(a.action==='raise'||a.action==='lower')).at(-1)?.action==='raise'
  const loadNow=(action:LoaderAction['action'],pin=loadPin)=>{
    const item={loader:loaderPick,action,...(action==='pin'||action==='stack'?{pin}:{})}
    const arrival=onArrival&&action!=='lower'
    if(arrival&&liveSim){liveSim.queueOnArrival(item);capture(liveSim);return}
    if(arrival){if(phase!=='idle')reset();setOptions(o=>({...o,loads:[...(o.loads??[]),{...item,time:0,on:'arrive'}]}));return}
    if(liveSim){
      if(!liveSim.load(item))setToast('Nothing left of that in the Alliance Station')
      capture(liveSim);return
    }
    // Before a run: the action goes into the plan at 0 s (in place before the start).
    const plan=[...(options.loads??[]),{...item,time:0}]
    const timed=(list:LoaderAction[])=>stockAfter(options.layout,list.filter(a=>a.on!=='arrive')).refused.length
    if(action!=='raise'&&action!=='lower'&&timed(plan)>timed(options.loads??[])){setToast('Nothing left of that in the Alliance Station');return}
    if(phase!=='idle')reset()
    setOptions(o=>({...o,loads:plan}))
  }
  const setLoads=(loads:LoaderAction[])=>{if(phase!=='idle')reset();setOptions(o=>({...o,loads:loads.length?loads:undefined}))}
  const keepRunLoads=()=>{if(result)setLoads(result.options.loads??[])}
  const glbLoad=async (f:File)=>{
    if(f.size>40*1024*1024)throw new Error('GLB file is too large')
    const bytes=await f.arrayBuffer();validateGlb(bytes);if(cad)URL.revokeObjectURL(cad.url)
    setCad({url:URL.createObjectURL(new Blob([bytes],{type:'model/gltf-binary'})),scale:1,yaw:0,height:0});setToast('GLB loaded into this view')
  }
  const replayLoad=async (f:File)=>{if(f.size>65e6)throw new Error('Replay file is too large');openReplay(readReplay(JSON.parse(await f.text())))}
  const profileLoad=async (f:File)=>{
    if(f.size>1e6)throw new Error('Profile file is too large')
    const robot=readRobotFile(JSON.parse(await f.text()))
    setOpt('profile',robot.profile);if(robot.wiring&&generic)setWiring(robot.wiring)
    setToast('Robot profile imported')
  }
  /** Role and flip for one motor in the wiring table (robots without a VEXcode Drivetrain). */
  const setMotorWiring=(name:string,entry:Wiring[string])=>{reset();setWiring(w=>({...w,[name]:entry}))}
  const fillProfileFromProgram=()=>{if(source){setOpt('profile',{...genericProfile(source.program)});setToast('Profile filled in from the program')}}
  const measurementLoad=async (f:File)=>{if(f.size>1e5)throw new Error('Data file is too large');setMeasurements(await f.text());setFit(undefined)}

  return {
    source,setSource,baseline,other,options,setOptions,phase,setPhase,panel,setPanel,bottom,setBottom,inspector,setInspector,
    cameraCommand,camera,view,setView,layers,setLayers,pickingStart,setPickingStart,mapRotation,setMapRotation,
    speed,setSpeed,shown,frames,result,selectedCollision,setSelectedCollision,activeStep,toast,setToast,error,setError,
    breakpoints,breakText,setBreakText,overlay,setOverlay,selectedTab,setSelectedTab,showLayers,setShowLayers,focus,setFocus,
    hideInspector,setHideInspector,sceneSize,setSceneSize,measure,setMeasure,cad,setCad,library,batchRows,batchCount,setBatchCount,batchWorking,setBatchWorking,
    comparison,busy,virtual,setVirtual,held,setHeld,fitTarget,setFitTarget,measurements,setMeasurements,fit,setFit,
    programFile,compareFile,replayFile,calibrationFile,cadFile,profileFile,realFile,sim,worker,
    ready,isReplay,running,canConfigure,data,activeOptions,graphFrames,collisions,ruleNotes,logs,taskRows,latestLog,elapsed,
    route,stackCheckStart,steps,stepAnalysis,cmpStats,ideal,testBench,
    reset,startRun,seek,pause,stop,single,setOpt,importProgram,loadProgram,loadBuiltIn,readFile,saveSettings,saveReplay,openReplay,
    runBatch,runPair,openWorst,setAnchor,beginStartPick,cancelStartPick,pickStart,nextBreak,editProfile,fitMeasurements,
    programHeading,mission,statusClass,remaining,displayedHeading,axesRotation,carriesStack,sceneOptions,sceneFrame,openingPreload,carriesPreload,
    glbLoad,replayLoad,profileLoad,measurementLoad,rig,generic,wiring,setMotorWiring,fillProfileFromProgram,
    timing,analyzeTiming,benchPick,setBenchPick,bench,runBench,
    sweepVars,setSweepVars,sweepSeeds,setSweepSeeds,sweepRows,runSweep,job,stopJobs,
    realRuns,real,realIndex,setRealIndex,showReal,setShowReal,realOverlay,realComparison,realSim,runRealSim,loadReal,
    poll,viewerList,refreshViewerRuns,loadViewerRun,watchReal,savedReal,watchSaved,forgetReal,realKey,realReplay,ghost,showGhost,setShowGhost,realObjects,setRealObjects,playing,togglePlay,
    calibKeys,setCalibKeys,calibration,runCalibration,applyCalibration,calibrationKeys,
    sendToViewer,linkNote,setLinkNote,loaderPick,setLoaderPick,loadPin,setLoadPin,onArrival,setOnArrival,opensOnArrival,setOpensOnArrival,showLoads,setShowLoads,loadActions,loadStock,loadsEnabled,loaderRaised,loadNow,setLoads,keepRunLoads,liveSim,
  }
}
export type Studio = ReturnType<typeof useStudio>
