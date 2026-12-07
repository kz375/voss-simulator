import * as T from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { intakeGeometry } from '../core/collision'
import type { Profile } from '../core/model'
import { block, compact, material, meters as m, place, scenePoint as point } from './fieldScene'

type Position = [x: number, y: number, z: number]
type Finish = ReturnType<typeof finishes>

function finishes() {
  return {
    alloy: new T.MeshPhysicalMaterial({ color:0xc3c6c5, metalness:.74, roughness:.36, anisotropy:.3 }),
    cutEdge: material(0x939a9d,.66,.42),
    hardware: material(0xb6b9b7,.82,.31),
    housing: material(0x292a2b,.05,.59),
    recess: material(0x111415,0,.76),
    cable: material(0x1d201f,0,.61),
    rubber: material(0x222625,0,.84),
    roller: material(0x9b9c93,0,.76),
    guide: material(0xe4e4da,.04,.48),
    gear: material(0x345e4b,.09,.61),
    chain: material(0x525653,.6,.5),
    port: material(0x8e292a,.06,.55),
    elastic: material(0xd4c78f,0,.65),
  }
}

function round(w: number, l: number, h: number, at: Position, mat: T.Material, parent: T.Object3D, radius = 2) {
  const geometry = new RoundedBoxGeometry(m(w), m(h), m(l), 2, m(Math.min(radius, w/4, h/4, l/4)))
  return place(geometry, mat, parent, ...at)
}

function cylinder(radius: number, depth: number, at: Position, mat: T.Material, parent: T.Object3D, sides = 20) {
  return place(new T.CylinderGeometry(m(radius), m(radius), m(depth), sides), mat, parent, ...at)
}

function ring(inner: number, outer: number, depth: number, at: Position, mat: T.Material, parent: T.Object3D) {
  const outline = new T.Shape().absarc(0,0,m(outer),0,Math.PI*2,false)
  outline.holes.push(new T.Path().absarc(0,0,m(inner),0,Math.PI*2,true))
  const geometry = new T.ExtrudeGeometry(outline,{ depth:m(depth), bevelEnabled:false, curveSegments:16 })
  geometry.translate(0,0,-m(depth)/2)
  geometry.rotateX(-Math.PI/2)
  return place(geometry, mat, parent, ...at)
}

function fastener(at: Position, finish: Finish, parent: T.Object3D, direction = new T.Vector3(0,1,0)) {
  const head = new T.Group()
  head.position.copy(point(...at))
  head.quaternion.setFromUnitVectors(new T.Vector3(0,1,0), direction)
  parent.add(head)
  cylinder(3.3,1.8,[0,0,0],finish.hardware,head,12)
  cylinder(1.5,.2,[0,0,1],finish.recess,head,6)
}

function perforatedStrip(length: number, width: number, thickness = 1.65) {
  const a=m(Math.max(.1,length))/2, b=m(Math.max(.1,width))/2, c=Math.min(.00065,a/2,b/2)
  const outline = new T.Shape().moveTo(-a+c,-b)
  outline.lineTo(a-c,-b).lineTo(a,-b+c).lineTo(a,b-c).lineTo(a-c,b)
    .lineTo(-a+c,b).lineTo(-a,b-c).lineTo(-a,-b+c).closePath()
  const columns=Math.max(0,Math.floor(length/12.7)), rows=Math.max(0,Math.floor(width/12.7))
  for (let i=0;i<columns;i++) for (let j=0;j<rows;j++) {
    const x=m((i-(columns-1)/2)*12.7), y=m((j-(rows-1)/2)*12.7), r=.00215
    const punch=new T.Path().moveTo(x-r,y-r).lineTo(x-r,y+r).lineTo(x+r,y+r).lineTo(x+r,y-r)
    outline.holes.push(punch.closePath())
  }
  const geometry = new T.ExtrudeGeometry(outline,{ depth:m(thickness), bevelEnabled:false })
  geometry.translate(0,0,-m(thickness)/2)
  return geometry
}

function channel(length: number, width: number, at: Position, finish: Finish, parent: T.Object3D, flange = 12.7) {
  const rail = new T.Group()
  rail.position.copy(point(...at))
  place(perforatedStrip(length,width),finish.alloy,rail)
  if (flange) for (const side of [-1,1]) {
    place(perforatedStrip(length,flange),finish.alloy,rail,0,-flange/2,side*(width/2-.8)).rotation.x=Math.PI/2
  }
  parent.add(rail)
  return rail
}

function brace(a: Position, b: Position, width: number, finish: Finish, parent: T.Object3D, face: T.Vector3) {
  const start=point(...a), end=point(...b), center=start.clone().lerp(end,.5)
  const axis=end.sub(start).normalize()
  const transverse=new T.Vector3().crossVectors(face,axis).normalize()
  const length=Math.hypot(b[0]-a[0],b[1]-a[1],b[2]-a[2])
  const part=channel(length,width,[center.x*1000,-center.z*1000,center.y*1000],finish,parent,0)
  const normal=new T.Vector3().crossVectors(axis,transverse)
  part.setRotationFromMatrix(new T.Matrix4().makeBasis(axis,transverse,normal))
}

function lead(points: Position[], radius: number, mat: T.Material, parent: T.Object3D) {
  const path = new T.CatmullRomCurve3(points.map(position=>point(...position)))
  place(new T.TubeGeometry(path,points.length*5,m(radius),6,false),mat,parent)
}

function sprocket(teeth: number, radius: number, thickness: number, at: Position, finish: Finish, parent: T.Object3D) {
  const tooth = new T.Shape()
  for (let i=0;i<teeth*4;i++) {
    const angle=i*Math.PI*2/(teeth*4)
    const r=m(i%4===1||i%4===2 ? radius : radius-Math.min(1.9,radius*.2))
    if (i===0) tooth.moveTo(r,0)
    else tooth.lineTo(r*Math.cos(angle),r*Math.sin(angle))
  }
  tooth.closePath()
  const geometry = new T.ExtrudeGeometry(tooth,{ depth:m(thickness), bevelEnabled:false })
  geometry.translate(0,0,-m(thickness)/2)
  geometry.rotateX(-Math.PI/2)
  return place(geometry,finish.gear,parent,...at)
}

function shaftBetween(x1: number, x2: number, y: number, z: number, mat: T.Material, parent: T.Object3D, radius = 2.5) {
  cylinder(radius,Math.abs(x2-x1),[(x1+x2)/2,y,z],mat,parent,12).rotation.z=Math.PI/2
}

function motor(at: Position, rotation: number, finish: Finish, parent: T.Object3D) {
  const assembly=new T.Group()
  assembly.position.copy(point(...at))
  assembly.rotation.y=rotation
  parent.add(assembly)
  round(38,54,33,[0,0,0],finish.housing,assembly,2.8)
  round(36,52,4,[0,0,16],finish.housing,assembly)
  for (let i=0;i<8;i++) block(1.15,21,.45,(i-3.5)*2.5,-2,18.15,finish.recess,assembly)
  for (const x of [-14,14]) for (const y of [-22,22]) fastener([x,y,18.4],finish,assembly)
  block(10,3,7,0,-27,-1,finish.port,assembly)
  block(6,1.5,3,0,-29,-1,finish.recess,assembly)
  cylinder(5,5,[0,28,0],finish.hardware,assembly,12).rotation.x=Math.PI/2
}

function paintedLabel(draw: (ctx: CanvasRenderingContext2D) => void) {
  const canvas=document.createElement('canvas')
  canvas.width=512
  canvas.height=256
  const ctx=canvas.getContext('2d')!
  draw(ctx)
  const map=new T.CanvasTexture(canvas)
  map.colorSpace=T.SRGBColorSpace
  map.anisotropy=8
  return new T.MeshStandardMaterial({map,roughness:.53})
}

function teamPlate(finish: Finish, parent: T.Object3D, width: number, length: number) {
  const ink=paintedLabel(ctx=>{
    ctx.fillStyle='#a92b23';ctx.fillRect(0,0,512,256)
    ctx.strokeStyle='#c75747';ctx.lineWidth=4;ctx.strokeRect(12,12,488,232)
    ctx.fillStyle='#f3f0e4';ctx.font='700 135px Arial, sans-serif'
    ctx.textAlign='center';ctx.textBaseline='middle'
    ctx.fillText('99621W',256,134,450)
  })
  const plate=material(0x9f2b25,.07,.49)
  for (const side of [-1,1]) {
    const x=side*(width*.30+22), y=-length*.048, z=254
    round(3.5,118,57,[x,y,z],plate,parent,1.3)
    place(new T.PlaneGeometry(.115,.054),ink,parent,x+side*1.9,y,z).rotation.y=side*Math.PI/2
    for (const boltY of [-48,48]) fastener([x+side*2,y+boltY,z+20],finish,parent,new T.Vector3(side,0,0))
    const mastY=length*.21-32
    brace([x,y-47,z+20],[side*width*.30,mastY,z+20],15,finish,parent,new T.Vector3(0,1,0))
    brace([x,y+37,z-20],[side*width*.30,mastY,z-41],12.7,finish,parent,new T.Vector3(side,0,0))
  }
}

function brainAndBattery(w: number, l: number, finish: Finish, parent: T.Object3D) {
  const brainX=w*.125, brainY=-l*.197
  round(94,88,27,[brainX,brainY,90],finish.housing,parent,4)
  const screen=paintedLabel(ctx=>{
    ctx.fillStyle='#12191e';ctx.fillRect(0,0,512,256)
    ctx.fillStyle='#26363c';ctx.fillRect(12,12,488,232)
    ctx.fillStyle='#18262d';ctx.fillRect(24,24,464,208)
    ctx.fillStyle='#86a6ab';ctx.font='600 41px sans-serif';ctx.fillText('V5',44,78)
    ctx.fillStyle='#668780'
    for (let i=0;i<3;i++) ctx.fillRect(46,112+i*33,220-i*26,6)
  })
  place(new T.PlaneGeometry(.069,.045).rotateX(-Math.PI/2),screen,parent,brainX,brainY+5,104)
  for (let i=0;i<8;i++) {
    const x=brainX+(i-3.5)*9.5
    block(6.5,2,6,x,brainY-44,92,i<4?finish.port:finish.recess,parent)
  }
  const batteryX=-w*.128, batteryY=-l*.18
  round(61,115,33,[batteryX,batteryY,88],finish.housing,parent,4)
  round(42,65,.75,[batteryX,batteryY,105],finish.cutEdge,parent,.25)
  for (const y of [batteryY-34,batteryY+37]) round(63,7,37,[batteryX,y,88],finish.rubber,parent,2)
  lead([[batteryX,batteryY-57,92],[batteryX+13,batteryY-77,84],[brainX-26,brainY-66,78],[brainX-24,brainY-44,92]],2.1,finish.cable,parent)
}

function driveWheel(radius: number, side: number, driven: boolean, finish: Finish) {
  const wheel=new T.Group()
  cylinder(radius*.81,26,[0,0,0],finish.rubber,wheel,28).rotation.z=Math.PI/2
  cylinder(radius*.41,30,[0,0,0],finish.housing,wheel).rotation.z=Math.PI/2
  cylinder(7.4,33,[0,0,0],finish.hardware,wheel,12).rotation.z=Math.PI/2
  if (driven) sprocket(60,radius*.88,4.5,[-side*16,0,0],finish,wheel).rotation.z=Math.PI/2
  const r=radius*.126, half=radius*.20
  const profile=[[0,-half],[r*.61,-half],[r*.87,-half*.78],[r,-half*.36],[r,half*.36],[r*.87,half*.78],[r*.61,half],[0,half]]
  const geometry=new T.LatheGeometry(profile.map(([x,y])=>new T.Vector2(m(x),m(y))),12)
  for (const row of [-1,1]) for (let i=0;i<10;i++) {
    const angle=(i+(row===1?.5:0))*Math.PI/5
    const center=radius-r
    const roller=place(geometry,finish.roller,wheel,row*8.2,Math.sin(angle)*center,Math.cos(angle)*center)
    roller.rotation.x=Math.PI/2-angle
  }
  return compact(wheel)
}

function guideWheel(finish: Finish) {
  const wheel = new T.Group()
  ring(15.6,21,7,[0,0,0],finish.guide,wheel)
  cylinder(7.3,8.5,[0,0,0],finish.guide,wheel)
  cylinder(3.6,12,[0,0,0],finish.hardware,wheel,12)
  for (let i=0;i<6;i++) {
    const angle=i*Math.PI/3
    const spoke=round(3.5,13,6,[11.6*Math.sin(angle),11.6*Math.cos(angle),0],finish.guide,wheel,1)
    spoke.rotation.y=-angle
  }
  return compact(wheel)
}

function chainRun(x: number, y1: number, y2: number, z: number, finish: Finish, parent: T.Object3D) {
  if (y2<=y1) return
  const center=(y1+y2)/2, pitch=6.3, count=Math.max(1,Math.round((y2-y1)/pitch))
  round(6,y2-y1+5,7,[x,center,z],finish.recess,parent,2.5)
  for (let i=0;i<=count;i++) {
    const y=y1+(y2-y1)*i/count
    block(i%2?6.5:7.8,4.8,7.5,x,y,z,finish.chain,parent)
    block(1.3,2.4,7.8,x,y,z,finish.hardware,parent)
  }
}

export function robotModel(profile: Profile) {
  const robot=new T.Group(), frame=new T.Group(), carriage=new T.Group(), marker=new T.Group()
  const finish=finishes()
  const {lengthMm:l,widthMm:w,wheelbaseMm:axle,physicalTrackMm:track,wheelDiameterMm}=profile
  const mastY=l*.21, mastX=w*.30, wheelRadius=wheelDiameterMm/2
  const frameZ=wheelRadius+2
  const wheels: T.Group[]=[]
  const supportWheels: T.Group[]=[]
  const intake: { wheel: T.Group; side: number }[]=[]

  for (const side of [-1,1]) {
    const sideX=side*(w/2-5)
    channel(l*.96,38.1,[sideX,0,frameZ],finish,frame).rotation.y=-side*Math.PI/2
    channel(l*.65,25.4,[side*w*.21,-l*.05,frameZ+3],finish,frame).rotation.y=-side*Math.PI/2
    brace([sideX,l*.477,frameZ],[side*w*.32,l*.442,frameZ],25.4,finish,frame,new T.Vector3(0,1,0))
    brace([side*w*.32,l*.442,frameZ],[side*w*.21,l*.265,frameZ],25.4,finish,frame,new T.Vector3(0,1,0))
    for (const y of [-l*.22,-l*.025,l*.20]) {
      fastener([sideX+side*1.7,y,frameZ+8],finish,frame,new T.Vector3(side,0,0))
    }
  }
  channel(w-12,38.1,[0,-l*.476,frameZ],finish,frame).rotation.y=Math.PI
  for (const y of [-l*.31,-l*.08,l*.27]) {
    channel(w*.78,25.4,[0,y,frameZ+6],finish,frame).rotation.x=-Math.PI/2
  }
  round(w*.54,l*.39,2,[0,-l*.14,frameZ-2],finish.recess,frame,1)
  brainAndBattery(w,l,finish,frame)

  for (const side of [-1,1]) {
    const x=side*track/2
    for (const y of [axle/2,-axle/2]) {
      const wheel=driveWheel(wheelRadius,side,true,finish)
      wheel.position.copy(point(x,y,wheelRadius))
      wheels.push(wheel)
      const motorY=y-Math.sign(y)*wheelRadius*.93
      motor([x-side*38,motorY,frameZ+20],side*Math.PI/2,finish,frame)
      sprocket(36,wheelRadius*.57,4,[x-side*17,motorY,frameZ+14],finish,frame).rotation.z=Math.PI/2
      shaftBetween(x-side*18,x-side*34,motorY,frameZ+14,finish.hardware,frame)
      lead([[x-side*53,motorY,frameZ+21],[x-side*62,motorY-14,frameZ+16],[side*w*.22,motorY-26,frameZ+9],[side*w*.17,-l*.08,frameZ+10]],1.45,finish.cable,frame)
    }
    const support=driveWheel(wheelRadius*.96,side,false,finish)
    support.position.copy(point(x,axle*.12,wheelRadius*.96+1.2))
    supportWheels.push(support)
    shaftBetween(x-side*28,x+side*14,axle*.12,wheelRadius*.96+1.2,finish.hardware,frame)
  }

  const mastBottom=62, mastTop=468
  for (const side of [-1,1]) {
    const x=side*mastX, z=(mastTop+mastBottom)/2
    for (const y of [mastY,mastY-32]) {
      channel(mastTop-mastBottom,38.1,[x,y,z],finish,frame,15).rotation.z=Math.PI/2
      for (const boltZ of [mastBottom+9,mastBottom+77,242,390,mastTop-14]) {
        fastener([x+side*10,y-1.5,boltZ],finish,frame,new T.Vector3(0,0,1))
      }
    }
    channel(188,25.4,[x-side*11,mastY+11,155],finish,carriage,8).rotation.z=Math.PI/2
    round(7,12,208,[x-side*15,mastY+18,154],finish.cutEdge,carriage,1)
    brace([x,mastY-19,215],[side*w*.38,-l*.31,frameZ+18],25.4,finish,frame,new T.Vector3(side,0,0))
    brace([x,mastY+9,126],[side*w*.38,l*.35,frameZ+11],25.4,finish,frame,new T.Vector3(side,0,0))
    motor([x+side*13,mastY-65,165],side*Math.PI/2,finish,frame)
    motor([x-side*24,mastY-51,327],-side*Math.PI/2,finish,frame)
    for(const z of [141,321,412]) {
      sprocket(z===141?36:24,z===141?23:14,5,[x-side*21,mastY-34,z],finish,frame).rotation.z=Math.PI/2
      shaftBetween(x-side*28,x+side*6,mastY-34,z,finish.hardware,frame)
    }
    lead([[x-side*21,mastY-41,145],[x-side*19,mastY-44,234],[x-side*21,mastY-45,355],[x-side*21,mastY-41,412]],1.8,finish.chain,frame)
    lead([[x+side*10,mastY-59,160],[x+side*17,mastY-83,114],[x-side*21,mastY-97,94],[side*w*.15,-l*.26,94]],2.1,finish.cable,frame)
    lead([[x-side*22,mastY-78,331],[x-side*58,mastY-69,299],[x-side*53,mastY-53,240],[x-side*15,mastY-43,203]],2.1,finish.cable,frame)
    lead([[x-6,mastY-10,323],[x+10,mastY+9,285],[x+11,mastY+12,253],[x-8,mastY-10,323]],1.6,finish.elastic,frame)
  }
  for (const z of [128,172,216,442]) {
    shaftBetween(-mastX-13,mastX+13,mastY-23,z,finish.hardware,frame,3.65)
  }
  channel(w*.68,25.4,[0,mastY-16,mastTop-9],finish,frame)
  channel(w*.58,25.4,[0,mastY-9,273],finish,frame,8)
  teamPlate(finish,frame,w,l)

  const {tipY:tip,rootY:base,armX}=intakeGeometry(profile)
  channel(w*.57,25.4,[0,base+7,84],finish,carriage)
  motor([armX,base-8,104],Math.PI/2,finish,carriage)
  for (const side of [-1,1]) {
    const x=side*armX
    channel(tip-base+12,25.4,[x,(tip+base)/2,63],finish,carriage,7).rotation.y=Math.PI/2
    for (const z of [54,85]) {
      for (const lane of [-1,1]) chainRun(x+lane*10,base+6,tip-3,z,finish,carriage)
      sprocket(20,15,6,[x,base,z],finish,carriage)
      cylinder(15.4,8,[x,tip,z],finish.recess,carriage)
      const wheel=guideWheel(finish)
      wheel.position.copy(point(x,tip,z+6))
      intake.push({wheel,side})
    }
    cylinder(3,55,[x,tip,71],finish.hardware,carriage,12)
    lead([[x-12,base-13,99],[x-20,base+14,82],[x-17,base+29,51],[x+3,base+19,46]],1.7,finish.cable,carriage)
    lead([[x-12,base+8,64],[x+7,base+29,56],[x+11,base+23,48],[x-12,base+8,64]],1.45,finish.elastic,carriage)
  }
  round(25,16,9,[0,base-10,47],finish.housing,frame)
  const lift=compact(carriage)
  lift.add(...intake.map(item=>item.wheel))
  robot.add(compact(frame),lift,...wheels,...supportWheels)

  const ringMaterial=new T.MeshBasicMaterial({color:0xb99022,side:T.DoubleSide,transparent:true,opacity:.86})
  const outline=place(new T.RingGeometry(.269,.271,64).rotateX(-Math.PI/2),ringMaterial,marker,0,0,6)
  outline.castShadow=false
  const tipMark=place(new T.ConeGeometry(.017,.037,3).rotateX(-Math.PI/2),ringMaterial,marker,0,l/2+50,6)
  tipMark.castShadow=false
  robot.add(marker)
  return {robot,lift,wheels,supportWheels,intake,stock:robot.children.filter(child=>child!==marker)}
}
