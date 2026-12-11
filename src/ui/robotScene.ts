import * as T from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { alignerArm, alignerBar, driveLayout, intakeGeometry } from '../core/collision'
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
    // High-strength gears and plastic parts as they look on the robot (photos 2026-12).
    greenGear: new T.MeshPhysicalMaterial({ color:0x2f6b4f, metalness:.02, roughness:.48, clearcoat:.25, clearcoatRoughness:.5 }),
    hub: material(0x1b1d1f,.04,.5),
    omniRoller: material(0x8d9194,.02,.62),
    flex: material(0x141516,0,.72),
    lens: new T.MeshPhysicalMaterial({ color:0x07090c, metalness:.1, roughness:.08, clearcoat:1, clearcoatRoughness:.05 }),
    led: new T.MeshBasicMaterial({ color:0xff3b3b, toneMapped:false }),
    string: material(0xe8e5d8,0,.8),
    pulley: material(0x2a5d48,.05,.5),
    blueCart: material(0x2f6fb5,.05,.45),
    redCart: material(0xb32a2a,.05,.45),
    greenCart: material(0x2f8a4c,.05,.45),
    zip: material(0x101112,0,.55),
    logo: paintedLabel(ctx=>{
      ctx.fillStyle='#1d1e1f';ctx.fillRect(0,0,512,256)
      ctx.strokeStyle='#c8302f';ctx.lineWidth=10;ctx.beginPath();ctx.arc(120,128,52,Math.PI*.15,Math.PI*1.75);ctx.stroke()
      ctx.fillStyle='#c8302f';ctx.font='700 46px Arial';ctx.textAlign='center';ctx.fillText('+',120,145)
      ctx.font='italic 700 92px Arial';ctx.fillText('VEX',330,160)
    }),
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

/** V5 smart motor. cart: gear cartridge colour (red 100 rpm, green 200, blue 600). */
function motor(at: Position, rotation: number, finish: Finish, parent: T.Object3D, cart: 'red'|'green'|'blue' = 'green') {
  const assembly=new T.Group()
  assembly.position.copy(point(...at))
  assembly.rotation.y=rotation
  parent.add(assembly)
  round(38,54,33,[0,0,0],finish.housing,assembly,2.8)
  round(36,52,4,[0,0,16],finish.housing,assembly)
  // Cooling slots on top, like the real housing.
  for (let i=0;i<11;i++) block(1.1,24,.5,(i-5)*2.6,-4,18.2,finish.recess,assembly)
  for (const x of [-14,14]) for (const y of [-22,22]) fastener([x,y,18.4],finish,assembly)
  block(10,3,7,0,-27,-1,finish.port,assembly)
  block(6,1.5,3,0,-29,-1,finish.recess,assembly)
  // Output face: cartridge ring and square drive.
  cylinder(8.5,1.6,[0,27.4,0],cart==='red'?finish.redCart:cart==='blue'?finish.blueCart:finish.greenCart,assembly,24).rotation.x=Math.PI/2
  cylinder(5,5,[0,28,0],finish.hardware,assembly,16).rotation.x=Math.PI/2
  for (const x of [-12,12]) for (const z of [-10,10]) cylinder(1.6,1,[x,27.3,z],finish.recess,assembly,8).rotation.x=Math.PI/2
  // Red VEX logo on both sides.
  for (const side of [-1,1]) {
    const label=place(new T.PlaneGeometry(.04,.02),finish.logo,assembly,side*19.1,6,-2)
    label.rotation.y=side*Math.PI/2
    label.castShadow=false
  }
}

function paintedLabel(draw: (ctx: CanvasRenderingContext2D) => void) {
  const canvas=document.createElement('canvas')
  // Drawn in 512×256 units at twice the resolution.
  canvas.width=1024
  canvas.height=512
  const ctx=canvas.getContext('2d')!
  ctx.scale(2,2)
  draw(ctx)
  const map=new T.CanvasTexture(canvas)
  map.colorSpace=T.SRGBColorSpace
  map.anisotropy=16
  return new T.MeshStandardMaterial({map,roughness:.53})
}

/** Spur gear lying in the XZ plane (axle along Y), sized by pitch radius in mm. */
function gearGeometry(teeth: number, pitch: number, thickness: number) {
  const add=Math.min(2.4,pitch*.085), ded=add*1.25, step=Math.PI*2/teeth
  const shape=new T.Shape()
  for (let i=0;i<teeth;i++) {
    const a=i*step
    const at=(angle:number,r:number)=>[m(r)*Math.cos(angle),m(r)*Math.sin(angle)] as const
    const pts=[at(a,pitch-ded),at(a+step*.2,pitch-ded),at(a+step*.33,pitch+add),at(a+step*.52,pitch+add),at(a+step*.65,pitch-ded)]
    pts.forEach(([x,y],k)=>i===0&&k===0?shape.moveTo(x,y):shape.lineTo(x,y))
  }
  shape.closePath()
  const sq=m(2.4)
  shape.holes.push(new T.Path().moveTo(-sq,-sq).lineTo(sq,-sq).lineTo(sq,sq).lineTo(-sq,sq).closePath())
  if (pitch>18) for (let i=0;i<6;i++) {
    const a=i*Math.PI/3, r=m(pitch*.56)
    shape.holes.push(new T.Path().absarc(r*Math.cos(a),r*Math.sin(a),m(pitch*.17),0,Math.PI*2,true))
  }
  const geometry=new T.ExtrudeGeometry(shape,{ depth:m(thickness), bevelEnabled:true, bevelSize:m(.35), bevelThickness:m(.35), bevelSegments:1, curveSegments:10 })
  geometry.translate(0,0,-m(thickness)/2)
  geometry.rotateX(-Math.PI/2)
  return geometry
}
/** A gear on its own group so it can spin; the group's local X axis is the axle. */
function spurGear(teeth: number, pitch: number, thickness: number, mat: T.Material, finish: Finish, phase = 0) {
  const g=new T.Group()
  place(gearGeometry(teeth,pitch,thickness).rotateY(phase*Math.PI*2/teeth),mat,g).rotation.z=Math.PI/2
  cylinder(4.5,thickness+3,[0,0,0],finish.hardware,g,16).rotation.z=Math.PI/2
  return g
}
function disc(radius: number, holes: number, holeRadius: number, holeAt: number, thickness: number) {
  const shape=new T.Shape().absarc(0,0,m(radius),0,Math.PI*2,false)
  for (let i=0;i<holes;i++) {
    const a=i*Math.PI*2/holes
    shape.holes.push(new T.Path().absarc(m(holeAt)*Math.cos(a),m(holeAt)*Math.sin(a),m(holeRadius),0,Math.PI*2,true))
  }
  shape.holes.push(new T.Path().absarc(0,0,m(3),0,Math.PI*2,true))
  const geometry=new T.ExtrudeGeometry(shape,{ depth:m(thickness), bevelEnabled:true, bevelSize:m(.3), bevelThickness:m(.3), bevelSegments:1, curveSegments:28 })
  geometry.translate(0,0,-m(thickness)/2)
  geometry.rotateY(Math.PI/2)
  return geometry
}
/** Black rubber flex wheel (star), axle along Z (vertical). */
function flexWheel(points: number, outer: number, inner: number, thickness: number, mat: T.Material) {
  const shape=new T.Shape()
  for (let i=0;i<points*2;i++) {
    const a=i*Math.PI/points, r=m(i%2?inner:outer)
    if (i===0) shape.moveTo(r,0); else shape.lineTo(r*Math.cos(a),r*Math.sin(a))
  }
  shape.closePath()
  shape.holes.push(new T.Path().absarc(0,0,m(6),0,Math.PI*2,true))
  const geometry=new T.ExtrudeGeometry(shape,{ depth:m(thickness), bevelEnabled:true, bevelSize:m(.6), bevelThickness:m(.6), bevelSegments:2, curveSegments:8 })
  geometry.translate(0,0,-m(thickness)/2)
  geometry.rotateX(-Math.PI/2)
  return new T.Mesh(geometry,mat)
}
function zipTie(at: Position, radius: number, finish: Finish, parent: T.Object3D, axis: 'x'|'y'|'z' = 'y') {
  const tie=place(new T.TorusGeometry(m(radius+1),m(.7),5,14),finish.zip,parent,...at)
  if (axis==='x') tie.rotation.y=Math.PI/2
  if (axis==='z') tie.rotation.x=Math.PI/2
  block(3,3,3,at[0],at[1],at[2]+radius+1.5,finish.zip,parent)
}
/** V5 sensor housings, facing +Y in their own frame. */
function sensorBody(kind: 'distance'|'optical'|'gps', finish: Finish) {
  const g=new T.Group()
  if (kind==='gps') {
    round(66,34,66,[0,0,0],finish.housing,g,5)
    cylinder(15,4,[0,18,8],finish.lens,g,32).rotation.x=Math.PI/2
    cylinder(18,1.5,[0,17,8],finish.hardware,g,32).rotation.x=Math.PI/2
    for (const x of [-22,22]) block(4,2,4,x,17.5,-22,finish.port,g)
  } else if (kind==='distance') {
    round(42,18,30,[0,0,0],finish.housing,g,3)
    for (const x of [-9,9]) cylinder(4.5,2,[x,9.6,2],finish.lens,g,24).rotation.x=Math.PI/2
    cylinder(1.3,1,[0,9.8,-8],finish.led,g,10).rotation.x=Math.PI/2
  } else {
    round(28,16,28,[0,0,0],finish.housing,g,3)
    cylinder(6,2,[0,8.6,0],finish.lens,g,24).rotation.x=Math.PI/2
    for (const x of [-9,9]) cylinder(1.4,1,[x,8.8,0],finish.led,g,10).rotation.x=Math.PI/2
  }
  block(10,5,7,0,-10,0,finish.port,g)
  return g
}
function sensorAt(kind: 'distance'|'optical'|'gps', x: number, y: number, z: number, heading: number, finish: Finish, parent: T.Object3D) {
  const body=sensorBody(kind,finish)
  body.position.copy(point(x,y,z))
  body.rotation.y=-heading*Math.PI/180
  parent.add(body)
}
function spool(at: Position, finish: Finish, parent: T.Object3D) {
  for (const dx of [-8,8]) cylinder(23,2.2,[at[0]+dx,at[1],at[2]],finish.hub,parent,40).rotation.z=Math.PI/2
  cylinder(12,14,at,finish.hub,parent,32).rotation.z=Math.PI/2
  for (let i=0;i<6;i++) {
    const a=i*Math.PI/3
    fastener([at[0]+10,at[1]+15*Math.sin(a),at[2]+15*Math.cos(a)],finish,parent,new T.Vector3(1,0,0))
  }
  cylinder(12.6,10,at,finish.string,parent,32).rotation.z=Math.PI/2
}
function radio(at: Position, finish: Finish, parent: T.Object3D) {
  round(44,22,44,at,finish.housing,parent,4)
  const icon=paintedLabel(ctx=>{
    ctx.fillStyle='#1b1c1d';ctx.fillRect(0,0,512,256)
    ctx.strokeStyle='#d8d8d8';ctx.lineWidth=13
    for (const r of [40,75,110]) {ctx.beginPath();ctx.arc(256,215,r,Math.PI*1.25,Math.PI*1.75);ctx.stroke()}
    ctx.fillStyle='#c62f2f';ctx.font='700 45px Arial';ctx.textAlign='center';ctx.fillText('VEX',256,250)
  })
  place(new T.PlaneGeometry(.034,.017),icon,parent,at[0],at[1]+11.2,at[2]+4)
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
  // 21 smart ports: rows on the left and right edges plus the back, as on the V5 Brain.
  for (let i=0;i<8;i++) {
    const x=brainX+(i-3.5)*9.5
    block(6.5,2,6,x,brainY-44,92,i<4?finish.port:finish.recess,parent)
  }
  for (const side of [-1,1]) for (let i=0;i<7;i++) {
    const y=brainY+(i-3)*10.5
    block(2,6.5,6,brainX+side*47,y,92,finish.recess,parent)
    block(1,3,2,brainX+side*47.6,y,95.5,finish.port,parent)
  }
  // Bezel, power button and battery port.
  round(88,82,1.2,[brainX,brainY,103.6],finish.recess,parent,1.5)
  cylinder(4.5,2,[brainX+38,brainY+38,104],finish.hardware,parent,20)
  cylinder(3,1,[brainX+38,brainY+38,105],finish.led,parent,16)
  block(12,4,9,brainX-35,brainY+44,88,finish.port,parent)
  // Cables leaving the ports, bundled with ties.
  for (const [k,side] of [[0,-1],[2,-1],[4,-1],[1,1],[3,1],[5,1]] as [number,number][]) {
    const y=brainY+(k-3)*10.5
    lead([[brainX+side*48,y,92],[brainX+side*58,y+4,86],[brainX+side*(70+k*4),brainY+30+k*6,80]],1.3,finish.cable,parent)
  }
  zipTie([brainX+58,brainY+2,86],5,finish,parent,'y')
  zipTie([brainX-58,brainY-2,86],5,finish,parent,'y')
  const batteryX=-w*.128, batteryY=-l*.18
  round(61,115,33,[batteryX,batteryY,88],finish.housing,parent,4)
  round(42,65,.75,[batteryX,batteryY,105],finish.cutEdge,parent,.25)
  for (const y of [batteryY-34,batteryY+37]) round(63,7,37,[batteryX,y,88],finish.rubber,parent,2)
  // Charge LEDs, latch and the battery clip/strap.
  for (let i=0;i<4;i++) block(4,2,1,batteryX-9+i*6,batteryY+52,105,i<3?finish.greenCart:finish.recess,parent)
  round(20,10,8,[batteryX,batteryY-59,92],finish.port,parent,2)
  round(66,6,2,[batteryX,batteryY,106],finish.rubber,parent,1)
  lead([[batteryX,batteryY-57,92],[batteryX+13,batteryY-77,84],[brainX-26,brainY-66,78],[brainX-24,brainY-44,92]],2.1,finish.cable,parent)
}

/** 3.25" omni wheel: two black hub plates, two staggered rows of grey rollers, hex bore. Axle along X. */
function driveWheel(radius: number, side: number, finish: Finish, gear?: { teeth: number; pitch: number; offset: number }) {
  const wheel=new T.Group()
  if (gear) place(gearGeometry(gear.teeth,gear.pitch,12.7),finish.greenGear,wheel,gear.offset,0,0).rotation.z=Math.PI/2
  for (const x of [-8.6,8.6]) place(disc(radius*.80,5,radius*.14,radius*.47,3.2),finish.hub,wheel,x,0,0)
  cylinder(radius*.30,24,[0,0,0],finish.hub,wheel,32).rotation.z=Math.PI/2
  cylinder(radius*.18,27,[0,0,0],finish.hub,wheel,6).rotation.z=Math.PI/2
  cylinder(4.6,30,[0,0,0],finish.hardware,wheel,6).rotation.z=Math.PI/2
  for (let i=0;i<10;i++) {
    const a=i*Math.PI/5
    // Roller axle bosses between the plates.
    cylinder(2.2,8,[0,Math.sin(a)*radius*.74,Math.cos(a)*radius*.74],finish.hub,wheel,10).rotation.z=Math.PI/2
  }
  const r=radius*.13, half=radius*.21
  const profile=[[0,-half],[r*.55,-half],[r*.84,-half*.82],[r,-half*.42],[r,half*.42],[r*.84,half*.82],[r*.55,half],[0,half]]
  const geometry=new T.LatheGeometry(profile.map(([x,y])=>new T.Vector2(m(x),m(y))),24)
  for (const row of [-1,1]) for (let i=0;i<10;i++) {
    const angle=(i+(row===1?.5:0))*Math.PI/5
    const center=radius-r
    const roller=place(geometry,finish.omniRoller,wheel,row*8.6,Math.sin(angle)*center,Math.cos(angle)*center)
    roller.rotation.x=Math.PI/2-angle
  }
  void side
  return compact(wheel)
}

/** Intake roller: two stacked black flex wheels on a hub, axle vertical. */
function guideWheel(finish: Finish) {
  const wheel = new T.Group()
  for (const z of [-3.5,3.5]) { const star=flexWheel(9,22,13,5,finish.flex); star.position.y=m(z); star.castShadow=star.receiveShadow=true; wheel.add(star) }
  cylinder(7,12,[0,0,0],finish.hub,wheel,20)
  cylinder(3.2,16,[0,0,0],finish.hardware,wheel,6)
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
  /** Idler gears of the drive gear train; sign is the turning direction relative to that side's wheels. */
  const gears: { gear: T.Group; side: number; sign: number }[]=[]
  // Drive train as built: on each side two 3.25" omni wheels linked by a row of green high-strength gears,
  // between an outer and an inner C-channel (see the 2026-12 photos).
  const innerOffset=40, gearOffset=22
  const intake: { wheel: T.Group; side: number }[]=[]

  for (const side of [-1,1]) {
    const sideX=side*(w/2-5)
    channel(l*.96,38.1,[sideX,0,frameZ],finish,frame).rotation.y=-side*Math.PI/2
    const innerX=side*(track/2-innerOffset)
    channel(l*.80,25.4,[innerX,-l*.03,frameZ+3],finish,frame).rotation.y=-side*Math.PI/2
    // Goal aligner (front, on the chassis): a V of C-channel from the front corners towards the middle, with a cross bar.
    const [corner,apex]=alignerArm(w,l,side)
    brace([corner[0],corner[1],frameZ],[apex[0],apex[1],frameZ],25.4,finish,frame,new T.Vector3(0,1,0))
    for (const y of [-l*.22,-l*.025,l*.20]) {
      fastener([sideX+side*1.7,y,frameZ+8],finish,frame,new T.Vector3(side,0,0))
    }
  }
  channel(w-12,38.1,[0,-l*.476,frameZ],finish,frame).rotation.y=Math.PI
  {const bar=alignerBar(w,l);brace([-bar.halfWidth,bar.y,frameZ+1],[bar.halfWidth,bar.y,frameZ+1],25.4,finish,frame,new T.Vector3(0,1,0))}
  for (const y of [-l*.31,-l*.08,l*.27]) {
    // Cross members end at the inner rails, clear of the gear train.
    channel(track-2*innerOffset,25.4,[0,y,frameZ+6],finish,frame).rotation.x=-Math.PI/2
  }
  round(w*.54,l*.39,2,[0,-l*.14,frameZ-2],finish.recess,frame,1)
  brainAndBattery(w,l,finish,frame)

  // Three omni wheels per side (rear, middle, front, as built); the rear and middle wheels are linked by three idler gears.
  const {rear,middle,front,train}=driveLayout(axle), pitch=(middle-rear)/8, teeth=2*Math.round(pitch*.945)
  for (const side of [-1,1]) {
    const x=side*track/2, gearX=x-side*gearOffset, innerX=side*(track/2-innerOffset), sideX=side*(w/2-5)
    const frontWheel=driveWheel(wheelRadius,side,finish)
    frontWheel.position.copy(point(x,front,wheelRadius))
    shaftBetween(sideX,innerX,front,wheelRadius,finish.hardware,frame,2.3)
    for (let k=0;k<5;k++) {
      const y=train[k]
      if (k===0||k===4) {
        const wheel=driveWheel(wheelRadius,side,finish,{teeth,pitch,offset:-side*gearOffset})
        wheel.position.copy(point(x,y,wheelRadius))
        if (k===0) wheels.push(wheel); else supportWheels.push(wheel)
      } else {
        const gear=compact(spurGear(teeth,pitch,12.7,finish.greenGear,finish,k%2?.5:0))
        gear.position.copy(point(gearX,y,wheelRadius))
        gears.push({gear,side,sign:k%2?-1:1})
      }
      // Hex shaft from the outer to the inner rail, with bearing flats and collars.
      shaftBetween(sideX,innerX,y,wheelRadius,finish.hardware,frame,2.3)
      for (const bx of [sideX-side*1.5,innerX+side*1.5]) round(2.4,25,12,[bx,y,wheelRadius],finish.hub,frame,1)
      for (const cx of [innerX+side*6,sideX-side*6]) cylinder(5.5,5,[cx,y,wheelRadius],finish.hardware,frame,16).rotation.z=Math.PI/2
    }
    wheels.push(frontWheel)
    // Two blue-cartridge (600 rpm) motors per side drive the 2nd and 4th gears through the inner rail.
    for (const k of [1,3]) {
      const y=train[k]
      motor([innerX-side*30,y,wheelRadius+3],-side*Math.PI/2,finish,frame,'blue')
      lead([[innerX-side*30,y-28,wheelRadius+3],[innerX-side*44,y-40,wheelRadius+14],[side*w*.12,-l*.12,frameZ+22],[side*w*.05,-l*.2,frameZ+30]],2,finish.cable,frame)
      zipTie([innerX-side*44,y-40,wheelRadius+14],2,finish,frame,'x')
    }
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
    // String lift as built: a black winch spool low on the tower, white string up to a green pulley at the top.
    spool([x-side*21,mastY-34,141],finish,frame)
    shaftBetween(x-side*34,x+side*6,mastY-34,141,finish.hardware,frame,2.3)
    const pulleyZ=mastTop-26
    for (const dx of [-4,4]) cylinder(17,2,[x-side*21+dx,mastY-34,pulleyZ],finish.pulley,frame,36).rotation.z=Math.PI/2
    cylinder(13,6,[x-side*21,mastY-34,pulleyZ],finish.pulley,frame,36).rotation.z=Math.PI/2
    shaftBetween(x-side*28,x+side*6,mastY-34,pulleyZ,finish.hardware,frame,2.3)
    sprocket(24,14,5,[x-side*21,mastY-34,321],finish,frame).rotation.z=Math.PI/2
    shaftBetween(x-side*28,x+side*6,mastY-34,321,finish.hardware,frame)
    for (const dy of [-13,13]) {
      const sy=mastY-34+dy
      lead([[x-side*21,sy,141+dy*.2],[x-side*21,sy,pulleyZ-60],[x-side*21,sy,pulleyZ]],.75,finish.string,frame)
    }
    lead([[x-side*21,mastY-34+13,pulleyZ],[x-side*21,mastY-34+17,pulleyZ-30],[x-side*21,mastY-34+17,240]],.75,finish.string,frame)
    for (const z of [200,280,360]) zipTie([x-side*19,mastY-44,z],2.2,finish,frame,'z')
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
  radio([-w*.30,-l*.40,frameZ+28],finish,frame)
  lead([[-w*.30,-l*.40+12,frameZ+28],[-w*.22,-l*.36,frameZ+40],[w*.04,-l*.30,frameZ+44],[w*.10,-l*.24,90]],1.6,finish.cable,frame)
  // Sensors at the mounts the simulation uses (profile), so what you see is what is measured.
  const p=profile
  sensorAt('distance',p.frontDistX,p.frontDistY-12,p.frontDistZ,p.frontDistHeading,finish,frame)
  sensorAt('distance',p.sideDistX-12,p.sideDistY,p.sideDistZ,p.sideDistHeading,finish,frame)
  sensorAt('optical',p.opticalX,p.opticalY-10,p.opticalZ,0,finish,frame)
  sensorAt('gps',p.gpsX,p.gpsY,frameZ+190,p.gpsHeading,finish,frame)
  // Mounting straps from each sensor to the nearest structure.
  const across=new T.Vector3(1,0,0), along=new T.Vector3(0,0,1)
  brace([p.opticalX,p.opticalY-20,p.opticalZ],[p.opticalX,mastY-9,273],12.7,finish,frame,across)
  brace([p.gpsX,p.gpsY-18*Math.cos(p.gpsHeading*Math.PI/180),frameZ+190],[p.gpsX,mastY-9,273],12.7,finish,frame,across)
  brace([p.frontDistX,p.frontDistY-22,p.frontDistZ-8],[p.frontDistX,l*.27,frameZ+6],12.7,finish,frame,across)
  brace([p.sideDistX-22,p.sideDistY,p.sideDistZ-8],[w/2-5,p.sideDistY,frameZ+12],12.7,finish,frame,along)
  for (const [x,y,z] of [[p.frontDistX,p.frontDistY-24,p.frontDistZ],[p.sideDistX-24,p.sideDistY,p.sideDistZ],[p.opticalX,p.opticalY-20,p.opticalZ]] as Position[])
    lead([[x,y,z],[x*.6,y*.75,z*.8+20],[w*.08,-l*.12,frameZ+36],[w*.12,-l*.2,92]],1.5,finish.cable,frame)
  // Bumper switch at the back.
  round(30,14,22,[0,-l*.47,frameZ+30],finish.housing,frame,3)
  round(24,4,16,[0,-l*.47-9,frameZ+30],finish.port,frame,2)
  for (const t of [.3,.55,.8]) zipTie([w*(.02+t*.1),-l*(.30-t*.1),frameZ+40],2,finish,frame)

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
  robot.add(compact(frame),lift,...wheels,...supportWheels,...gears.map(g=>g.gear))

  const ringMaterial=new T.MeshBasicMaterial({color:0xb99022,side:T.DoubleSide,transparent:true,opacity:.86})
  const outline=place(new T.RingGeometry(.269,.271,64).rotateX(-Math.PI/2),ringMaterial,marker,0,0,6)
  outline.castShadow=false
  const tipMark=place(new T.ConeGeometry(.017,.037,3).rotateX(-Math.PI/2),ringMaterial,marker,0,l/2+50,6)
  tipMark.castShadow=false
  robot.add(marker)
  return {robot,lift,wheels,supportWheels,gears,intake,stock:robot.children.filter(child=>child!==marker)}
}

/**
 * Model of a generic robot (any program that is not the built-in Override robot's): a C-channel chassis to the
 * profile's size, the brain and battery, and two omni wheels per side at the profile's track width and wheelbase.
 * Wheels are listed left front, left rear, right front, right rear; the rest of the robot is left to the team's GLB.
 */
export function genericRobotModel(profile: Profile) {
  const robot=new T.Group(), frame=new T.Group(), marker=new T.Group()
  const finish=finishes()
  const {lengthMm:l,widthMm:w,wheelbaseMm:base,physicalTrackMm:track,wheelDiameterMm}=profile
  const radius=wheelDiameterMm/2, frameZ=radius+2
  const halfBase=Math.min(base,l-2*radius)/2, wheelX=Math.min(track/2,w/2-14)
  for (const side of [-1,1]) {
    channel(l*.96,38.1,[side*(w/2-5),0,frameZ],finish,frame).rotation.y=-side*Math.PI/2
    channel(l*.84,25.4,[side*(wheelX-24),0,frameZ+3],finish,frame).rotation.y=-side*Math.PI/2
  }
  for (const y of [-l*.476,l*.476]) channel(w-12,38.1,[0,y,frameZ],finish,frame).rotation.y=y<0?Math.PI:0
  for (const y of [-l*.2,l*.2]) channel(2*wheelX-60,25.4,[0,y,frameZ+6],finish,frame).rotation.x=-Math.PI/2
  brainAndBattery(w,l,finish,frame)
  const wheels: T.Group[]=[]
  for (const side of [-1,1]) for (const y of [halfBase,-halfBase]) {
    const wheel=driveWheel(radius,side,finish)
    wheel.position.copy(point(side*wheelX,y,radius))
    shaftBetween(side*(w/2-5),side*(wheelX-24),y,radius,finish.hardware,frame,2.3)
    wheels.push(wheel)
  }
  const lift=new T.Group()
  robot.add(compact(frame),lift,...wheels)
  const ringMaterial=new T.MeshBasicMaterial({color:0xb99022,side:T.DoubleSide,transparent:true,opacity:.86})
  const reach=Math.hypot(w,l)/2/1000
  const outline=place(new T.RingGeometry(reach-.001,reach+.001,64).rotateX(-Math.PI/2),ringMaterial,marker,0,0,6)
  outline.castShadow=false
  const tipMark=place(new T.ConeGeometry(.017,.037,3).rotateX(-Math.PI/2),ringMaterial,marker,0,l/2+50,6)
  tipMark.castShadow=false
  robot.add(marker)
  return {robot,lift,wheels,supportWheels:[] as T.Group[],gears:[] as {gear:T.Group;side:number;sign:number}[],intake:[] as {wheel:T.Group;side:number}[],stock:robot.children.filter(child=>child!==marker)}
}
/** The model for a run's robot: the Override robot in detail, any other robot as a generic chassis. */
export const robotFor = (profile: Profile, generic: boolean) => generic ? genericRobotModel(profile) : robotModel(profile)
