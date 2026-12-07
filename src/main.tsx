import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import {
  Activity, ArrowDownToLine, ArrowRight, ArrowUp, Box, Braces, Cable, ChartNoAxesCombined, ChevronDown, CircleHelp, ClipboardList, CodeXml, Crosshair, Cpu,
  FileUp, Flag, FlaskConical, Focus, FolderOpen, Gamepad2, Gauge, GitCompareArrows, Grid3X3, History, Layers3, Sparkles, Maximize,
  Navigation, Pause, Play, RotateCcw, RotateCw, Save, Settings2, SkipForward, SlidersHorizontal, Square, X, ZoomIn, ZoomOut,
} from 'lucide-react'
import { analyzeSteps } from './core/analysis'
import { collisionSeverity, createPreloadPin, preloadId, type Collision } from './core/collision'
import { diffPrograms, parseBlocks, routeSteps, type Program } from './core/blocks'
import { parseProgram } from './core/python'
import { fieldWidth, halfField, type Layout } from './core/field'
import type { ReferenceCase } from './core/reference'
import { competitionStackCheckStart, defaultProfile, DEG, firstStackCheckStart, fitTiming, idealRoute, isV32Source, legacyRoute, motors, origin, routeForSource, validateProfile, v32, type Pose, type Profile } from './core/model'
import { batchStats, defaults, DT, headless, perturb, Simulation, SIM_VERSION, v32PreloadAlliance, variability, type BatchRow, type Frame, type Options, type Replay, type RunMode } from './core/simulation'
import { download, loadReplays, readReplay, storeGet, storePut, validateGlb } from './core/storage'
import CollisionPanel, { collisionName } from './ui/CollisionPanel'
import Viewport, { type Cad, type Layers, type StartPicker, type View } from './ui/Viewport'
import { Chart, f2, Logs } from './ui/Telemetry'
import './style.css'

type Panel = 'robot'|'field'|'auto'|'import'|'brain'|'driver'|'tune'|'replays'|'compare'|'calibrate'|'batch'|'rules'|'settings'|'help'
type Bottom = '执行时间轴'|'遥测'|'任务'|'控制台'|'碰撞'
type Inspector = '电机'|'传感器'|'控制器'
type Source = { program: Program; bytes: Uint8Array<ArrayBuffer> }
type Setup = { version?: string; profile: Profile; start: Pose; layout: Layout; quality?: '低'|'中'|'高'; speed?: number; sceneSize?: number; hideInspector?: boolean; mapRotation?: number }
const labels: Record<Panel,string> = {
  robot:'机器人配置',field:'场地设置',auto:'Autonomous 路线',import:'导入 VEXcode',brain:'Virtual Brain',driver:'Driver 模拟',
  tune:'PID 实验室',replays:'回放库',compare:'版本比较',calibrate:'实机校准',batch:'批量测试',rules:'Override 规则',settings:'设置',help:'使用说明',
}
type Icon = typeof Box
const nav: {section:string; links:{p?:Panel;label?:string;icon:Icon}[]}[] = [
  {section:'项目',links:[{label:'模拟工作区',icon:Grid3X3},{p:'robot',icon:Box},{p:'field',icon:Flag},{p:'auto',icon:ClipboardList},{p:'import',icon:FileUp}]},
  {section:'工程工具',links:[{p:'brain',icon:Cpu},{p:'driver',icon:Gamepad2},{p:'tune',icon:SlidersHorizontal},{p:'calibrate',icon:FlaskConical}]},
  {section:'分析',links:[{p:'replays',icon:History},{p:'compare',icon:GitCompareArrows},{p:'batch',icon:ChartNoAxesCombined}]},
]
const initialLayers:Layers = {planned:true,actual:true,odom:true,collider:false,objects:true,grid:false}
const emptyFrames: Frame[] = []
const workspaceDefaults: Options = {...defaults,layout:'match',start:competitionStackCheckStart}
const wrapDegrees = (angle:number) => (angle%360+360)%360
const profileLabels: Record<Exclude<keyof Profile,'name'>,string> = {
  lengthMm:'整车长度 (mm)',widthMm:'整车宽度 (mm)',massKg:'质量 (kg)',physicalTrackMm:'物理轮距 (mm)',wheelbaseMm:'轴距 (mm)',
  wheelDiameterMm:'轮径 (mm)',wheelRatio:'轮圈 / 电机圈',physicalMmPerTurn:'物理距离 (mm/圈)',kinematicTrackMm:'运动学轮距 (mm)',
  driveTauS:'驱动时间常数 (s)',scrubRatio:'转向 Scrub 比例',traction:'纵向牵引比例',liftRps:'升降负载速度 (圈/s)',intakeRps:'吸入负载速度 (圈/s)',
  ratchetTurns:'Ratchet 行程 (圈)',liftTravelMmPerTurn:'升降显示比例 (mm/圈)',bottomSwitchTurns:'触点位置 (圈)',
  batteryVolts:'电池模型 (V)',inertialDriftDegS:'惯性漂移 (°/s)',leftEfficiency:'左侧响应比例',rightEfficiency:'右侧响应比例',
}
const keyButtons: Record<string,string> = {q:'ButtonL1',e:'ButtonL2',j:'ButtonR1',k:'ButtonR2',u:'ButtonUp',m:'ButtonDown',y:'ButtonY'}
const gamepadMap:Record<number,string>={4:'ButtonL1',6:'ButtonL2',5:'ButtonR1',7:'ButtonR2',12:'ButtonUp',13:'ButtonDown',3:'ButtonY'}
const routeShort=['ArcPath + Lift + Intake','Lift 1','Reverse + Out','Turn −60° + Home','Drive + Pick 3','Turn 125°','Drive + Lift 2','Reverse + Out','Turn −43.5° + Home','Drive + Pick 4','Turn 120°','Drive 1 ft','Reverse + Out']
const viewIcons:Record<View,Icon>={'3D':Box,'俯视':Grid3X3,'跟随':Focus,'驾驶':Gamepad2}
/** Auto Viewer (data site). Same GitHub Pages origin, so a run can be handed over through localStorage; postMessage covers other origins. */
const VIEWER_URL='https://kz375.github.io/override-auto-viewer/'
const telemetryText=(r:Replay)=>(r.console??[]).map(c=>c.text).join('\n')
function openInViewer(r:Replay){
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
const projectName=(name:string)=>name.replace(/\.(v5blocks|py)$/i,'').replace(/_/g,' ')
const setText = (error:unknown) => error instanceof Error ? error.message : String(error)
const fileInput=(ref:React.RefObject<HTMLInputElement|null>)=>ref.current?.click()
function ToolButton({ icon:Glyph, title, onClick, disabled, active }: {icon:Icon;title:string;onClick:()=>void;disabled?:boolean;active?:boolean}) {
  return <button className={'icon-button'+(active?' active':'')} aria-label={title} aria-pressed={active} title={title} onClick={onClick} disabled={disabled}><Glyph size={16}/></button>
}
function Metric({name,value,unit}: {name:string;value:ReactNode;unit?:string}) {
  return <div className="metric"><span>{name}</span><b>{value} {unit&&<small>{unit}</small>}</b></div>
}
const immutableSet = <T,>(values:T[], value:T) => values.includes(value)?values.filter(v=>v!==value):[...values,value]

function App(){
  const [source,setSource]=useState<Source>(), [baseline,setBaseline]=useState<Source>(), [other,setOther]=useState<Source>()
  const [options,setOptions]=useState<Options>(workspaceDefaults), [phase,setPhase]=useState<'idle'|'running'|'paused'|'done'|'replay'>('idle')
  const [panel,setPanel]=useState<Panel>(), [bottom,setBottom]=useState<Bottom>('执行时间轴'), [inspector,setInspector]=useState<Inspector>('电机')
  const [cameraCommand,setCameraCommand]=useState<{type:'in'|'out'|'fit';serial:number}>()
  const camera=(type:'in'|'out'|'fit')=>setCameraCommand(x=>({type,serial:(x?.serial??0)+1}))
  const [view,setView]=useState<View>('3D'), [layers,setLayers]=useState<Layers>(initialLayers), [quality,setQuality]=useState<'低'|'中'|'高'>('中')
  const [pickingStart,setPickingStart]=useState<StartPicker>()
  const [mapRotation,setMapRotation]=useState(0)
  const [speed,setSpeed]=useState(1), [shown,setShown]=useState<Frame>(), [frames,setFrames]=useState<Frame[]>([]), [result,setResult]=useState<Replay>()
  const [selectedCollision,setSelectedCollision]=useState<Collision>()
  const [activeStep,setActiveStep]=useState(0), [toast,setToast]=useState(''), [error,setError]=useState('')
  const [breakpoints,setBreakpoints]=useState<string[]>([]), [breakText,setBreakText]=useState(''), [overlay,setOverlay]=useState<Frame[]>()
  const [selectedTab,setSelectedTab]=useState<'layout'|'view'>('view'), [showLayers,setShowLayers]=useState(false)
  const [focus,setFocus]=useState(false), [hideInspector,setHideInspector]=useState(false), [sceneSize,setSceneSize]=useState(560)
  const [measure,setMeasure]=useState(''), [cad,setCad]=useState<Cad>()
  const [library,setLibrary]=useState<{id:string;title:string;replay:Replay}[]>([]), [batchRows,setBatchRows]=useState<BatchRow[]>([]), [batchCount,setBatchCount]=useState(10), [batchWorking,setBatchWorking]=useState(false)
  const [comparison,setComparison]=useState<{a:Replay;b:Replay}>(), [busy,setBusy]=useState(false)
  const [virtual,setVirtual]=useState({Axis1:0,Axis3:0}), [held,setHeld]=useState<string[]>([])
  const [fitTarget,setFitTarget]=useState<'lift'|'intake'>('lift'), [measurements,setMeasurements]=useState('0.35,0.31\n0.67,0.53\n1.45,1.15')
  const [fit,setFit]=useState<ReturnType<typeof fitTiming>>(), [armStepper,setArmStepper]=useState(0)
  const programFile=useRef<HTMLInputElement>(null), compareFile=useRef<HTMLInputElement>(null), replayFile=useRef<HTMLInputElement>(null), calibrationFile=useRef<HTMLInputElement>(null), cadFile=useRef<HTMLInputElement>(null), profileFile=useRef<HTMLInputElement>(null)
  const sim=useRef<Simulation | undefined>(undefined), generation=useRef(0), worker=useRef<Worker | undefined>(undefined), pressed=useRef(new Set<string>())
  const batchRun=useRef<{program:Program;options:Options} | undefined>(undefined)
  const live=useRef({phase,speed,virtual,held,pickingStart})
  const ready=Boolean(source&&(options.source==='reference'||!source.program.issues.length))
  const isReplay=phase==='replay', running=phase==='running'
  const canConfigure=!busy&&phase!=='running'&&phase!=='paused'
  const data=shown
  const activeOptions=isReplay&&result ? result.options : options
  const graphFrames=phase==='replay'&&result?result.frames:frames
  const collisions=result?.collisions??sim.current?.hardware.collisions??[]
  const logs=result?.logs ?? sim.current?.runtime.logs ?? []
  const taskRows=result?.tasks??sim.current?.runtime.tasks??[]
  const latestLog=logs.at(-1)
  const elapsed=data?.time??0
  const stepMap = useMemo(()=>source ? routeSteps(source.program) : new Map(),[source])
  const benchRun = activeOptions.source==='reference'&&activeOptions.referenceCase!=='full'
  const route = activeOptions.source==='reference'
    ? (benchRun?undefined:legacyRoute)
    : routeForSource(isReplay?result?.hash:source?.program.hash)
  const stackCheckStart=source?.program.hash===v32.sources.legacyBlocks?firstStackCheckStart:competitionStackCheckStart
  const steps = useMemo(()=>benchRun ? ['Reference · '+activeOptions.referenceCase]
    : route===legacyRoute ? routeShort
    : route ? route.steps.map(step=>String(step[0]))
    : [...new Map([...stepMap.values()].map(a=>[a.step,a.label])).values()],[route,stepMap,benchRun,activeOptions.referenceCase])
  const stepAnalysis=useMemo(()=>result?analyzeSteps(result):[],[result])
  const cmpStats=useMemo(()=>batchStats(batchRows),[batchRows])
  const ideal=useMemo(()=>route?idealRoute(route):undefined,[route])
  useEffect(()=>{live.current={phase,speed,virtual,held,pickingStart}},[phase,speed,virtual,held,pickingStart])
  useEffect(()=>{
    let active=true
    const setup=storeGet<Setup>('setup').then(settings=>{
      if(!active||!settings)return
      const profile=validateProfile(settings.profile)
      const legacyDefault=settings.version===undefined&&settings.layout==='relative'&&
        settings.start.x===origin.x&&settings.start.y===origin.y&&settings.start.heading===origin.heading
      const {start,layout}=legacyDefault?workspaceDefaults:settings
      setOptions(o=>({...o,profile,start,layout}))
      if(settings.quality)setQuality(settings.quality)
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
            if(!response.ok)throw new Error('内置 V36 工程加载失败')
            return new Uint8Array(await response.arrayBuffer())
          })
      return {program:await parseBlocks(bytes,'Override V36'),bytes}
    }
    Promise.all([loadReference(),setup]).then(([reference])=>{
      if(!active)return
      if(reference.program.hash!==v32.sources.v36) throw new Error('V36 基准工程 SHA-256 不匹配')
      setSource(reference);setBaseline(reference)
    }).catch(e=>{if(active)setError(setText(e))})
    setup.then(loadReplays).then(book=>{if(active)setLibrary(book)}).catch(()=>undefined)
    return ()=>{active=false;generation.current++;sim.current?.dispose();worker.current?.terminate()}
  },[])
  useEffect(()=>{if(!toast)return;const id=setTimeout(()=>setToast(''),3500);return ()=>clearTimeout(id)},[toast])
  const capture = useCallback((s:Simulation) => {
    const current=s.frame
    setShown(current);setActiveStep(current.step);setFrames([...s.frames])
    if(s.finished){setResult(s.result());setPhase('done')}
  },[])
  const reset=useCallback(()=>{
    generation.current++;sim.current?.dispose();sim.current=undefined
    setPhase('idle');setShown(undefined);setFrames([]);setResult(undefined);setActiveStep(0);setArmStepper(0);setError('')
    pressed.current.clear();setHeld([]);setVirtual({Axis1:0,Axis3:0});setSelectedCollision(undefined);setPickingStart(undefined)
  },[])
  const startRun=useCallback(async (override?: Partial<Options>)=>{
    if(!source||((override?.source??options.source)!=='reference'&&source.program.issues.length))return
    reset()
    const token=generation.current
    setBusy(true)
    try {
      const s=await Simulation.create(source.program,{...options,profile:validateProfile(options.profile),...override})
      if(token!==generation.current){s.dispose();return}
      for(const id of breakpoints)s.runtime.breakpoints.add(id)
      sim.current=s;setPhase('running');capture(s)
      if(override)setOptions(o=>({...o,...override}))
      if(override?.mode!=='driver')setPanel(undefined)
    }catch(e){setError(setText(e))}
    finally{setBusy(false)}
  },[source,options,breakpoints,reset,capture])
  const seek=useCallback((time:number)=>{
    if(!result?.frames.length)return
    setSelectedCollision(undefined)
    const idx=result.frames.findIndex(f=>f.time>=time-1e-8)
    const i=idx<0?result.frames.length-1:idx
    setShown(result.frames[i]);setFrames(result.frames.slice(0,i+1));setActiveStep(result.frames[i].step);setPhase('replay')
  },[result])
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
        s.hardware.axes={Axis1:axis1||state.virtual.Axis1||(pad?.axes[0]??0)*100,Axis3:axis3||state.virtual.Axis3||-(pad?.axes[1]??0)*100}
        s.hardware.buttons=new Set([...state.held,...[...keys].map(k=>keyButtons[k]).filter(Boolean),...Object.entries(gamepadMap).filter(([b])=>pad?.buttons[Number(b)]?.pressed).map(([,key])=>key)])
      }
      carry+=delta*state.speed
      const n=Math.floor(carry/DT)
      if(n>0){s.step(n);carry-=n*DT}
      if(s.runtime.pauseRequested){setPhase('paused');setBottom('任务')}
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
  const importProgram=async (event:ChangeEvent<HTMLInputElement>,compare=false)=>{
    const file=event.target.files?.[0];event.target.value='';if(!file)return
    await loadProgram(file,compare)
  }
  const loadProgram=async (file:File,compare=false)=>{
    try {
      if(file.size>5*1024*1024)throw new Error('工程超过 5 MiB')
      const bytes=new Uint8Array(await file.arrayBuffer())
      const program=await parseProgram(bytes,projectName(file.name))
      if(compare)setOther({program,bytes});else {reset();setSource({program,bytes});setPanel('import')}
      setToast(program.name+' 已只读导入')
    }catch(e){setError(setText(e))}
  }
  const dropLoader=useRef(loadProgram)
  dropLoader.current=loadProgram
  useEffect(()=>{
    // Drag a .v5blocks exported from VEXcode anywhere onto the page to run it.
    const over=(e:DragEvent)=>{if(e.dataTransfer?.types.includes('Files'))e.preventDefault()}
    const drop=(e:DragEvent)=>{
      const file=e.dataTransfer?.files?.[0];if(!file)return
      e.preventDefault()
      if(/\.(v5blocks|py)$/i.test(file.name))void dropLoader.current(file)
      else setError('只能拖入 .v5blocks 或 .py 文件')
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
      setToast('正在保存设置')
      await storePut<Setup>('setup',{version:SIM_VERSION,profile:validated,start:options.start,layout:options.layout,quality,speed,sceneSize,hideInspector,mapRotation})
      setToast('设置已保存在此浏览器')
    }catch(e){setToast('');setError(setText(e))}
  }
  const saveReplay=async (replay=result)=>{
    if(!replay)return
    try {
      const entry={id:crypto.randomUUID(),title:replay.program+' · '+f2(replay.duration)+' s',replay}
      const next=[entry,...library].slice(0,20)
      await storePut('replays',next);setLibrary(next);setToast('回放已保存')
    }catch(e){setError(setText(e))}
  }
  const openReplay=(replay:Replay)=>{
    reset();setResult(replay);setShown(replay.frames[0]??replay.final);setFrames(replay.frames.slice(0,1));setPhase('replay');setPanel(undefined)
  }
  const runBatch=async ()=>{
    if(!source||source.program.issues.length)return
    const configuration:Options={...options,mode:'diagnostic'}
    batchRun.current={program:source.program,options:configuration}
    worker.current?.terminate()
    setBatchRows([]);setBatchWorking(true)
    let next: Worker
    try {
      next=import.meta.env.MODE==='offline'
        ? new (await import('./core/batch.worker?worker&inline')).default()
        : new Worker(new URL('./core/batch.worker.ts',import.meta.url),{type:'module'})
    }catch(e){setError(setText(e));setBatchWorking(false);return}
    worker.current=next
    next.onmessage=({data})=>{
      if(data.error){setError(data.error);setBatchWorking(false);next.terminate()}
      if(data.row)setBatchRows(r=>[...r,data.row])
      if(data.done){setBatchRows(data.rows);setBatchWorking(false);next.terminate();setToast('批量模拟完成')}
    }
    next.onerror=e=>{setError(e.message);setBatchWorking(false);next.terminate()}
    next.postMessage({bytes:source.bytes,name:source.program.name,options:configuration,count:batchCount})
  }
  const runPair=async ()=>{
    if(!source||!other||other.program.issues.length||source.program.issues.length)return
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
  const setAnchor=(p:Pose)=>{if(canConfigure)setOpt('start',p)}
  const beginStartPick=(target:StartPicker)=>{
    if(!canConfigure)return
    if(view!=='俯视')camera('fit')
    setView('俯视')
    setPanel(undefined)
    setShowLayers(false)
    setMeasure('')
    setPickingStart(target)
  }
  const cancelStartPick=()=>{setPickingStart(undefined);setPanel('field')}
  const pickStart=(target:Pose)=>{
    if(!canConfigure)return
    let p=target
    if(pickingStart==='heading'){
      const dx=target.x-options.start.x,dy=target.y-options.start.y
      if(Math.hypot(dx,dy)<30){setToast('请点击车身外的方向点');return}
      p={...options.start,heading:wrapDegrees(Math.round(Math.atan2(dx,dy)/DEG))}
    }
    const heading=p.heading*DEG, sin=Math.abs(Math.sin(heading)), cos=Math.abs(Math.cos(heading))
    const {widthMm:w,lengthMm:l}=options.profile
    if(Math.abs(p.x)+(w*cos+l*sin)/2>halfField||Math.abs(p.y)+(w*sin+l*cos)/2>halfField){
      setToast('请在围栏内留出完整车身的空间')
      return
    }
    setAnchor(p)
    setSelectedTab('view')
    setPanel('field')
    setToast(pickingStart==='heading'?'车头朝向已设为 '+p.heading+'°':'已选起点 · '+p.x+' / '+p.y+' mm')
  }
  const fullButton=()=>{setFocus(v=>!v)}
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
  const mission=options.mode==='driver'?'Driver':options.mode==='diagnostic'?'完整诊断':'15 秒竞赛'
  const statusClass=running?'good':phase==='paused'?'warn':error?'bad':''
  const remaining=activeOptions.mode==='competition'?Math.max(0,15-elapsed):elapsed
  const displayedHeading=pickingStart?options.start.heading:data?.pose.heading??options.start.heading
  const axesRotation=view==='俯视'?mapRotation:0
  const carriesStack=!pickingStart&&data?.pieces.some(piece=>piece.held&&piece.stackOn)
  const sceneOptions=pickingStart?options:activeOptions
  const sceneFrame=pickingStart?undefined:data
  const preloadAlliance=v32PreloadAlliance(sceneOptions,source?.program.hash)
  const openingPreload=useMemo(()=>preloadAlliance?createPreloadPin(sceneOptions.profile,sceneOptions.start,0,preloadAlliance):undefined,
    [preloadAlliance,sceneOptions.profile,sceneOptions.start])
  const carriesPreload=sceneFrame?sceneFrame.pieces.some(piece=>piece.id===preloadId&&piece.held):Boolean(openingPreload)

  return <div className={'studio'+(focus?' focus-mode':'')+(hideInspector?' no-inspector':'')}>
    <input ref={programFile} type="file" accept=".v5blocks,.py" className="hidden" onChange={e=>importProgram(e)}/>
    <input ref={compareFile} type="file" accept=".v5blocks,.py" className="hidden" onChange={e=>importProgram(e,true)}/>
    <input ref={replayFile} type="file" accept=".json" className="hidden" onChange={e=>readFile(e,async f=>{if(f.size>65e6)throw new Error('回放文件过大');openReplay(readReplay(JSON.parse(await f.text())))})}/>
    <input ref={profileFile} type="file" accept=".json" className="hidden" onChange={e=>readFile(e,async f=>{if(f.size>1e6)throw new Error('配置文件过大');setOpt('profile',validateProfile(JSON.parse(await f.text())));setToast('Robot Profile 已导入')})}/>
    <input ref={calibrationFile} type="file" accept=".csv,.txt" className="hidden" onChange={e=>readFile(e,async f=>{if(f.size>1e5)throw new Error('数据文件过大');setMeasurements(await f.text());setFit(undefined)})}/>
    <input ref={cadFile} type="file" accept=".glb" className="hidden" onChange={e=>readFile(e,async f=>{if(f.size>40*1024*1024)throw new Error('GLB 文件过大');const bytes=await f.arrayBuffer();validateGlb(bytes);if(cad)URL.revokeObjectURL(cad.url);setCad({url:URL.createObjectURL(new Blob([bytes],{type:'model/gltf-binary'})),scale:1,yaw:0,height:0});setToast('GLB 已加载到本地视口')})}/>
    <header className="topbar">
      <div className="brand"><div className="brand-symbol"><Box size={23} strokeWidth={2.6}/></div><div><strong>VOSS</strong><small>SIMULATION STUDIO</small></div></div>
      <span className="top-divider"/><div className="top-project"><FolderOpen size={16}/><b>{programHeading}</b><ChevronDown size={13} className="muted"/></div>
      <div className="top-fill"/>
      <span className="build-version" data-testid="app-version">v{SIM_VERSION}</span>
      <ToolButton icon={CircleHelp} title="使用说明" onClick={()=>{setPickingStart(undefined);setPanel('help')}}/>
      <ToolButton icon={Settings2} title="设置" onClick={()=>{setPickingStart(undefined);setPanel('settings')}}/>
    </header>
    <div className="toolbar">
      <div className="toolbar-label"><span className="workspace-dot"/><strong>模拟工作区</strong></div>
      <div className="control-toggles">
        <select aria-label="运行模式" value={options.mode} disabled={!canConfigure} onChange={e=>setOpt('mode',e.target.value as RunMode)}>
          <option value="competition">15 秒竞赛</option><option value="diagnostic">完整诊断</option><option value="driver">Driver</option>
        </select>
        <select aria-label="物理模式" value={options.physics} disabled={!canConfigure} onChange={e=>setOpt('physics',e.target.value as Options['physics'])}><option value="physics">Physics</option><option value="kinematic">Kinematic</option></select>
        {(source?.program.hash===v32.sources.blocks||source?.program.hash===v32.sources.legacyBlocks)&&<select aria-label="控制模式" value={options.crazy?'crazy':'normal'} disabled={!canConfigure} onChange={e=>setOpt('crazy',e.target.value==='crazy')}><option value="normal">Normal</option><option value="crazy">CrazyMode · 实验</option></select>}
      </div>
      <div className="run-controls">
        <select aria-label="仿真速度" value={speed} onChange={e=>setSpeed(Number(e.target.value))}>
          {[.25,.5,1,2,4].map(s=><option key={s} value={s}>{s}×</option>)}
        </select>
        <ToolButton icon={RotateCcw} title="重置" onClick={reset}/>
        <ToolButton icon={SkipForward} title="单步 5 ms" onClick={single} disabled={phase!=='paused'&&phase!=='running'}/>
        <ToolButton icon={Square} title="停止" onClick={stop} disabled={phase!=='paused'&&phase!=='running'}/>
        <button className="run-button" disabled={busy||(!ready&&!running)} onClick={()=>phase==='running'||phase==='paused'?pause():startRun()}>
          {running?<Pause size={16} fill="currentColor"/>:<Play size={16} fill="currentColor"/>}{running?'暂停':phase==='paused'?'继续':'运行'}
        </button>
      </div>
      <div className="clock"><small>{activeOptions.mode==='competition'?'AUTO 剩余':'SIM TIME'}</small><b data-testid="clock">{f2(remaining)}<i> s</i></b></div>
    </div>
    <div className="workbody">
      <aside className="sidebar">
        <div className="project-card"><div className="project-icon"><Cpu size={18}/></div><div><strong>{programHeading}</strong><small>VEX V5RC · 2026–27</small></div></div>
        {nav.map(group=><section className="nav-group" key={group.section}><div className="nav-heading">{group.section}</div>{group.links.map(({p,icon:Glyph,label})=>
          <button key={p??'main'} className={(!panel&&!p)||panel===p&&p?'selected':''} aria-label={label??labels[p!]} onClick={()=>{setPickingStart(undefined);setPanel(p)}}><Glyph size={16}/><span>{label??labels[p!]}</span>{p==='replays'&&library.length>0&&<small>{library.length}</small>}</button>)}</section>)}
        <div className="sidebar-footer"><button onClick={()=>setPanel('rules')}><Flag size={15}/>比赛规则 <code>2.1</code></button><button onClick={()=>setPanel('settings')}><Settings2 size={15}/>设置 <code>v{SIM_VERSION}</code></button></div>
      </aside>
      <main className="main-space">
        <div className="view-header"><div className="view-title"><Box size={17}/><h1>3D 比赛场地</h1><span className="view-sep"/><span>{activeOptions.layout==='relative'?'相对路线':activeOptions.layout==='match'?'头对头比赛':'Skills'}</span></div>
          <div className="view-tools"><ToolButton icon={Layers3} title="轨迹和物体图层" active={showLayers} onClick={()=>setShowLayers(!showLayers)}/><ToolButton icon={Maximize} title="全屏场地" active={focus} onClick={fullButton}/><ToolButton icon={Gauge} title="显示或隐藏检查器" onClick={()=>setHideInspector(h=>!h)}/></div>
        </div>
        <section className="scene" style={{height:sceneSize}} aria-label="3D 视口">
          <Viewport options={sceneOptions} frame={sceneFrame} openingPreload={openingPreload} frames={pickingStart?emptyFrames:frames} overlay={pickingStart?undefined:overlay} view={view} mapRotation={mapRotation} layers={layers} plan={ideal} quality={quality} cad={cad} collision={pickingStart?undefined:selectedCollision} cameraCommand={cameraCommand} pickingStart={pickingStart} startHeading={options.start.heading} onPickStart={pickStart} onStart={setAnchor} onMeasure={(mm,deg)=>setMeasure(f2(mm,1)+' mm · '+f2(deg,1)+'°')}/>
          <div className="scene-top"><div className="view-tabs">{(Object.keys(viewIcons) as View[]).map(k=>{const Glyph=viewIcons[k];return <button className={view===k?'active':''} key={k} aria-pressed={view===k} onClick={()=>{if(k!=='俯视')setPickingStart(undefined);setView(k)}}><Glyph size={14}/>{k}</button>})}</div>
            <div className="scene-info"><span className={'signal '+(running?'running':'')}/>{isReplay?'REPLAY':running?'RUNNING':phase==='paused'?'PAUSED':phase==='done'?result?.status:'就绪'}</div></div>
          {pickingStart&&<div className="start-picker"><Crosshair size={15}/><span role="status">{pickingStart==='heading'?'点击车头要指向的位置':'点击场地地面设置起点'}</span><button onClick={cancelStartPick}>取消选点</button></div>}
          {showLayers&&<div className="layer-popover">{(['planned','actual','odom','collider','objects','grid'] as const).map((key,i)=><label key={key}><input type="checkbox" checked={layers[key]} onChange={()=>setLayers(l=>({...l,[key]:!l[key]}))}/>{['规划路线','物理轨迹','里程计','碰撞体','场地物体','场地网格'][i]}</label>)}</div>}
          <div className="camera-stack" aria-label="视口工具">
            <ToolButton icon={ZoomIn} title="放大场地" onClick={()=>camera('in')}/>
            <ToolButton icon={ZoomOut} title="缩小场地" onClick={()=>camera('out')}/>
            <ToolButton icon={Crosshair} title="重置镜头" onClick={()=>{if(view==='俯视')setMapRotation(0);camera('fit')}}/>
            <ToolButton icon={Sparkles} title="环境遮蔽与高画质" active={quality==='高'} onClick={()=>setQuality(q=>q==='高'?'中':'高')}/>
            {view==='俯视'&&<>
              <div className="camera-divider"/>
              <ToolButton icon={RotateCcw} title="地图逆时针旋转 90°" onClick={()=>setMapRotation(angle=>wrapDegrees(angle-90))}/>
              <ToolButton icon={RotateCw} title="地图顺时针旋转 90°" onClick={()=>setMapRotation(angle=>wrapDegrees(angle+90))}/>
              <output className="map-bearing" aria-label="俯视地图旋转角">{mapRotation}°</output>
              <div className="camera-divider"/>
              <ToolButton icon={Navigation} title="设置起始车头朝向" active={pickingStart==='heading'} disabled={!canConfigure} onClick={()=>beginStartPick('heading')}/>
            </>}
          </div>
          <div className="scene-pose" aria-label="当前车辆姿态">
            <span>车头 <strong>{f2(wrapDegrees(displayedHeading),1)}°</strong></span>
            {data&&!pickingStart&&<span>速度 <strong>{f2(data.speed,0)} mm/s</strong></span>}
            {carriesStack&&<strong data-testid="held-stack">夹爪持有 Stack</strong>}
            {carriesPreload&&<strong data-testid="held-preload">夹爪持有 Preload</strong>}
          </div>
          <div className="scene-bottom"><div className="legend">{ideal&&<span><i className="legend-plan"/>规划路线</span>}<span><i className="legend-real"/>物理轨迹</span><span><i className="legend-odom"/>里程计</span>{overlay&&<span><i className="legend-compare"/>对比轨迹</span>}</div>
            <div className="axes"><b>X</b><ArrowRight size={13} style={{transform:'rotate('+axesRotation+'deg)'}}/><b>Y</b><ArrowUp size={13} style={{transform:'rotate('+axesRotation+'deg)'}}/><span>mm</span></div>
          </div>
          {selectedCollision&&!pickingStart&&<output className="collision-point" data-testid="collision-point">
            {collisionName(selectedCollision.with)} · {f2(selectedCollision.time,3)} s
          </output>}
          {measure&&<output className="measure-tag"><Crosshair size={14}/>{measure}</output>}
        </section>
        <div className="resize-row" role="separator" aria-label="调整 3D 视口高度" tabIndex={0} onKeyDown={e=>{if(e.key==='ArrowUp'||e.key==='ArrowDown'){e.preventDefault();setSceneSize(v=>Math.max(310,Math.min(820,v+(e.key==='ArrowDown'?24:-24))))}}} onPointerDown={e=>{e.currentTarget.setPointerCapture(e.pointerId)}} onPointerMove={e=>{if(e.currentTarget.hasPointerCapture(e.pointerId))setSceneSize(v=>Math.max(310,Math.min(820,v+e.movementY)))}}><div/></div>
        <section className="telemetry-area">
          <div className="bottom-header"><div className="bottom-tabs">{(['执行时间轴','遥测','任务','控制台','碰撞'] as Bottom[]).map(tab=><button key={tab} className={bottom===tab?'active':''} aria-label={tab} onClick={()=>{setBottom(tab);if(tab==='碰撞')setLayers(l=>({...l,collider:true}));else setSelectedCollision(undefined)}}>{tab}{tab==='控制台'&&logs.length>0&&<small>{logs.length}</small>}{tab==='碰撞'&&collisions.length>0&&<small className={collisions.some(hit=>collisionSeverity(hit)==='hit')?'sev-badge-hit':''} title="红色表示有意外撞击">{collisions.length}</small>}</button>)}</div><div className="bottom-actions">{result&&<><ToolButton icon={Save} title="保存回放" onClick={()=>saveReplay()}/><ToolButton icon={ArrowDownToLine} title="导出回放" onClick={()=>download('voss-replay.json',result)}/>
            <ToolButton icon={CodeXml} title="导出遥测文本（#R/#S/#O）" disabled={!result.console?.length} onClick={()=>download('voss-telemetry.txt',telemetryText(result))}/>
            <ToolButton icon={Activity} title="在 Auto Viewer 中打开" disabled={!result.console?.length} onClick={()=>openInViewer(result)}/></>}</div></div>
          {bottom==='执行时间轴'&&<div className="timeline">
            <div className="timeline-top"><span><i className="yellow-dot"/>{isReplay?'回放':mission} <b>{activeStep || '—'} / {steps.length||'—'}</b></span><code>{f2(elapsed)} s</code></div>
            <input type="range" aria-label="回放时间" min="0" max={result?.duration??Math.max(15,elapsed)} step=".05" disabled={!result?.frames.length} value={elapsed} onChange={e=>seek(Number(e.target.value))}/>
            <div className="tick-labels">{[0,1,2,3,4,5].map(t=><span key={t}>{f2((result?.duration??Math.max(15,elapsed))*t/5,0)}s</span>)}</div>
            <div className="step-list">{steps.map((name,i)=><button key={i} className={activeStep===i+1?'current':activeStep>i+1?'past':''} title={name} onClick={()=>{const step=result?.steps.find(s=>s.step===i+1);if(step)seek(step.start);else setPanel('auto')}}><code>{String(i+1).padStart(2,'0')}</code>{name}</button>)}</div>
          </div>}
          {bottom==='遥测'&&<Chart frames={graphFrames} onSeek={seek} time={elapsed}/>}
          {bottom==='任务'&&<div className="task-pane"><div><code>{shown?.procedure||'—'} · {shown?.block||'—'}</code><button onClick={nextBreak} disabled={!shown?.block}>{breakpoints.includes(shown?.block??'')?'取消当前断点':'设当前断点'}</button></div><div className="ordered-list">{taskRows.filter(t=>t.stage!=='boot').map(t=><button className="log-row" onClick={()=>seek(Math.max(0,t.start))} key={t.id}><code>#{t.id} {t.parent?'↳ '+t.parent:''}</code><span>{t.name}</span><span>{t.resource??'阶段线程'}</span><code>{f2(t.start)} s</code><span>{t.state}</span></button>)}</div></div>}
          {bottom==='控制台'&&<Logs logs={logs} onSeek={seek}/>}
          {bottom==='碰撞'&&<CollisionPanel options={activeOptions} collisions={collisions} selected={selectedCollision} active={running}
            canRun={ready&&!busy&&phase!=='running'&&phase!=='paused'} onRun={()=>startRun({layout:'match',physics:'physics',mode:'competition'})}
            canSeek={Boolean(result?.frames.length)} onSelect={hit=>{seek(hit.time);setSelectedCollision(hit);setLayers(l=>({...l,collider:true}))}}/>}
        </section>
      </main>
      <aside className="inspector">
        <div className="inspector-head"><div><Activity size={16}/><h2>实时检查器</h2></div><span className={statusClass}><i className="signal"/>{isReplay?'回放':running?'实时':phase==='paused'?'暂停':'待机'}</span></div>
        <div className="inspector-tabs">{(['电机','传感器','控制器'] as Inspector[]).map(tab=><button key={tab} className={tab===inspector?'active':''} onClick={()=>setInspector(tab)}>{tab}</button>)}</div>
        <div className="inspector-content">
          {inspector==='电机'&&<><div className="inspector-caption"><span><Cable size={15}/> 虚拟电机</span><code>{source?.program.motors.length??11} DEVICES</code></div>
            {['Drive','Lift','Intake','Aux'].map(resource=><div className="motor-group" key={resource}>
              <div className="motor-group-title">{({Drive:'底盘',Lift:'升降机',Intake:'进料',Aux:'辅助'} as Record<string,string>)[resource]} <small>{resource.toUpperCase()}</small></div>
              {(source?.program.motors??motors).filter(m=>m.resource===resource).map(m=>{
                const sample=data?.motors[m.name],rpm=sample?.rpm??0,ratio=Math.min(100,Math.abs(rpm/m.rpm)*100)
                return <div className="motor-row" key={m.name}><span className="port">{String(m.port).padStart(2,'0')}</span><div className="motor-display"><span>{m.name}</span><div><i style={{width:ratio+'%'}}/></div></div><code>{f2(rpm,0)} <small>RPM</small></code></div>
              })}
            </div>)}
          </>}
          {inspector==='传感器'&&<div className="metrics"><Metric name="Inertial · 21" value={f2(data?.inertia??0)} unit="°"/><Metric name="Heading" value={f2(((data?.inertia??0)%360+360)%360)} unit="°"/><Metric name="LiftBumper · H" value={data?.bumper===false?'Released':'Pressed'}/><Metric name="升降位置" value={f2(data?.lift??0,3)} unit="turn"/><Metric name="Odometry X" value={f2(data?.odom.x??0,1)} unit="mm"/><Metric name="Odometry Y" value={f2(data?.odom.y??0,1)} unit="mm"/><Metric name="物理 X" value={f2(data?.local.x??0,1)} unit="mm"/><Metric name="物理 Y" value={f2(data?.local.y??0,1)} unit="mm"/></div>}
          {inspector==='控制器'&&<><div className="metrics"><Metric name="当前控制器" value={data?.mode??'—'}/><Metric name="距离反馈" value={f2(data?.progress??0,1)} unit="mm"/><Metric name="航向误差" value={f2(data?.headingError??0,1)} unit="°"/><Metric name="升降目标" value={String(data?.vars.elevatorTarget??'—')}/><Metric name="最新结果" value={latestLog?latestLog.tag+' '+latestLog.code:'—'}/><Metric name="碰撞" value={collisions.length}/><Metric name="局部计分" value={result?.score?result.score.red+' / '+result.score.blue:'—'}/></div><button className="normal-button" onClick={()=>{setBottom('遥测')}}>查看遥测曲线</button></>}
        </div>
        <div className="inspector-foot"><span><i className="signal"/> 虚拟硬件</span><span>5 ms 固定步长</span></div>
      </aside>
    </div>
    <footer className="statusbar"><span><span className="signal"/>{programHeading}</span><span><Braces size={13}/>{activeOptions.source==='reference'?'Reference Approximation':options.source==='experiment'||options.crazy?'实验参数':source?.program.kind==='python'?'Python 子集执行':'源积木执行'}</span><span>{source?.program.hash.slice(0,12)??'加载中'}</span><div className="top-fill"/><span>{activeOptions.layout==='relative'?'相对路线 · 无场地物体':activeOptions.physics==='physics'?'实体物理 · 局部计分':'运动学 · 无场地物体'}</span><span>v{SIM_VERSION}</span></footer>
    {toast&&<div className="toast" role="status">{toast}</div>}
    {error&&<div className="toast error" role="alert"><span>{error}</span><ToolButton icon={X} title="关闭错误" onClick={()=>setError('')}/></div>}
    {panel&&<div className="dialog-scrim" onMouseDown={e=>{if(e.target===e.currentTarget)setPanel(undefined)}}>
      <section className="dialog" role="dialog" aria-modal="true" aria-label={labels[panel]}>
        <div className="dialog-head"><div><small>VOSS WORKSPACE</small><h2>{labels[panel]}</h2></div><ToolButton icon={X} title="关闭面板" onClick={()=>setPanel(undefined)}/></div>
        <div className="dialog-body">
          {panel==='import'&&<>
            <p>从本机选择 VEXcode 工程。分析以文件 SHA-256、实际 Devices 和积木 ID 为准。</p>
            {isV32Source(source?.program.hash)&&<p className="muted">Distance 与 Optical 使用场地碰撞几何，传感器装位为暂定值。GPS 读取模拟场地坐标。</p>}
            <div className="dialog-actions"><button className="primary" onClick={()=>fileInput(programFile)}><FileUp size={16}/> 选择 .v5blocks 或 .py</button><button onClick={()=>{if(baseline){reset();setSource(baseline);setToast('已加载 V36 基准')}}}>加载内置 V36</button></div>
            {source&&<><div className="info-box"><b>{source.program.name}</b><code className="hash">{source.program.hash}</code><span>格式 {source.program.format} · VEXcode {source.program.version} · {Object.keys(source.program.procedures).length} 个 My Blocks</span></div>
              <div className="wide-metrics"><Metric name="入口可访问积木" value={source.program.counts.active}/><Metric name="已识别积木" value={source.program.counts.supported}/><Metric name="停用积木" value={source.program.counts.disabled}/></div>
              {source.program.issues.length?<div className="table-scroll"><table><thead><tr><th>积木</th><th>位置</th><th>原因</th></tr></thead><tbody>{source.program.issues.map((i,n)=><tr key={n}><td>{i.type}</td><td><code>{i.owner} · {i.id}</code></td><td>{i.reason}</td></tr>)}</tbody></table></div>:<p className="good">已通过结构检查，可以执行模拟。</p>}
            </>}
          </>}
          {panel==='robot'&&<>
            <p>Robot Profile 支持编辑和持久化。控制器的 <b>150 mm/圈</b> 来自导入源码，物理距离默认 <b>155.6 mm/圈</b>。</p>
            <div className="form-grid"><label>配置名称<input value={options.profile.name} onChange={e=>editProfile('name',e.target.value)} disabled={!canConfigure}/></label>
            {(Object.entries(profileLabels) as [Exclude<keyof Profile,'name'>,string][]).map(([key,label])=><label key={key}>{label}<input type="number" step="any" value={options.profile[key]} onChange={e=>editProfile(key,e.target.value)} disabled={!canConfigure}/><small>{v32.hardware[key as keyof typeof v32.hardware]?.status??'ESTIMATED / 历史代表值'}</small></label>)}</div>
            <div className="dialog-actions"><button className="primary" onClick={()=>saveSettings()}>保存配置</button><button onClick={()=>setOpt('profile',defaultProfile)}>恢复 V32 默认值</button><button onClick={()=>fileInput(profileFile)}>导入配置</button><button onClick={()=>download('voss-robot-profile.json',options.profile)}>导出配置</button></div>
            <h3>机器人 3D 资源</h3><p>参数化模型根据尺寸生成。GLB 用于替换外观，碰撞体继续使用配置尺寸。</p>
            <div className="dialog-actions"><button onClick={()=>fileInput(cadFile)}>选择 GLB 2.0</button>{cad&&<button onClick={()=>{URL.revokeObjectURL(cad.url);setCad(undefined)}}>恢复参数化模型</button>}</div>
            {cad&&<div className="form-grid">{(['scale','yaw','height'] as const).map((key,i)=><label key={key}>{['比例','偏航 °','高度 mm'][i]}<input type="number" step="any" value={cad[key]} onChange={e=>setCad({...cad,[key]:Number(e.target.value)})}/></label>)}</div>}
          </>}
          {panel==='field'&&<>
            <p>便携场墙内宽 {fieldWidth} mm，场地中心为坐标原点。车头 0° 指向 +Y，90° 指向 +X。按 Alt 点击两点可测距和测角。</p>
            <div className="dialog-actions"><button className={selectedTab==='view'?'active':''} onClick={()=>setSelectedTab('view')}>起始姿态</button><button className={selectedTab==='layout'?'active':''} onClick={()=>setSelectedTab('layout')}>比赛布局</button></div>
            {selectedTab==='view'?<div className="form-grid">{(['x','y','heading'] as const).map((key,i)=><label key={key}>{['X mm','Y mm','朝向 °'][i]}<input type="number" step="any" value={options.start[key]} disabled={!canConfigure} onChange={e=>setAnchor({...options.start,[key]:Number(e.target.value)})}/></label>)}</div>:
            <div className="form-grid"><label>场地布局<select value={options.layout} disabled={!canConfigure} onChange={e=>setOpt('layout',e.target.value as Layout)}><option value="relative">相对路线 · 参考场地</option><option value="match">Match · 试验碰撞布局</option><option value="skills">Skills · 试验碰撞布局</option></select></label>
              <label>俯视地图旋转 °<input type="number" min="0" max="359" step="1" value={mapRotation} onChange={e=>{if(e.currentTarget.value!==''&&e.currentTarget.validity.valid)setMapRotation(e.currentTarget.valueAsNumber)}}/></label></div>}
            <p className="muted">俯视选点和规划路线圆点以车身中心为基准。V32 的实机起点坐标仍待测量。</p>
            <div className="dialog-actions"><button className="primary" onClick={()=>saveSettings()}>保存设置</button><button disabled={!canConfigure} onClick={()=>setAnchor(origin)}>恢复诊断起点</button><button disabled={!canConfigure} onClick={()=>beginStartPick('position')}>从俯视图选择</button><button disabled={!canConfigure} onClick={()=>beginStartPick('heading')}>在俯视图设置车头</button></div>
          </>}
          {panel==='auto'&&<>
            <p>{activeOptions.source==='reference'?'独立参考控制器。':'从当前工程读取 Autonomous 调用与 AND 分组。'}</p>
            <table><thead><tr><th>步</th><th>源码动作</th><th>理论距离</th><th>理论结束姿态</th><th>模拟时段</th></tr></thead><tbody>{steps.map((name,i)=><tr key={i}>
              <td><code>{i+1}</code></td><td>{route?String(route.steps[i][0]):name}</td><td>{route?f2(Number(route.steps[i][1]),1)+' mm':'—'}</td>
              <td>{ideal?f2(ideal.ends[i].x,0)+', '+f2(ideal.ends[i].y,0)+' · '+f2(ideal.ends[i].heading,1)+'°':'—'}</td><td>{result?.steps.find(s=>s.step===i+1)?f2((result.steps.find(s=>s.step===i+1)!.end??result.duration)-result.steps.find(s=>s.step===i+1)!.start)+' s':'—'}</td>
            </tr>)}</tbody></table>
            <div className="dialog-actions"><button className="primary" onClick={()=>startRun({mode:'competition'})} disabled={!ready||busy}>运行 15 秒</button><button onClick={()=>startRun({mode:'diagnostic'})} disabled={!ready||busy}>完整诊断</button>
              {isV32Source(source?.program.hash)&&<button disabled={!ready||!canConfigure} title={`X ${stackCheckStart.x} mm · Y ${stackCheckStart.y} mm · 车头 ${stackCheckStart.heading}°`} onClick={()=>startRun({mode:'competition',source:'source',layout:'match',physics:'physics',start:stackCheckStart,crazy:false,overrides:{}})}>验证首个 Stack</button>}</div>
            {stepAnalysis.length>0&&<><h3>运行分析</h3><p>实测仿真步长 5 ms · 姿态采样 50 ms。动作重叠以本步日志所覆盖的时间估算。</p>
              <div className="table-scroll"><table><thead><tr><th>步</th><th>结束时间</th><th>物理行程</th><th>位置偏差</th><th>耗时最长的记录</th><th>结果</th></tr></thead>
                <tbody>{stepAnalysis.map(s=><tr key={s.step}><td>{s.step}</td><td>{f2(s.ended)} s {s.cancelled?'· 截止':''}</td>
                  <td>{f2(s.groundMm,1)} mm</td><td>{s.positionError===null?'—':f2(s.positionError,1)+' mm'}</td>
                  <td>{s.dominant?s.dominant.tag+' '+f2(s.dominant.duration)+' s':'—'}</td><td className={s.failures.length?'bad':''}>{s.codes.join(' / ')||'—'}{s.collisions.length?' · 碰撞 '+s.collisions.length:''}</td></tr>)}</tbody></table></div>
              <div className="dialog-actions"><button onClick={()=>download('voss-auto-report.json',stepAnalysis)}>导出分析 JSON</button></div></>}
            <h3>Reference Approximation</h3><p>独立的 PDF 参考控制器使用相同虚拟硬件、物理和传感器。可运行完整路线或单动作测试。</p>
            <div className="dialog-actions"><select aria-label="参考测试" value={options.referenceCase} onChange={e=>setOptions(o=>({...o,referenceCase:e.target.value as ReferenceCase}))}>
              <option value="full">13 步参考路线</option><option value="forward">前进 1 ft</option><option value="reverse">倒车 0.5 ft</option>
              <option value="turn">右转 90°</option><option value="arc">10″ 连续圆弧</option><option value="invalidArc">7″ 非法半径</option>
            </select><button onClick={()=>startRun({mode:'diagnostic',source:'reference'})} disabled={!source||busy}>运行参考控制器</button>
            <button onClick={()=>{reset();setOptions(o=>({...o,source:'source',overrides:{}}))}}>恢复源程序执行</button></div>
          </>}
          {panel==='brain'&&<>
            <div className="wide-metrics"><Metric name="电池模型" value={options.profile.batteryVolts} unit="V"/><Metric name="仿真时间" value={f2(elapsed)} unit="s"/><Metric name="设备端口" value={source?.program.devices.length??14}/></div>
            <table><thead><tr><th>设备</th><th>端口</th><th>编码器</th><th>温度估计</th><th>负载</th><th>控制任务</th></tr></thead><tbody>{(source?.program.motors??motors).map(m=><tr key={m.name}><td>{m.name}</td><td>{m.port}</td><td>{f2(data?.motors[m.name]?.turns??0,3)}</td><td>{f2(data?.motors[m.name]?.temp??22,1)}%</td><td>{f2((data?.motors[m.name]?.load??0)*100,1)}%</td><td>{data?.motorOwners[m.name]??'—'}</td></tr>)}</tbody></table>
            <h3>Brain Screen 与控制台</h3><pre>{sim.current?.runtime.messages.slice(-18).map(s=>s.text).join('\n')||'运行程序后显示该项目输出。'}</pre>
          </>}
          {panel==='driver'&&<>
            <p>Axis3 控制前后，Axis1 控制转向。支持 WASD、方向键、下方虚拟轴和连接到浏览器的手柄。</p>
            <div className="dialog-actions"><button className="primary" disabled={busy||!ready} onClick={()=>startRun({mode:'driver',source:options.source==='reference'?'source':options.source})}><Gamepad2 size={17}/> 开始 Driver</button><button onClick={()=>{setPanel(undefined);setView('驾驶')}}>打开驾驶视角</button><button onClick={stop} disabled={!running&&phase!=='paused'}>停止 Driver</button></div>
            <div className="driver-fields">{(['Axis3','Axis1'] as const).map(a=><label key={a}>{a} <code>{virtual[a]}</code><input aria-label={a} type="range" min="-100" max="100" value={virtual[a]} onChange={e=>setVirtual(v=>({...v,[a]:Number(e.target.value)}))} onPointerUp={()=>setVirtual(v=>({...v,[a]:0}))} onPointerCancel={()=>setVirtual(v=>({...v,[a]:0}))}/></label>)}</div>
            <div className="dialog-actions">{Object.entries(keyButtons).map(([key,button])=><button key={key} className={held.includes(button)?'active':''} onPointerDown={e=>{e.currentTarget.setPointerCapture(e.pointerId);setHeld(v=>v.includes(button)?v:[...v,button])}} onPointerUp={()=>setHeld(v=>v.filter(x=>x!==button))} onPointerCancel={()=>setHeld(v=>v.filter(x=>x!==button))}>{button.slice(6)} <code>{key.toUpperCase()}</code></button>)}</div>
            <p>Down 宏状态 <code>{String(sim.current?.runtime.get('driverMacroBusy')??0)}</code></p>
          </>}
          {panel==='tune'&&<>
            <p>实验覆盖值仅在当前仿真变量赋值时生效。清空可恢复该工程自己的代码值。</p>
            <div className="form-grid">{Object.entries({pidKp:'Kp',pidKi:'Ki',pidKd:'Kd',pidCap:'总输出上限 %',pidMinOutput:'最小输出 %',pidHeadingKp:'航向 Kp',pidTol:'到位容差',pidDecelK:'Drive 预测系数',arcKh:'Arc 航向 K',arcCap:'Arc 上限 %',arcLat:'Arc 横向速度约束',arcDecel:'Arc 减速系数'}).map(([key,label])=><label key={key}>{label}<input type="number" step="any" placeholder="使用源码" value={options.overrides[key]??''} disabled={!canConfigure} onChange={e=>{
              const overrides={...options.overrides};if(e.target.value==='')delete overrides[key];else overrides[key]=Number(e.target.value)
              setOptions(o=>({...o,overrides,source:Object.keys(overrides).length?'experiment':'source'}))
            }}/></label>)}</div>
            <div className="dialog-actions"><button className="primary" onClick={()=>{setBottom('遥测');startRun({mode:'diagnostic',source:'experiment'})}} disabled={!ready||busy}>运行实验</button><button onClick={()=>{reset();setOptions(o=>({...o,overrides:{},source:'source'}))}}>清空实验参数</button></div>
            <h3>断点</h3><div className="dialog-actions"><input aria-label="Block ID" placeholder="Block ID" value={breakText} onChange={e=>setBreakText(e.target.value)}/><button onClick={nextBreak}>添加或移除</button></div><pre>{breakpoints.join('\n')||'未设置断点'}</pre>
          </>}
          {panel==='replays'&&<>
            <p>回放保存真实仿真帧和配置，可以拖动时间轴检查动作、故障和轨迹。</p>
            <div className="dialog-actions"><button className="primary" disabled={!result} onClick={()=>saveReplay()}>保存当前运行</button><button onClick={()=>fileInput(replayFile)}>打开回放 JSON</button></div>
            <div className="library">{library.map(r=><div key={r.id}><button onClick={()=>openReplay(r.replay)}><History size={17}/>{r.title}</button><ToolButton icon={ArrowDownToLine} title="导出此回放" onClick={()=>download('voss-replay.json',r.replay)}/></div>)}{!library.length&&<p className="muted">回放库为空。</p>}</div>
          </>}
          {panel==='compare'&&<>
            <p>为两个工程使用相同的起点、物理配置与控制模式，比较真实模拟结果。</p><div className="dialog-actions"><button className="primary" onClick={()=>fileInput(compareFile)}>导入对比工程</button><button disabled={!other||!!other.program.issues.length||!ready||busy} onClick={runPair}>运行对比诊断</button><button disabled={!overlay} onClick={()=>setOverlay(undefined)}>隐藏对比轨迹</button></div>
            {other&&source&&(()=>{const d=diffPrograms(source.program,other.program);return <div className="info-box"><b>{other.program.name}</b><div>新增 {d.added} · 删除 {d.removed} · 变更 {d.changed} · 设备 {d.devicesChanged?'有变化':'一致'}</div>{d.proceduresAdded.length>0&&<div>新增 My Blocks {d.proceduresAdded.join('、')}</div>}{other.program.issues.length>0&&<span className="bad">存在 {other.program.issues.length} 项兼容问题</span>}</div>})()}
            {comparison&&<><div className="wide-metrics"><Metric name={comparison.a.program} value={f2(comparison.a.duration)} unit="s"/><Metric name={comparison.b.program} value={f2(comparison.b.duration)} unit="s"/><Metric name="时差" value={f2(comparison.b.duration-comparison.a.duration)} unit="s"/><Metric name="B 碰撞" value={comparison.b.collisions.length}/></div><div className="dialog-actions"><button onClick={()=>openReplay(comparison.a)}>查看 A 回放 + B 轨迹</button><button onClick={()=>openReplay(comparison.b)}>查看 B 回放</button></div></>}
          </>}
          {panel==='calibrate'&&<>
            <p>拟合机构转数和用时。历史初值来自旧版实测，模型用时使用 <code>offset + turns / speed</code>，可查看原数据残差。</p>
            <div className="dialog-actions"><select aria-label="拟合机构" value={fitTarget} onChange={e=>{const t=e.target.value as 'lift'|'intake';setFitTarget(t);setMeasurements(v32.historical[t==='lift'?'liftTurns':'intakeTurns'].map(a=>a.join(',')).join('\n'));setFit(undefined)}}><option value="lift">升降机</option><option value="intake">Intake</option></select><button onClick={()=>fileInput(calibrationFile)}>导入实测 CSV</button></div>
            <label className="stack-label">数据列 · turns,seconds<textarea aria-label="拟合数据" rows={5} value={measurements} onChange={e=>{setMeasurements(e.target.value);setFit(undefined)}}/></label>
            <div className="dialog-actions"><button className="primary" onClick={fitMeasurements}>拟合速度</button><button disabled={!fit||!canConfigure} onClick={()=>{if(fit){const profile={...options.profile,[fitTarget==='lift'?'liftRps':'intakeRps']:fit.turnsPerS};setOpt('profile',profile);saveSettings(profile)}}}>保存速度至配置</button></div>
            {fit&&<div className="wide-metrics"><Metric name="速度" value={f2(fit.turnsPerS,4)} unit="turn/s"/><Metric name="截距" value={f2(fit.offsetS,4)} unit="s"/><Metric name="训练 RMSE" value={f2(fit.rmseS,4)} unit="s"/><Metric name="样本数" value={fit.count}/></div>}
            {fit&&<div className="table-scroll"><table aria-label="拟合残差"><thead><tr><th>转数</th><th>实测 s</th><th>拟合 s</th><th>残差 s</th></tr></thead><tbody>{fit.samples.map((row,i)=><tr key={i}><td>{f2(row.turns,3)}</td><td>{f2(row.seconds,4)}</td><td>{f2(row.predictedS,4)}</td><td>{f2(row.residualS,4)}</td></tr>)}</tbody></table></div>}
            <h3>待标定</h3><ul>{v32.uncalibrated.items.map(s=><li key={s}>{s}</li>)}</ul>
          </>}
          {panel==='batch'&&<>
            <p>在 Web Worker 中执行无渲染完整诊断。扰动以种子复现，范围为估计。</p>
            <div className="form-grid"><label>模拟次数<input type="number" min="1" max="500" value={batchCount} disabled={batchWorking} onChange={e=>setBatchCount(Math.min(500,Math.max(1,Number(e.target.value))))}/></label><label>起始随机种子<input type="number" value={options.seed} disabled={batchWorking} onChange={e=>setOptions(o=>({...o,seed:Number(e.target.value)>>>0}))}/></label></div>
            <p className="mono">±{variability.startMm} mm · ±{variability.headingDeg}° · ±{variability.batteryVolts} V · 牵引 ±{variability.traction} · 漂移 ±{variability.driftDegS}°/s</p>
            <div className="dialog-actions"><button className="primary" disabled={batchWorking||!source||!!source.program.issues.length} onClick={runBatch}>运行批量模拟</button>{batchWorking&&<button onClick={()=>{worker.current?.terminate();setBatchWorking(false)}}>取消</button>}<button disabled={!cmpStats||batchWorking||busy} onClick={openWorst}>回放最差场景</button><button disabled={!batchRows.length} onClick={()=>download('voss-batch.json',batchRows)}>导出结果</button></div>
            <progress value={batchRows.length} max={batchCount}/><p>{batchRows.length} / {batchCount}</p>
            {cmpStats&&<><div className="wide-metrics"><Metric name="平均" value={f2(cmpStats.mean)} unit="s"/><Metric name="中位" value={f2(cmpStats.median)} unit="s"/><Metric name="P95" value={f2(cmpStats.p95)} unit="s"/><Metric name="15 秒完成率" value={f2(cmpStats.completed*100,0)} unit="%"/><Metric name="无动作故障完成率" value={f2(cmpStats.success*100,0)} unit="%"/><Metric name="碰撞率" value={f2(cmpStats.collisionRate*100,0)} unit="%"/><Metric name="最差种子" value={cmpStats.worst.seed}/></div><pre>{JSON.stringify(cmpStats.failureReasons,null,2)}</pre></>}
          </>}
          {panel==='rules'&&<>
            <div className="info-box"><b>V5RC Override · 2.1</b><span>规则核对 · 2026-10-08 发布</span></div>
            <p>相对路线无计分。试验场景按已嵌入 Goal 的有色可见 Pin 上半部显示局部分数。Toggle 所有权、黄 Pin、Stack、Autonomous Bonus 和胜点需要完整规则与接触验证。</p>
            <p>R10 的总额定上限为 88 W。R11 的子系统上限为 55 W。每只实机电机需确认 SKU。虚拟负载估计采用单独的运行模型。</p>
            <div className="dialog-actions"><a href="https://manuals.vex.com/v5/override/v2.1/game/" target="_blank" rel="noreferrer">官方计分规则</a><a href="https://manuals.vex.com/v5/override/v2.1/appendix-a/" target="_blank" rel="noreferrer">官方场地规格</a></div>
          </>}
          {panel==='settings'&&<>
            <div className="form-grid"><label>画质<select value={quality} onChange={e=>setQuality(e.target.value as typeof quality)}>{['低','中','高'].map(q=><option key={q}>{q}</option>)}</select></label>
              <label>模拟速度<select value={speed} onChange={e=>setSpeed(+e.target.value)}>{[.25,.5,1,2,4].map(s=><option key={s} value={s}>{s}×</option>)}</select></label>
              <label>3D 视口高度<input type="range" min="310" max="820" value={sceneSize} onChange={e=>setSceneSize(+e.target.value)}/></label></div>
            <div className="dialog-actions"><button className="primary" onClick={()=>saveSettings()}>保存设置</button><button onClick={()=>setHideInspector(v=>!v)}>显示或隐藏检查器</button></div>
            <p>配置与回放保存在当前 localhost 源的 IndexedDB 中。导出 JSON 可跨浏览器迁移。</p>
          </>}
          {panel==='help'&&<>
            <ol><li>选择 15 秒竞赛或完整诊断，然后点击「运行」。</li><li>通过下方时间轴、遥测、任务和控制台检查运行结果。</li><li>在「场地设置」中使用「从俯视图选择」，直接点击场地设置起点。按 Alt 点击两点可测量。</li><li>使用导入中心加载新版 .v5blocks，并查看兼容性结果。</li><li>运行完成后保存回放，或在分析菜单中进行比较和批量测试。</li></ol>
            <p><kbd>Space</kbd> 暂停或继续运行。<kbd>Esc</kbd> 关闭面板或退出全屏场地。</p>
            <p>物理、机构和碰撞结果属于模型估计。真实比赛起点和场地设置需要实测确认。</p>
          </>}
        </div>
      </section>
    </div>}
  </div>
}

createRoot(document.getElementById('root')!).render(<App/>)
