import * as T from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { goalProfile, goals, halfField, loaders, loaderSpec, loaderTubeBottom, loadZones, loadZoneTape, midfield, palette, tileEdges, toggles, wall, type Color, type Piece } from '../core/field'
import { loaderPoint, pieceOrientation } from '../core/collision'

export const meters = (n:number) => n / 1000
export const scenePoint = (x:number,y:number,z:number) => new T.Vector3(meters(x),meters(z),-meters(y))
export const material = (color:T.ColorRepresentation,metalness=0,roughness=.6) => new T.MeshStandardMaterial({color,metalness,roughness})
const siteColors: Record<Color, string> = {red:'#c00e31',blue:'#007fb6',yellow:'#e8bb0e',neutral:'#2e3036'}
export function block(w:number,l:number,h:number,x:number,y:number,z:number,mat:T.Material,to:T.Object3D) {
  return place(new T.BoxGeometry(meters(w),meters(h),meters(l)),mat,to,x,y,z)
}
export function place(geo:T.BufferGeometry,mat:T.Material,to:T.Object3D,x=0,y=0,z=0) {
  const obj=new T.Mesh(geo,mat)
  obj.position.copy(scenePoint(x,y,z))
  obj.castShadow=true;obj.receiveShadow=true;to.add(obj)
  return obj
}
export function sculpt(points:number[][],segments=32) {
  return new T.LatheGeometry(points.map(([r,z])=>new T.Vector2(meters(r),meters(z))),segments)
}
/** Box with rounded (chamfered) edges, like molded or machined field parts. */
function rounded(w:number,l:number,h:number,x:number,y:number,z:number,mat:T.Material,to:T.Object3D,r=3) {
  return place(new RoundedBoxGeometry(meters(w),meters(h),meters(l),3,meters(Math.min(r,w/3,l/3,h/3))),mat,to,x,y,z)
}
let decalCache: T.Material | undefined
/** Small molded VEX mark used on field elements. */
function decal() {
  if(decalCache)return decalCache
  const canvas=document.createElement('canvas');canvas.width=512;canvas.height=256
  const c=canvas.getContext('2d')!
  c.fillStyle='#1f2226';c.beginPath();c.roundRect(8,8,496,240,36);c.fill()
  c.strokeStyle='#d8dadc';c.lineWidth=8;c.beginPath();c.roundRect(24,24,464,208,24);c.stroke()
  c.fillStyle='#eceef0';c.font='italic 700 120px Arial';c.textAlign='center';c.textBaseline='middle';c.fillText('VEX',256,132)
  const map=new T.CanvasTexture(canvas);map.colorSpace=T.SRGBColorSpace;map.anisotropy=16
  decalCache=new T.MeshStandardMaterial({map,roughness:.5,metalness:.05,polygonOffset:true,polygonOffsetFactor:-2})
  return decalCache
}
function label(width:number,x:number,y:number,z:number,facing:number,to:T.Object3D){
  const mesh=place(new T.PlaneGeometry(meters(width),meters(width/2)),decal(),to,x,y,z)
  mesh.rotation.y=facing;mesh.castShadow=false
  return mesh
}
/** Soft studio cove around the field: the floor curves up into a dim backdrop, so there is no visible horizon. */
function backdrop() {
  const canvas=document.createElement('canvas');canvas.width=8;canvas.height=1024
  const c=canvas.getContext('2d')!
  const fade=c.createLinearGradient(0,1024,0,0)
  fade.addColorStop(0,'#1a212b');fade.addColorStop(.18,'#1e2530');fade.addColorStop(.45,'#171d26');fade.addColorStop(1,'#0c1016')
  c.fillStyle=fade;c.fillRect(0,0,8,1024)
  const map=new T.CanvasTexture(canvas);map.colorSpace=T.SRGBColorSpace
  const profile:[number,number][]=[[7.6,-.06],[10.5,-.06]]
  for(let i=1;i<=12;i++){const a=i/12*Math.PI/2;profile.push([10.5+2.5*Math.sin(a),-.06+2.5*(1-Math.cos(a))])}
  profile.push([13,9])
  const geometry=new T.LatheGeometry(profile.map(([r,y])=>new T.Vector2(r,y)),96)
  const mesh=new T.Mesh(geometry,new T.MeshBasicMaterial({map,side:T.DoubleSide,toneMapped:false}))
  mesh.castShadow=mesh.receiveShadow=false
  return mesh
}
function cylinder(r1:number,r2:number,h:number,mat:T.Material,to:T.Object3D,x=0,y=0,z=0,sides=24) {
  return place(new T.CylinderGeometry(meters(r1),meters(r2),meters(h),sides),mat,to,x,y,z)
}
function paint(a:{x:number;y:number},b:{x:number;y:number},width:number,mat:T.Material,to:T.Object3D,z=1.1) {
  const line=block(width,Math.hypot(a.x-b.x,a.y-b.y),.7,(a.x+b.x)/2,(a.y+b.y)/2,z,mat,to)
  line.rotation.y=-Math.atan2(b.x-a.x,b.y-a.y)
  line.castShadow=false
}
function edge(a:{x:number;y:number},b:{x:number;y:number},offset:number,width:number,mat:T.Material,to:T.Object3D){
  const l=Math.hypot(a.x-b.x,a.y-b.y), x=(b.y-a.y)/l*offset,y=-(b.x-a.x)/l*offset
  paint({x:a.x+x,y:a.y+y},{x:b.x+x,y:b.y+y},width,mat,to)
}
export function compact(group:T.Group) {
  group.updateMatrixWorld(true)
  const entries=new Map<string,{material:T.Material;geometries:T.BufferGeometry[];cast:boolean;receive:boolean}>()
  const discarded=new Set<T.BufferGeometry>()
  const wires=new Map<string,{color:T.Color;vertices:number[]}>()
  const collect=(m:T.Object3D)=>{
    if(m instanceof T.LineLoop && m.material instanceof T.LineBasicMaterial){
      const color=m.material.color,key=color.getHexString()
      if(!wires.has(key))wires.set(key,{color:color.clone(),vertices:[]})
      const out=wires.get(key)!.vertices, attr=m.geometry.getAttribute('position')
      const a=new T.Vector3(), b=new T.Vector3()
      for(let i=0;i<attr.count;i++){
        a.fromBufferAttribute(attr,i).applyMatrix4(m.matrixWorld)
        b.fromBufferAttribute(attr,(i+1)%attr.count).applyMatrix4(m.matrixWorld)
        out.push(a.x,a.y,a.z,b.x,b.y,b.z)
      }
      discarded.add(m.geometry);m.material.dispose()
      return
    }
    if (!(m instanceof T.Mesh) || Array.isArray(m.material)) return
    const k=m.material.uuid+'-'+m.castShadow+'-'+m.receiveShadow
    if(!entries.has(k))entries.set(k,{material:m.material,geometries:[],cast:m.castShadow,receive:m.receiveShadow})
    const flat=m.geometry.index?m.geometry.toNonIndexed():m.geometry.clone()
    flat.applyMatrix4(m.matrixWorld)
    for(const attr of Object.keys(flat.attributes))if(!['position','normal','uv'].includes(attr))flat.deleteAttribute(attr)
    entries.get(k)!.geometries.push(flat)
    discarded.add(m.geometry)
  }
  group.traverse(collect)
  const result=new T.Group()
  for(const {material,geometries,cast,receive} of entries.values()){
    const combined=mergeGeometries(geometries)
    if(combined){
      const mesh=new T.Mesh(combined,material);mesh.castShadow=cast;mesh.receiveShadow=receive;result.add(mesh)
      for(const g of geometries)g.dispose()
    }else for(const g of geometries){const mesh=new T.Mesh(g,material);mesh.castShadow=cast;mesh.receiveShadow=receive;result.add(mesh)}
  }
  for(const {color,vertices} of wires.values()){
    const geometry=new T.BufferGeometry().setAttribute('position',new T.Float32BufferAttribute(vertices,3))
    result.add(new T.LineSegments(geometry,new T.LineBasicMaterial({color})))
  }
  for(const geometry of discarded)geometry.dispose()
  return result
}
function foamTextures() {
  const size=4096
  const canvas=document.createElement('canvas')
  const relief=document.createElement('canvas')
  canvas.width=canvas.height=relief.width=relief.height=size
  const color=canvas.getContext('2d')!
  const height=relief.getContext('2d')!
  const edges=tileEdges.map(x=>Math.round((x+halfField)/(halfField*2)*size))
  const tones=[[101,109,104,108,105,100],[108,103,110,104,101,107],[102,109,103,107,110,101],
    [107,102,109,103,106,110],[101,108,106,104,110,103],[110,102,109,106,102,108]]
  const pixels=color.createImageData(size,size)
  const heights=height.createImageData(size,size)
  let next=63201
  let row=0
  for(let y=0;y<size;y++){
    if(y>=edges[row+1])row++
    let column=0
    for(let x=0;x<size;x++){
      if(x>=edges[column+1])column++
      next=(Math.imul(1664525,next)+1013904223)>>>0
      const grain=((next>>>22)&31)-16
      const pore=((next>>>13)&255)<13
      const tone=tones[row][column]+grain*.21-(pore?4.4:0)
      const i=(y*size+x)*4
      pixels.data[i]=tone;pixels.data[i+1]=tone+.7;pixels.data[i+2]=tone+1.6;pixels.data[i+3]=255
      const elevation=149+grain*.58-(pore?12:0)
      heights.data[i]=heights.data[i+1]=heights.data[i+2]=elevation;heights.data[i+3]=255
    }
  }
  color.putImageData(pixels,0,0)
  height.putImageData(heights,0,0)
  const scale=size/1536
  for(let index=1;index<edges.length-1;index++)for(const vertical of [false,true]){
    const center=edges[index]
    const seam=new Path2D()
    if(vertical)seam.moveTo(center,0)
    else seam.moveTo(0,center)
    const point=(a:number,o:number)=>vertical?seam.lineTo(center+o*scale,a*scale):seam.lineTo(a*scale,center+o*scale)
    for(let x=0;x<=1536;x+=14){
      const sign=(x/14+index)%2===0?1:-1
      point(x+3,0);point(x+4,sign*3.1);point(x+9,sign*3.1);point(x+10,0);point(x+14,0)
    }
    color.lineJoin=height.lineJoin='round'
    color.strokeStyle='#2c303f54';color.lineWidth=1.5*scale;color.stroke(seam)
    height.strokeStyle='#565656';height.lineWidth=1.7*scale;height.stroke(seam)
    color.save();color.translate(.7*scale,.7*scale)
    color.strokeStyle='#e4e7ec5c';color.lineWidth=.68*scale;color.stroke(seam);color.restore()
  }
  const map=new T.CanvasTexture(canvas)
  const bumpMap=new T.CanvasTexture(relief)
  map.colorSpace=T.SRGBColorSpace
  map.anisotropy=bumpMap.anisotropy=16
  return {map,bumpMap}
}
function studioSurface() {
  const canvas=document.createElement('canvas');canvas.width=1536;canvas.height=1536
  const c=canvas.getContext('2d')!
  c.scale(2,2)
  const halo=c.createRadialGradient(384,370,50,384,370,383)
  halo.addColorStop(0,'#676e78');halo.addColorStop(.42,'#4a505a');halo.addColorStop(.8,'#282e39');halo.addColorStop(1,'#1a212b')
  c.fillStyle=halo;c.fillRect(0,0,768,768)
  const texture=new T.CanvasTexture(canvas)
  texture.colorSpace=T.SRGBColorSpace;texture.anisotropy=16
  return texture
}
export function contactTexture() {
  const canvas=document.createElement('canvas');canvas.width=256;canvas.height=256
  const c=canvas.getContext('2d')!
  c.scale(2,2)
  const shade=c.createRadialGradient(64,64,9,64,64,63)
  shade.addColorStop(0,'rgba(12,16,22,.88)');shade.addColorStop(.48,'rgba(12,16,22,.36)');shade.addColorStop(1,'rgba(12,16,22,0)')
  c.fillStyle=shade;c.fillRect(0,0,128,128)
  return new T.CanvasTexture(canvas)
}
function brushedTexture(){
  const size=512
  const canvas=document.createElement('canvas');canvas.width=size;canvas.height=size
  const c=canvas.getContext('2d')!,pixels=c.createImageData(size,size)
  let state=971112
  for(let y=0;y<size;y++){
    state=(Math.imul(state,1103515245)+12345)>>>0
    const v=132+((state>>>23)&31)
    for(let x=0;x<size;x++){
      const i=(y*size+x)*4
      pixels.data[i]=v;pixels.data[i+1]=v;pixels.data[i+2]=v;pixels.data[i+3]=255
    }
  }
  c.putImageData(pixels,0,0)
  const texture=new T.CanvasTexture(canvas)
  texture.wrapS=texture.wrapT=T.RepeatWrapping
  texture.repeat.set(1,9);texture.anisotropy=16
  return texture
}
function checkerTexture() {
  const canvas=document.createElement('canvas');canvas.width=2048;canvas.height=48
  const c=canvas.getContext('2d')!
  c.scale(2,2)
  c.fillStyle='#ebedf1';c.fillRect(0,0,1024,24);c.fillStyle='#282a2d'
  for(let i=0;i<64;i++)c.fillRect(i*16,i%2*12,16,12)
  const texture=new T.CanvasTexture(canvas);texture.colorSpace=T.SRGBColorSpace;texture.anisotropy=16
  return texture
}
type Section = readonly [height:number, halfAcross:number, corner:number]
function octagon(half:number,cut:number) {
  return [[half,cut],[cut,half],[-cut,half],[-half,cut],[-half,-cut],[-cut,-half],[cut,-half],[half,-cut]]
}
function formedPlastic(sections:Section[]) {
  const xyz:number[]=[],uv:number[]=[]
  for(let k=0;k<sections.length-1;k++){
    const lower=sections[k],upper=sections[k+1]
    const a=octagon(lower[1],lower[2]),b=octagon(upper[1],upper[2])
    for(let i=0;i<8;i++){
      const j=(i+1)%8
      const face=[
        [a[i],lower[0],0,0],[b[i],upper[0],0,1],[a[j],lower[0],1,0],
        [a[j],lower[0],1,0],[b[i],upper[0],0,1],[b[j],upper[0],1,1],
      ] as const
      for(const [p,y,u,v] of face){xyz.push(meters(p[0]),meters(y),meters(p[1]));uv.push(u,v)}
    }
  }
  const mesh=new T.BufferGeometry()
  mesh.setAttribute('position',new T.Float32BufferAttribute(xyz,3))
  mesh.setAttribute('uv',new T.Float32BufferAttribute(uv,2))
  mesh.computeVertexNormals()
  return mesh
}
function openingShoulder(half:number,cut:number,radius:number,z:number){
  const ring=octagon(half,cut)
  const points=ring.flatMap((point,i)=>{
    const next=ring[(i+1)%8]
    return [0,1/3,2/3].map(x=>[point[0]+(next[0]-point[0])*x,point[1]+(next[1]-point[1])*x])
  })
  const vertices:number[]=[],uv:number[]=[]
  const inner=points.map(([x,z])=>{const length=Math.hypot(x,z);return [x*radius/length,z*radius/length]})
  for(let i=0;i<points.length;i++){
    const j=(i+1)%points.length
    for(const p of [points[i],inner[i],points[j],points[j],inner[i],inner[j]]){
      vertices.push(meters(p[0]),meters(z),meters(p[1]));uv.push(p[0]/(2*half)+.5,p[1]/(2*half)+.5)
    }
  }
  const geometry=new T.BufferGeometry().setAttribute('position',new T.Float32BufferAttribute(vertices,3)).setAttribute('uv',new T.Float32BufferAttribute(uv,2))
  geometry.computeVertexNormals();return geometry
}
function makeGoal(to:T.Group,g:(typeof goals)[number],colored:Record<Color,T.MeshPhysicalMaterial>,black:T.Material,gold:T.Material,steel:T.Material) {
  const h=g.height-82.5,mat=colored[g.color]
  const group=new T.Group();to.add(group);group.position.copy(scenePoint(g.x,g.y,0))
  if(h>0) {
    place(formedPlastic([[1,70,39],[4,71.25,40.3],[h-8,71.25,40.3],[h-2,70,39.7],[h,68.7,39]]),black,group)
    for(let i=0;i<4;i++){
      const a=i*Math.PI/2,x=Math.sin(a)*71.5,y=Math.cos(a)*71.5
      const tag=new T.Group();tag.position.copy(scenePoint(x,y,h*.48));tag.rotation.y=-a;group.add(tag)
      const size=h>80?24:17
      const panel=new T.Shape()
      for(let j=0;j<6;j++){
        const angle=j*Math.PI/3,px=Math.sin(angle)*meters(size),py=Math.cos(angle)*meters(size)
        if(j===0)panel.moveTo(px,py);else panel.lineTo(px,py)
      }
      panel.closePath()
      const panelMesh=place(new T.ShapeGeometry(panel),black,tag)
      panelMesh.rotation.y=Math.PI
      panelMesh.position.z=-.0005
      const points=panel.getPoints().map(p=>new T.Vector3(p.x,p.y,-.0015))
      tag.add(new T.LineLoop(new T.BufferGeometry().setFromPoints(points),new T.LineBasicMaterial({color:0xb8a131})))
      const bolt=cylinder(3,3.5,1.4,gold,tag,0,2,0,8);bolt.rotation.x=Math.PI/2
    }
  }
  place(formedPlastic(goalProfile.map(([dz,half,cut])=>[h+dz,half,cut] as const)),mat,group)
  // Molded ridges down the eight corners of the taper, and four notches in the rim of the seat opening.
  const corner=(dz:number,k:number)=>{
    const row=goalProfile.find(r=>r[0]===dz)!,[x,z]=octagon(row[1],row[2])[k]
    return new T.Vector3(meters(x),meters(h+dz),meters(z))
  }
  for(let k=0;k<8;k++){
    const a=corner(12,k),b=corner(66,k),out=new T.Vector3(a.x+b.x,0,a.z+b.z).normalize()
    const ridge=place(new T.BoxGeometry(meters(4),a.distanceTo(b),meters(2.4)),mat,group)
    const up=b.clone().sub(a).normalize(),side=new T.Vector3().crossVectors(up,out).normalize(),face=new T.Vector3().crossVectors(side,up)
    ridge.setRotationFromMatrix(new T.Matrix4().makeBasis(side,up,face))
    ridge.position.copy(a).lerp(b,.5).addScaledVector(face,meters(.4))
  }
  for(let i=0;i<4;i++){
    const a=i*Math.PI/2,notch=block(9,3.2,4,0,0,0,black,group)
    notch.position.set(Math.sin(a)*meters(36.5),meters(h+81.2),Math.cos(a)*meters(36.5));notch.rotation.y=a
  }
  place(openingShoulder(43.8,25.5,30.05,h+82.5),mat,group)
  place(sculpt([[30.05,h+82.5],[29.9,h+81.6],[29,h+76],[26,h+55],[23,h+48]],56),black,group)
  cylinder(25,25,2,black,group,0,0,h+50)
  place(sculpt([[30.05,h+82.5],[30.65,h+83],[30.25,h+83.6],[29.6,h+83.1],[29.55,h+82.5]],56),mat,group)
  const grooveMat=black
  for(let i=0;i<4;i++){
    const a=i*Math.PI/2
    const front=new T.Group();group.add(front);front.rotation.y=-a
    for(const side of [-1,1]){
      const rib=block(3.5,1.4,55,side*30,53,h+41,grooveMat,front)
      rib.rotation.x=.35;rib.rotation.z=-side*.12
      const guide=block(3,2.6,61,side*34,51.5,h+39,mat,front)
      guide.rotation.x=.32;guide.rotation.z=-side*.12
    }
    const plate=block(23,3.5,20,0,59,h+36,black,front);plate.rotation.x=.38
    const badge=block(13,1.8,13,0,61.8,h+36,steel,front);badge.rotation.x=.38
    const center=block(6.5,1,6.5,0,63.1,h+36,black,front);center.rotation.x=.38
    cylinder(2.1,2.1,1.7,steel,front,0,66,h+11,8)
  }
}

function moldRibs(geometry:T.BufferGeometry,amount:number,periods:number,limit:(height:number)=>boolean) {
  const position=geometry.getAttribute('position')
  for(let i=0;i<position.count;i++){
    const y=position.getY(i)
    if(!limit(y))continue
    const x=position.getX(i),z=position.getZ(i)
    const angle=Math.atan2(x,z),scale=1-amount*Math.pow((1+Math.cos(angle*periods))/2,3)
    position.setX(i,x*scale);position.setZ(i,z*scale)
  }
  geometry.computeVertexNormals()
  return geometry
}
/** Narrow notches pressed into a lathe near its base (y below `below` m), `count` of them evenly round. */
function notches(geometry:T.BufferGeometry,count:number,below:number,depth:number) {
  const position=geometry.getAttribute('position')
  for(let i=0;i<position.count;i++){
    if(position.getY(i)>below)continue
    const x=position.getX(i),z=position.getZ(i),angle=Math.atan2(x,z)
    const off=Math.abs(((angle*count/(2*Math.PI))%1+1.5)%1-.5)
    if(off<.035){position.setX(i,x*(1-depth));position.setZ(i,z*(1-depth))}
  }
  geometry.computeVertexNormals()
  return geometry
}
/**
 * Lathe on the pins' octagonal outline (flats 36° wide, chamfered corners; the same outline as their collider).
 * Between panelFrom and panelTo mm of height every flat has a recessed panel `depth` mm deep between raised edges.
 * Flat-shaded, so the facets read as molded faces.
 */
function facetedLathe(profile:number[][],panelFrom:number,panelTo:number,depth:number) {
  const ring:[number,number,number,number,number][]=[]
  for(let i=0;i<8;i++){
    const a=(i*45-18)*Math.PI/180,b=(i*45+18)*Math.PI/180,n=i*Math.PI/4
    for(const [t,w] of [[0,0],[.14,0],[.2,1],[.8,1],[.86,0],[1,0]])
      ring.push([Math.cos(a)+(Math.cos(b)-Math.cos(a))*t,Math.sin(a)+(Math.sin(b)-Math.sin(a))*t,w,Math.cos(n),Math.sin(n)])
  }
  const rows=[...profile]
  for(const y of [panelFrom,panelFrom+2.5,panelTo-2.5,panelTo]){
    const k=rows.findIndex(p=>p[1]>y)
    if(k>0&&rows[k-1][1]<y){const [r0,y0]=rows[k-1],[r1,y1]=rows[k];rows.splice(k,0,[r0+(r1-r0)*(y-y0)/(y1-y0),y])}
  }
  const ramp=(y:number)=>y<=panelFrom||y>=panelTo?0:Math.min(1,(y-panelFrom)/2.5,(panelTo-y)/2.5)
  const point=([r,y]:number[],[x,z,w,nx,nz]:typeof ring[number])=>{
    const inset=w*depth*ramp(y)
    return [meters(x*r-nx*inset),meters(y),meters(z*r-nz*inset)]
  }
  const xyz:number[]=[]
  for(let k=0;k<rows.length-1;k++) for(let i=0;i<ring.length;i++){
    const j=(i+1)%ring.length
    const a=point(rows[k],ring[i]),b=point(rows[k],ring[j]),c=point(rows[k+1],ring[i]),d=point(rows[k+1],ring[j])
    xyz.push(...a,...c,...b,...b,...c,...d)
  }
  const geometry=new T.BufferGeometry().setAttribute('position',new T.Float32BufferAttribute(xyz,3))
  geometry.computeVertexNormals()
  return geometry
}
export function buildField(){
  const stage=new T.Group(), field=new T.Group(), perimeter=new T.Group(), pieces=new T.Group()
  const alloy=new T.MeshPhysicalMaterial({color:0xb8c0ca,metalness:.71,roughness:.60,anisotropy:.32,roughnessMap:brushedTexture()})
  const frameWhite=new T.MeshPhysicalMaterial({color:0xc8cdd4,metalness:.49,roughness:.42,clearcoat:.18,clearcoatRoughness:.32})
  const black=material(0x272b31,.17,.57), blackBolt=material(0x23252b,.45,.34), gold=material(siteColors.yellow,.13,.41)
  const edgePlastic=material(0x555961,.3)
  const colored=Object.fromEntries(Object.entries(siteColors).map(([key,color])=>[key,
    new T.MeshPhysicalMaterial({color,metalness:key==='neutral'?.06:.025,roughness:.54,clearcoat:.27,clearcoatRoughness:.43,specularIntensity:.65})
  ])) as Record<Color,T.MeshPhysicalMaterial>
  const distant=new T.MeshBasicMaterial({color:0x252b35,toneMapped:false})
  const frameFloor=new T.MeshBasicMaterial({map:studioSurface(),toneMapped:false})
  const background=place(new T.PlaneGeometry(300,300).rotateX(-Math.PI/2),distant,stage,0,0,-80)
  background.castShadow=false;background.receiveShadow=false
  stage.add(backdrop())
  const pad=place(new T.PlaneGeometry(16,16).rotateX(-Math.PI/2),frameFloor,stage,0,0,-36)
  pad.castShadow=false
  const tile=new T.MeshStandardMaterial({color:0xced1d5,roughness:.94,...foamTextures(),bumpScale:.0022})
  const floor=place(new T.PlaneGeometry(meters(halfField*2),meters(halfField*2)).rotateX(-Math.PI/2),tile,field)
  floor.castShadow=false
  block(halfField*2+104,halfField*2+104,19,0,0,-12,edgePlastic,field)
  const footprint=new T.MeshBasicMaterial({map:contactTexture(),transparent:true,opacity:.71,depthWrite:false,toneMapped:false})
  const fieldContact=place(new T.PlaneGeometry(6.7,6.7).rotateX(-Math.PI/2),footprint,stage,0,0,-35)
  fieldContact.castShadow=false
  // Field perimeter as on the team's practice field (videos 2026-12): solid white wall panels with a black and white
  // checker band along the top of the inner face; the aluminium frame and posts sit behind the panels.
  // The collision wall (core/collision.ts) is the same solid face at the field edge, full height.
  const panelWhite=new T.MeshStandardMaterial({color:0xeceef0,roughness:.58,metalness:0})
  const checker=checkerTexture()
  const h=halfField,w=wall.thickness,rail=wall.height,panel=6
  for(const side of [-1,1])for(const horizontal of [false,true]){
    const span=2*h+(horizontal?2*w:0)
    const along=(c:number):[number,number]=>horizontal?[0,c]:[c,0]
    const size=(across:number):[number,number]=>horizontal?[span,across]:[across,span]
    // White panel: its inner face is the field edge.
    {const [sx,sy]=size(panel),[px,py]=along(side*(h+panel/2));block(sx,sy,rail,px,py,rail/2,panelWhite,perimeter)}
    // Checker band on the inner face, under the top edge.
    // Two rows of 20 mm squares (the texture holds 64 columns).
    const map=checker.clone();map.wrapS=T.RepeatWrapping;map.repeat.set(span/(64*20),1);map.needsUpdate=true
    const check=new T.MeshStandardMaterial({map,roughness:.62,polygonOffset:true,polygonOffsetFactor:-2})
    const band=place(new T.PlaneGeometry(meters(span),meters(40)),check,perimeter,...along(side*(h-.3)),rail-22)
    band.rotation.y=horizontal?(side>0?0:Math.PI):(side>0?-Math.PI/2:Math.PI/2)
    band.castShadow=false
    // Rounded white cap over the top of the wall.
    place(new RoundedBoxGeometry(meters(size(w+2)[0]),.006,meters(size(w+2)[1]),2,.0025),frameWhite,perimeter,...along(side*(h+w/2)),rail+2)
    // Aluminium frame behind the panel: bottom and top rails.
    const back=w-panel, backAt=side*(h+panel+back/2)
    place(new RoundedBoxGeometry(meters(size(back)[0]),.033,meters(size(back)[1]),2,.0018),alloy,perimeter,...along(backAt),16)
    place(new RoundedBoxGeometry(meters(size(back)[0]),.021,meters(size(back)[1]),2,.0022),alloy,perimeter,...along(backAt),rail-14)
    {const [sx,sy]=size(3),[px,py]=along(side*(h+w-1.5));block(sx,sy,2.1,px,py,34,edgePlastic,perimeter)}
    for(const at of tileEdges){
      // One square post per corner (drawn with the north and south walls), posts at every tile seam behind the panel.
      const corner=Math.abs(Math.abs(at)-h)<1
      if(corner&&!horizontal)continue
      const postAt=corner?Math.sign(at)*(h+w/2):at, depth=corner?w+2:back+2, wide=corner?w+2:26
      const centre=corner?side*(h+w/2):side*(h+panel+back/2+1)
      const [xx,yy]=horizontal?[postAt,centre]:[centre,postAt]
      block(horizontal?wide:depth,horizontal?depth:wide,rail-13,xx,yy,rail/2,alloy,perimeter)
      for(const a of [-1,1])for(const z of [32,rail-34]){
        const bolt=cylinder(3.3,3.3,4,blackBolt,perimeter,horizontal?xx+a*6:side*(h+w+2),horizontal?side*(h+w+2):yy+a*6,z,8)
        bolt.rotation[horizontal?'x':'z']=Math.PI/2
      }
    }
  }
  const tape=material(0xc8cbd0,0,.85)
  for(let i=0;i<4;i++)paint(midfield[i],midfield[(i+1)%4],14,tape,field)
  const corner=1484
  for(const sign of [-1,1]){
    edge({x:-corner,y:sign*corner},{x:-299,y:sign*299},sign>0?17:0,sign>0?14:17,tape,field)
    edge({x:corner,y:-sign*corner},{x:299,y:-sign*299},sign>0?17:0,sign>0?14:17,tape,field)
    if(sign>0) {
      edge({x:-corner,y:corner},{x:-299,y:299},-17,14,tape,field)
      edge({x:corner,y:-corner},{x:299,y:-299},-17,14,tape,field)
    }
  }
  // Load Zone tape (Appendix A detail C): an L in front of each loader, inside the zone's edges.
  for(const z of loadZones){
    const mat=colored[z.color], sx=Math.sign(z.minX+z.maxX), sy=Math.sign(z.minY+z.maxY), t=loadZoneTape.width
    const xb=sx<0?z.maxX:z.minX, yb=sy<0?z.maxY:z.minY, tx=xb+sx*t/2, ty=yb+sy*t/2
    paint({x:tx,y:yb},{x:tx,y:sy*h},t,mat,field)
    paint({x:xb,y:ty},{x:sx*h,y:ty},t,mat,field)
  }
  const localShade=new T.MeshBasicMaterial({map:contactTexture(),transparent:true,opacity:.47,depthWrite:false,toneMapped:false})
  for(const goal of goals){
    const contact=place(new T.PlaneGeometry(.34,.34).rotateX(-Math.PI/2),localShade,pieces,goal.x,goal.y,.32)
    contact.castShadow=false;contact.receiveShadow=false
    makeGoal(pieces,goal,colored,black,gold,frameWhite)
  }
  for(const t of toggles){
    const horizontal=t.angle===0, extent=t.length/2, location=t.y===-h?colored.red:gold
    rounded(horizontal?t.length:34,horizontal?34:t.length,27,t.x,t.y,rail+31,location,pieces,4)
    rounded(horizontal?t.length:21,horizontal?21:t.length,7,t.x,t.y,rail+45,gold,pieces,2.5)
    const out=Math.sign(t.y||t.x)||1
    label(40,horizontal?t.x:t.x-out*17.4,horizontal?t.y-out*17.4:t.y,rail+31,horizontal?(out>0?0:Math.PI):(out>0?-Math.PI/2:Math.PI/2),pieces)
    for(const sign of [-1,1]) {
      const x=horizontal?t.x+sign*(extent-16):t.x,y=horizontal?t.y:t.y+sign*(extent-16)
      rounded(54,54,23,x,y,rail+8,black,pieces,4);rounded(29,29,41,x,y,rail+19,black,pieces,3)
      cylinder(12,12,17,alloy,pieces,x,y,rail+28,12).rotation[horizontal?'z':'x']=Math.PI/2
    }
  }
  for(const l of loaders)loaderBracket(l,black,blackBolt,alloy,pieces)
  const layout=compact(field), barriers=compact(perimeter), fixtures=compact(pieces)
  stage.add(layout,barriers,fixtures)
  return { field:stage, perimeter:barriers, placeables:fixtures }
}

/**
 * A loader's black bracket (core/field.ts loaderSpec, Appendix A): the back plate on the wall, the two side plates,
 * the collar the tube slides through, the hook over the wall top and the two thumbscrews on the collar.
 */
function loaderBracket(l:(typeof loaders)[number],black:T.Material,bolt:T.Material,metal:T.Material,to:T.Object3D){
  const s=loaderSpec,half=s.bracketWidth/2,at=(d:number,across=0)=>loaderPoint(l,d,across)
  const box=(d:number,across:number,dx:number,dy:number,h:number,z:number,mat=black,r=1)=>{
    const c=at(d,across);return rounded(dx,dy,h,c.x,c.y,z,mat,to,r)
  }
  box(s.plate/2,0,s.plate,s.bracketWidth,s.bracketHeight,s.bracketHeight/2)
  for(const side of [-1,1])box(s.sideDepth/2,side*(half-s.plate/2),s.sideDepth,s.plate,s.bracketHeight,s.bracketHeight/2)
  const collarZ=s.bracketHeight-s.collarHeight/2
  box(s.depth-s.plate/2,0,s.plate,s.collarFront,s.collarHeight,collarZ)
  for(const side of [-1,1]){
    const a=at(s.sideDepth,side*(half-s.plate/2)),b=at(s.depth,side*(s.collarFront/2-s.plate/2))
    const bar=rounded(s.plate,Math.hypot(b.x-a.x,b.y-a.y)+s.plate,s.collarHeight,(a.x+b.x)/2,(a.y+b.y)/2,collarZ,black,to,1)
    bar.rotation.y=-Math.atan2(b.x-a.x,b.y-a.y)
    // Thumbscrew through the side plate under the collar: knurled black knob and a short metal shank.
    const k=at(20,side*(half+9))
    cylinder(9,9,10,bolt,to,k.x,k.y,collarZ-20,12).rotation.x=Math.PI/2
    const shank=at(20,side*(half+2))
    cylinder(3,3,6,metal,to,shank.x,shank.y,collarZ-20,10).rotation.x=Math.PI/2
  }
  // Hook over the white cap of the wall, and its lip down the back of the wall.
  const w=wall.thickness
  box(-w/2,0,w+4,40,5,wall.height+8.5)
  box(-w-3,0,3,40,40,wall.height-11)
}
/**
 * The four loader tubes: clear, with an alliance-colored band at each end, 86 mm inside. update() sets how far each
 * is raised (mm), from the frame.
 */
export function loaderTubes(){
  const group=new T.Group(), s=loaderSpec, r=s.bore/2, R=r+s.tubeWall
  const clear=new T.MeshPhysicalMaterial({color:0xd5dde3,opacity:.24,transparent:true,roughness:.06,metalness:0,ior:1.49,
    clearcoat:1,clearcoatRoughness:.05,specularIntensity:1,depthWrite:false,side:T.DoubleSide})
  const wallGeometry=sculpt([[r,0],[R,0],[R,s.tubeLength],[r,s.tubeLength],[r,0]],48)
  const tubes=loaders.map(l=>{
    const tube=new T.Group()
    const glass=new T.Mesh(wallGeometry,clear);glass.castShadow=false;glass.receiveShadow=false;glass.renderOrder=2;tube.add(glass)
    const band=new T.MeshPhysicalMaterial({color:siteColors[l.color],roughness:.45,clearcoat:.3,transparent:true,opacity:.88})
    // Colored ends as in the drawing: a wide band at the top (where loads go in) and a narrow one at the bottom.
    for(const [z0,z1] of [[0,16],[s.tubeLength-24,s.tubeLength]])
      place(sculpt([[R-.2,z0],[R+.9,z0],[R+.9,z1],[R-.2,z1],[R-.2,z0]],48),band,tube)
    tube.position.copy(scenePoint(l.axisX,l.y,loaderTubeBottom(0)))
    group.add(tube)
    return tube
  })
  let last=''
  function update(raise?: number[]){
    const key=(raise??[]).join(',')
    if(key===last)return false
    last=key
    tubes.forEach((tube,i)=>{tube.position.y=meters(loaderTubeBottom(raise?.[i]??0))})
    return true
  }
  return {group,update}
}

export function pieceInstances() {
  const group=new T.Group()
  const opaque=material(0x3e4148,.13,.45)
  const clear=new T.MeshPhysicalMaterial({color:0xc4ced6,opacity:.3,transparent:true,roughness:.08,metalness:0,ior:1.49,
    clearcoat:1,clearcoatRoughness:.06,specularIntensity:1,depthWrite:false})
  const poly=new T.MeshPhysicalMaterial({color:0xffffff,metalness:.018,roughness:.42,clearcoat:.31,clearcoatRoughness:.32,specularIntensity:.60})
  const half=facetedLathe([[0,0],[35,0],[39.85,3],[40.15,5],[39.7,7.7],[37.5,9.2],[33.5,11],[30,15],[26,30],
    [23,44],[20.7,56],[18,66],[17.8,80.4],[16.6,82.1],[14,82.5],[0,82.5]],16,64,1.1)
  const cupProfile=[[29.5,0],[30.4,2],[30.9,12],[32.5,34],[34,53],[37,70],[39.1,75],[40.1,76.3],
    [40.1,79],[39.2,81.4],[37.7,82.25],[35.5,82.25],[34.7,80.5],[34.7,77],[34,70],[31.7,53],[28.2,5],[27.5,0]]
  // Grey half: twelve molded flutes and four notches at the waist; clear half: smooth wall and rolled lip.
  const greyHalf=notches(moldRibs(sculpt(cupProfile,96),.034,12,y=>y>.012&&y<.072),4,.0085,.09)
  const clearHalf=moldRibs(sculpt(cupProfile,96),.012,6,y=>y>.012&&y<.072)
  const upper=new T.InstancedMesh(half,poly,160)
  const lower=new T.InstancedMesh(half,poly,160)
  const op=new T.InstancedMesh(greyHalf,opaque,160)
  const cp=new T.InstancedMesh(clearHalf,clear,160)
  // The waist ring between the halves shows through the clear wall.
  const waist=new T.InstancedMesh(new T.TorusGeometry(meters(28.9),meters(1.7),8,48).rotateX(Math.PI/2),opaque,160)
  for(const o of [upper,lower,op,cp,waist]) {
    o.instanceMatrix.setUsage(T.DynamicDrawUsage);o.frustumCulled=false;o.count=0;o.castShadow=o!==cp;o.receiveShadow=true;group.add(o)
  }
  const pos=new T.Vector3(), q=new T.Quaternion(), r=new T.Quaternion(), blend=new T.Quaternion()
  const scalar=new T.Vector3(1,1,1), matrix=new T.Matrix4()
  const flip=new T.Quaternion().setFromAxisAngle(new T.Vector3(1,0,0),Math.PI)
  const colors=Object.fromEntries(Object.entries(siteColors).map(([k,v])=>[k,new T.Color(v)])) as Record<Color,T.Color>
  function update(pieces:Piece[]){
    let pin=0,cup=0
    for(const p of pieces){
      pos.set(meters(p.x),meters(p.z),-meters(p.y))
      const rotation=pieceOrientation(p)
      q.set(rotation.x,rotation.y,rotation.z,rotation.w);r.copy(q).multiply(flip)
      if(p.kind==='pin'){
        upper.setMatrixAt(pin,matrix.compose(pos,q,scalar));upper.setColorAt(pin,colors[p.color])
        lower.setMatrixAt(pin++,matrix.compose(pos,r,scalar));lower.setColorAt(pin-1,colors[p.bottom])
      }else{
        const clearUp=Boolean(p.clearUp)
        blend.copy(clearUp?r:q)
        op.setMatrixAt(cup,matrix.compose(pos,blend,scalar))
        waist.setMatrixAt(cup,matrix.compose(pos,q,scalar))
        cp.setMatrixAt(cup++,matrix.compose(pos,clearUp?q:r,scalar))
      }
    }
    upper.count=lower.count=pin;op.count=cp.count=waist.count=cup
    for(const mesh of [upper,lower,op,cp,waist]) {
      mesh.instanceMatrix.needsUpdate=true
      if(mesh.instanceColor)mesh.instanceColor.needsUpdate=true
    }
  }
  return {group,update}
}
