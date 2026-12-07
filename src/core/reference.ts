import type { Block, Program, Scalar } from './blocks'
import { arcLimit, clamp, DEG, legalRadius, motors, v32 } from './model'
import type { Hardware } from './plant'

type Motion = 'drive' | 'turn' | 'arc' | 'lift' | 'intake'
type Action = { type: Motion; target: number }
export type ReferenceCase = 'full' | 'forward' | 'reverse' | 'turn' | 'arc' | 'invalidArc'
const act = (type: Motion, target: number): Action => ({ type, target })
const full: Action[][][] = [
  [[act('arc',254),act('lift',2),act('intake',1)]],
  [[act('lift',1)]],
  [[act('drive',-152.4),act('intake',-.2)]],
  [[act('turn',-60),act('lift',0)]],
  [[act('drive',426.72),act('intake',4)],[act('lift',3)]],
  [[act('turn',125)]],
  [[act('drive',435.28),act('lift',2)]],
  [[act('drive',-204.8),act('intake',-.2)]],
  [[act('turn',-43.5),act('lift',0)]],
  [[act('drive',587.68),act('intake',4)],[act('lift',4)]],
  [[act('turn',120)]],
  [[act('drive',304.8)]],
  [[act('drive',-204.8),act('intake',-.2)]],
]
const bench: Record<Exclude<ReferenceCase, 'full'>,Action> = {
  forward:act('drive',304.8),reverse:act('drive',-152.4),turn:act('turn',90),arc:act('arc',254),invalidArc:act('arc',177.8),
}
const serial = (list: Block[])=>{
  for(let i=0;i<list.length-1;i++)list[i].next=list[i+1]
  return list[0]
}
export function referenceProgram(origin: Program, selected: ReferenceCase): Program {
  const variables=Object.fromEntries('routeTarget arcBusy arcResult arcTotal arcS arcHd arcSeg arcCorr pidBusy pidMode pidTravel error pidKp pidKd derivative pidTrim elevatorTarget elevatorState intakeRequest'.split(' ').map(s=>[s,s]))
  const actions=selected==='full'?full:[[[bench[selected]]]]
  const events: Block[]=[]
  const procedures: Program['procedures']=Object.create(null)
  let number=0
  const block=(type:string,field:Block['field']={},mutation:Block['mutation']={}): Block=>({
    id:'reference:'+ ++number,type,field,mutation,fieldId:{},value:{},statement:{},disabled:false,
  })
  const route=block('v5_events_when_autonomous')
  const lead=actions.map((step,i)=>{
    const id='reference-step-'+(i+1)
    const steps=step.map((actions,j)=>{
      const motion=(a:Action)=>block('ref_action',{motion:a.type,target:String(a.target)})
      if(actions.length===1)return motion(actions[0])
      const topic='reference-group-'+i+'-'+j
      for(const a of actions){
        const e=block('v5_events_when_broadcasted',{BROADCAST_OPTION:topic,RESOURCE:a.type==='lift'?'Lift':a.type==='intake'?'Intake':'Drive'})
        e.next=motion(a);events.push(e)
      }
      return block('v5_events_broadcast',{BROADCAST_OPTION:topic,andwait_mutator:'true'})
    })
    const name=selected==='full'?String(v32.route.steps[i][0]):'Reference · '+selected
    procedures[id]={id,name,args:[],body:serial(steps)}
    return block('procedures_call',{}, {proceduredefid:id,proccode:name,argumentids:'[]'})
  })
  route.next=serial(lead)
  return {...origin,name:'V32 · Reference Approximation'+(selected==='full'?'':' · '+selected),motors,kind:'blocks',
    format:'PDF Reference',version:'0.1',events:[route,...events],procedures,variables,route,issues:[],counts:{active:number,disabled:0,supported:number},fingerprints:{},
  }
}

type Context = {
  hw:Hardware; now:()=>number; get:(name:string)=>Scalar; set:(name:string,value:Scalar)=>void; crazy:boolean;
}
type Step = Generator<number,{ tag:string; goal:number; error:number; code:number },void>
const motionMotors=['PIDLeft2','PIDLeft10','PIDRight11','PIDRight17']
function sides(hw:Hardware,left:number,right:number) {
  for(const [i,name] of motionMotors.entries()){
    const m=hw.motor(name), s=i<2?-left:right
    m.setVelocity(Math.abs(clamp(s,-100,100)));m.brake='brake'
    if(s)m.spin(Math.sign(s));else m.finish()
  }
}
function travel(c:Context,start:ReturnType<Hardware['encoderSides']>){
  const n=c.hw.encoderSides()
  return (n.left+n.right-start.left-start.right)*v32.hardware.controllerMmPerTurn.value/2
}
function mismatched(hw:Hardware) {
  return Math.abs(hw.motor('PIDLeft2').position-hw.motor('PIDLeft10').position)>.12||
    Math.abs(hw.motor('PIDRight11').position-hw.motor('PIDRight17').position)>.12
}
const yaw=(c:Context)=>c.hw.rotation(c.now())
const cfg=(c:Context)=>c.crazy?v32.reference.crazy:v32.reference.normal
const period=(c:Context)=>cfg(c).waitS+v32.reference.assumedLoopOverheadS
function *drive(c:Context,goal:number):Step {
  const p=v32.reference.drive, params=cfg(c), dt=period(c)
  const start=c.now(), enc=c.hw.encoderSides(), abs=Math.abs(goal), cap=goal<0?Math.min(p.reverseCap,params.driveCap):params.driveCap
  let prev=0,stable=0,error=goal,checkTime=start,checkPosition=0,code=-1
  const tol=abs<p.shortMm?p.shortToleranceMm:p.toleranceMm
  c.set('pidBusy',1);c.set('pidMode',1)
  c.set('pidKp',params.driveKp);c.set('pidKd',p.kd)
  try {
    while(c.now()-start<p.timeoutS){
      const pos=travel(c,enc),speed=(pos-prev)/dt
      prev=pos;error=goal-pos
      c.set('pidTravel',pos);c.set('error',error);c.set('derivative',-speed*Math.sign(error))
      if(mismatched(c.hw)){code=-6;break}
      if(c.now()-checkTime>=p.stallWindowS){
        if(Math.abs(pos-checkPosition)<p.stallMm&&Math.abs(error)>tol){code=-5;break}
        checkTime=c.now();checkPosition=pos
      }
      if(Math.abs(error)<=tol){
        sides(c.hw,0,0)
        stable=Math.abs(speed)<p.speedToleranceMmS?stable+dt:0
        if(stable>=p.settleS){code=1;break}
      }else{
        stable=0
        const raw=params.driveKp*Math.abs(error)-p.kd*speed*Math.sign(error)
        const predicted=Math.sqrt(Math.abs(error)*cap*params.driveDecel)
        const accelerated=Math.min(Math.max(raw,predicted),Math.abs(speed)/15+30)
        const output=clamp(accelerated,abs<p.shortMm?p.shortMinimum:p.minimum,cap)
        const maxTrim=Math.min(10,.35*output)
        const trim=clamp(p.headingKp*(Number(c.get('routeTarget'))-yaw(c)),-maxTrim,maxTrim)
        c.set('pidTrim',trim)
        const sign=Math.sign(error)
        sides(c.hw,sign*output+trim,sign*output-trim)
      }
      yield dt
    }
  }finally{sides(c.hw,0,0);c.set('pidBusy',0)}
  return {tag:'DR',goal,error,code}
}
function *turn(c:Context,goal:number,updateRoute=true):Step {
  const p=v32.reference.turn, dt=period(c), start=c.now()
  const target=Number(c.get('routeTarget'))+(updateRoute?goal:0)
  c.set('routeTarget',target);c.set('pidBusy',1);c.set('pidMode',0)
  c.set('pidKp',p.kp);c.set('pidKd',p.kd)
  let error=target-yaw(c),previous=yaw(c),filter=0,stable=0,good=0,code=-1
  try{
    while(c.now()-start<p.timeoutS){
      const heading=yaw(c),rate=(heading-previous)/dt;previous=heading
      error=target-heading
      filter+=dt/(p.filterS+dt)*(rate-filter)
      c.set('error',error);c.set('derivative',-filter);c.set('pidTravel',0)
      if(Math.abs(error)<=p.toleranceDeg){
        sides(c.hw,0,0)
        good=Math.abs(rate)<p.angularToleranceDegS?good+1:0
        stable=good>=2?stable+dt:0
        if(stable>=p.settleS){code=1;break}
      }else{
        stable=0;good=0
        const cap=Math.abs(error)<p.nearDeg?cfg(c).turnNearCap:p.cap
        const output=Math.sign(error)*clamp(Math.abs(p.kp*error-p.kd*filter),p.minimum,cap)
        sides(c.hw,output,-output)
      }
      yield dt
    }
  }finally{sides(c.hw,0,0);c.set('pidBusy',0)}
  return {tag:'TN',goal,error,code}
}
function *arc(c:Context,radius:number):Step {
  if(!legalRadius(radius))return {tag:'AR',goal:radius,error:0,code:-4}
  const arcLength=radius*Math.PI/2
  const total=24+arcLength+278.32, initial=Number(c.get('routeTarget'))
  const p=v32.reference.arc, params=cfg(c), dt=period(c)
  const start=c.now(), enc=c.hw.encoderSides()
  let prev=0,stable=0,error=total,code=-1
  c.set('arcBusy',1);c.set('arcTotal',total);c.set('arcResult',0)
  try{
    while(c.now()-start<2+total/120){
      const position=travel(c,enc), velocity=(position-prev)/dt
      prev=position;error=total-position
      const seg=position<24?1:position<24+arcLength?2:3
      const turnDistance=clamp(position-24,0,arcLength)
      const heading=initial+turnDistance/radius/DEG
      c.set('arcS',position);c.set('arcSeg',seg);c.set('arcHd',heading)
      if(mismatched(c.hw)){code=-6;break}
      if(Math.abs(error)<p.toleranceMm){
        sides(c.hw,0,0)
        stable=Math.abs(velocity)<p.speedToleranceMmS?stable+dt:0
        if(stable>=p.settleS){code=1;break}
      }else{
        const transition=seg===1?clamp((p.blendMm-(24-position))/p.blendMm,0,1):
          seg===2?clamp((24+arcLength-position)/p.blendMm,0,1):0
        const curving=seg!==3
        const speedLimit=curving?arcLimit(radius,c.crazy):params.arcCap
        const speed=Math.sign(error)*Math.min(55,params.arcCap,speedLimit,Math.sqrt(params.arcDecel*Math.abs(error)))
        const feed=speed*transition/radius*v32.hardware.arcTrackMm.value/2
        const trim=clamp(p.headingKp*(heading-yaw(c)),-p.trimLimit,p.trimLimit)
        c.set('arcCorr',trim);c.set('pidTrim',trim)
        const l=speed+feed+trim,r=speed-feed-trim, scale=Math.min(1,params.arcCap/Math.max(1,Math.abs(l),Math.abs(r)))
        sides(c.hw,l*scale,r*scale)
      }
      yield dt
    }
  }finally{sides(c.hw,0,0);c.set('arcBusy',0)}
  c.set('routeTarget',initial+90)
  if(code===1&&Math.abs(initial+90-yaw(c))>v32.reference.turn.toleranceDeg){
    const correction=yield* turn(c,initial+90-yaw(c),false)
    if(correction.code!==1)code=-8
  }
  c.set('arcResult',code)
  return {tag:'AR',goal:total,error,code}
}
function *lift(c:Context,level:number):Step {
  const p=v32.mechanisms, levels=p.liftLevels as Record<string,number>
  if(!Object.hasOwn(levels,level))return {tag:'LF',goal:level,error:0,code:-4}
  const target=levels[level], a=c.hw.motor('Motor4'), b=c.hw.motor('Motor9'), start=c.now()
  c.set('elevatorTarget',target)
  for(const [motor,t] of [[a,target],[b,-target]] as const){
    motor.brake='hold';motor.setVelocity(100);motor.timeoutS=2.7;motor.spinFor(1,t-motor.position,start)
  }
  let code=2
  while(!a.isDone()||!b.isDone()){
    if(c.now()-start>2.7||Math.abs(a.position+b.position)>p.liftSyncTurns){code=-2;break}
    yield .025
  }
  if(Math.abs(target-a.position)>p.liftToleranceTurns||Math.abs(target+b.position)>p.liftToleranceTurns)code=-2
  a.finish();b.finish()
  if(level===0&&code===2){
    if(!c.hw.bumper){
      a.setVelocity(p.bumperSeekPct);b.setVelocity(p.bumperSeekPct);a.spin(-1);b.spin(1)
      const seek=c.now()
      while(!c.hw.bumper && c.now()-seek < p.bumperSeekS)yield .01
      a.finish();b.finish()
    }
    if(c.hw.bumper){
      yield p.bumperDebounceS
      if(c.hw.bumper){a.setPosition(0);b.setPosition(0)}
      else code=-2
    }else code=-2
  }
  c.set('elevatorState',code)
  return {tag:'LF',goal:target,error:target-(a.position-b.position)/2,code}
}
function *intake(c:Context,goal:number):Step {
  const p=v32.mechanisms, m=c.hw.motor('Motor3'), start=c.now(), pos=m.position
  if(Math.abs(goal)>p.maxIntakeTurns)return {tag:'IN',goal,error:0,code:-4}
  const pct=goal<0?p.intakeOutPct:p.intakeInPct
  m.setVelocity(pct);m.brake='hold';m.timeoutS=1+Math.abs(goal)*1.2*100/pct;m.spinFor(1,goal,start)
  while(!m.isDone()){
    if(goal<0&&c.hw.intakeReverseAt!==undefined&&m.turns<=c.hw.intakeReverseAt-c.hw.profile.ratchetTurns+1e-6) break
    yield .025
  }
  m.finish()
  const error=goal-(m.position-pos), code=Math.abs(error)<=.09?2:-2
  c.set('intakeRequest',code)
  return {tag:'IN',goal,error,code}
}
export function perform(c:Context,type:Motion,goal:number):Step {
  return {drive,turn,arc,lift,intake}[type](c,goal)
}
