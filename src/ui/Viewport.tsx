import { useEffect, useMemo, useRef, useState } from 'react'
import * as T from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'
import { Line2 } from 'three/addons/lines/Line2.js'
import { LineGeometry } from 'three/addons/lines/LineGeometry.js'
import { LineMaterial } from 'three/addons/lines/LineMaterial.js'
import { buildField, contactTexture, loaderTubes, pieceInstances } from './fieldScene'
import { robotFor, type robotModel } from './robotScene'
import { halfField, startingPieces, wall, type Piece } from '../core/field'
import type { Collision } from '../core/collision'
import { createCollisionOverlay } from './CollisionOverlay'
import { defaultProfile, DEG, localToField, type Pose, type Profile } from '../core/model'
import type { Frame, Options } from '../core/simulation'

export type View = 'orbit' | 'top' | 'follow' | 'drive'
export type Quality = 'low' | 'medium' | 'high'
export type StartPicker = 'position'|'heading'
export type Layers = { planned: boolean; actual: boolean; odom: boolean; collider: boolean; objects: boolean; grid: boolean }
export type Cad = { url: string; scale: number; yaw: number; height: number }
const m = (n: number) => n / 1000
const vec = (x: number, y: number, z: number) => new T.Vector3(m(x), m(z), -m(y))
const settleDelay = 330
// Still frames are supersampled 2× per axis, up to this many pixels.
const inspectionPixelBudget = 14_000_000
const fieldExtent = m(halfField + wall.thickness + 8)
const fieldCorners = [-fieldExtent,fieldExtent].flatMap(x =>
  [-fieldExtent,fieldExtent].flatMap(z => [new T.Vector3(x,-.023,z),new T.Vector3(x,.34,z)]))
const fieldViewDirection = new T.Vector3(1.39,4.15,4.53).normalize()
const projected = new T.Vector3()

function fitField(camera:T.PerspectiveCamera,target:T.Vector3) {
  target.set(0,-.19,0)
  let near=3.3,far=20
  for(let i=0;i<18;i++){
    const distance=(near+far)/2
    camera.position.copy(target).addScaledVector(fieldViewDirection,distance)
    camera.lookAt(target)
    camera.updateMatrixWorld()
    const fits=fieldCorners.every(point=>{
      projected.copy(point).project(camera)
      return Math.abs(projected.x)<.9 && projected.y>-.90 && projected.y<.83
    })
    if(fits)far=distance
    else near=distance
  }
  camera.position.copy(target).addScaledVector(fieldViewDirection,far)
  camera.lookAt(target)
}
function mesh(geo: T.BufferGeometry, material: T.Material, x: number, y: number, z: number, parent: T.Object3D) {
  const model = new T.Mesh(geo, material)
  model.position.copy(vec(x, y, z)); model.castShadow = true; model.receiveShadow = true
  parent.add(model); return model
}
function box(w: number, l: number, h: number, x: number, y: number, z: number, material: T.Material, parent: T.Object3D) {
  return mesh(new T.BoxGeometry(m(w), m(h), m(l)), material, x, y, z, parent)
}
function segment(a: { x: number; y: number }, b: { x: number; y: number }, width: number, material: T.Material, parent: T.Object3D, z = 1) {
  const line = box(width, Math.hypot(a.x - b.x, a.y - b.y), 1.5, (a.x + b.x) / 2, (a.y + b.y) / 2, z, material, parent)
  line.rotation.y = -Math.atan2(b.x - a.x, b.y - a.y)
  line.castShadow = false
}
function release(node: T.Object3D) {
  const geometries = new Set<T.BufferGeometry>(), materials = new Set<T.Material>(), textures = new Set<T.Texture>()
  node.traverse(obj => {
    const g = obj as T.Mesh
    if (g.geometry) geometries.add(g.geometry)
    if (g.material) for (const material of Array.isArray(g.material) ? g.material : [g.material]) materials.add(material)
  })
  for (const g of geometries) g.dispose()
  for (const material of materials) {
    for (const property of Object.values(material)) if (property instanceof T.Texture) textures.add(property)
    material.dispose()
  }
  for (const texture of textures) texture.dispose()
}
function makeLine(p:Pose[],color:number,dashed=false,z=8,width=1.9,alpha=1) {
  if(p.length<2)return new T.Group()
  const geometry=new LineGeometry()
  geometry.setPositions(p.flatMap(point=>[m(point.x),m(z),-m(point.y)]))
  const material=new LineMaterial({color,linewidth:width,dashed,worldUnits:false,dashSize:.045,gapSize:.028,
    transparent:dashed||alpha<1,opacity:alpha,toneMapped:false,depthWrite:false})
  const route=new Line2(geometry,material)
  if(dashed)route.computeLineDistances()
  return route
}
type Props = {
  options: Options; frame?: Frame; frames: Frame[]; overlay?: Frame[]; realPath?: Pose[];
  /** Second, see-through robot at this frame (the simulated run beside a real one). */
  ghost?: Frame;
  /** Called every animation frame while a run or replay plays: the robot moves at the display's rate, not React's. */
  poll?: () => { frame?: Frame; ghost?: Frame } | undefined; view: View; layers: Layers; cameraCommand?: {type:'in'|'out'|'fit';serial:number};
  cad?: Cad; collision?: Collision; onStart?: (p: Pose) => void; onMeasure?: (mm: number, deg: number) => void;
  mapRotation: number; pickingStart?: StartPicker; startHeading?: number; onPickStart?: (p: Pose) => void; openingPreload?: Piece; plan?: {path:Pose[];ends:Pose[]};
}
export default function Viewport(props: Props) {
  const mount = useRef<HTMLDivElement>(null)
  const previewPieces=useMemo(()=>{
    const pieces=startingPieces(props.options.physics==='physics'?props.options.layout:'relative')
    if(props.openingPreload)pieces.push(props.openingPreload)
    return pieces
  },[props.options.layout,props.options.physics,props.openingPreload])
  const live = useRef({...props,previewPieces})
  const metrics = useRef({fps:0,draws:0})
  const [renderText, setRenderText] = useState('')
  const [error,setError] = useState('')
  useEffect(() => { live.current = {...props,previewPieces} }, [props,previewPieces])
  useEffect(() => {
    const element = mount.current!
    let renderer: T.WebGLRenderer
    try { renderer = new T.WebGLRenderer({antialias:true, alpha:true, preserveDrawingBuffer:false}) }
    catch { setError('This browser cannot create a WebGL view. The simulation itself still runs.'); return }
    renderer.setClearColor(0x101823, 0)
    renderer.outputColorSpace = T.SRGBColorSpace
    renderer.toneMapping = T.ACESFilmicToneMapping
    renderer.toneMappingExposure = .77
    renderer.shadowMap.enabled = true
    renderer.shadowMap.autoUpdate = false
    renderer.shadowMap.needsUpdate = true
    renderer.shadowMap.type = T.PCFShadowMap
    renderer.domElement.setAttribute('aria-label', 'Override 3D field')
    element.prepend(renderer.domElement)
    const scene = new T.Scene()
    const perspective=new T.PerspectiveCamera(36,1,.03,90)
    const topView=new T.OrthographicCamera(-2.25,2.25,2.25,-2.25,.03,90)
    let camera:T.PerspectiveCamera|T.OrthographicCamera=perspective
    const controls=new OrbitControls<T.PerspectiveCamera | T.OrthographicCamera>(camera,renderer.domElement)
    let ambient:ReturnType<typeof import('./ambientPass').createAmbientPass>
    let interactive:ReturnType<typeof import('./ambientPass').createInteractivePass>,interactiveSize=''
    let renderRevision=0,lastSignature='',lastSignatureChange=0
    let inspectionRendered=false,ambientRendered=false
    let viewportWidth=0,viewportHeight=0,ambientSize=''
    let fitOnResize=true
    controls.enableDamping = true
    controls.minDistance = .7; controls.maxDistance = 20; controls.maxPolarAngle = Math.PI * .491
    const light = new T.DirectionalLight(0xfff9f2,2.42)
    light.position.set(-3.5,8.2,3.2); light.castShadow=true
    // Fitted to the field and walls (±1.83 m) plus room for shadows, so a smaller map keeps the same detail.
    light.shadow.camera.left=-2.3;light.shadow.camera.right=2.3
    light.shadow.camera.top=2.3;light.shadow.camera.bottom=-2.3
    light.shadow.camera.near=.75;light.shadow.camera.far=15
    light.shadow.camera.updateProjectionMatrix()
    light.shadow.bias=-.00022;light.shadow.normalBias=.0075
    light.shadow.intensity=.86
    scene.add(light,new T.HemisphereLight(0xf2f6ff,0xb6b4b1,1.30))
    const back = new T.DirectionalLight(0xf2f6ff,.92);back.position.set(4,4.5,-3);scene.add(back)
    const environment=new RoomEnvironment()
    const generator=new T.PMREMGenerator(renderer)
    const lighting=generator.fromScene(environment,.04,.1,25,{size:1024})
    scene.environment=lighting.texture;scene.environmentIntensity=.66
    environment.dispose();generator.dispose()
    const {field,perimeter,placeables}=buildField(); scene.add(field)
    const grid = new T.GridHelper(12,24,0x8993a3,0xd3d6dc); grid.position.y=-.017; scene.add(grid)
    const route = new T.Group(), measures = new T.Group(); scene.add(route,measures)
    const headingArrow=new T.ArrowHelper(new T.Vector3(0,0,-1),new T.Vector3(),.5,0xffc448,.074,.055)
    headingArrow.visible=false
    scene.add(headingArrow)
    let collisionOverlay: ReturnType<typeof createCollisionOverlay> | undefined
    const isGeneric=(o: Options)=>o.rig?.kind==='generic'
    let robot=robotFor(live.current.options.profile,isGeneric(live.current.options))
    const shadowMaterial=new T.MeshBasicMaterial({map:contactTexture(),transparent:true,opacity:.65,toneMapped:false,depthWrite:false})
    const contact=new T.Mesh(new T.PlaneGeometry(.83,.67).rotateX(-Math.PI/2),shadowMaterial)
    scene.add(robot.robot,contact)
    let lastCommand=0
    let lastMapRotation: number | undefined
    let lastProfile: Profile = live.current.options.profile, lastView: View | undefined, lastGeneric = isGeneric(live.current.options)
    // See-through ghost robot, built when first needed.
    const ghostMaterial=new T.MeshStandardMaterial({color:0xc9a6ff,transparent:true,opacity:.34,depthWrite:false,roughness:.6,metalness:0,emissive:0x2a1a4a})
    let ghostModel: ReturnType<typeof robotModel> | undefined, ghostProfile: Profile | undefined
    const posePart=(model: ReturnType<typeof robotModel>, f: Frame, profile: Profile)=>{
      model.robot.position.copy(vec(f.pose.x,f.pose.y,0)); model.robot.rotation.y=-f.pose.heading*DEG
      model.lift.position.y=m(f.lift*profile.liftTravelMmPerTurn)
    }
    // Always the highest quality: 8K shadow map where the GPU allows it, ambient occlusion on still frames, SMAA while moving.
    // The one exception is a software renderer (no usable GPU, e.g. SwiftShader): post-processing and supersampling on the
    // CPU would stall the whole app, so it renders at native resolution without the extra passes.
    const gl=renderer.getContext(), info=gl.getExtension('WEBGL_debug_renderer_info')
    const rendererName=info?String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)):''
    const software=/swiftshader|llvmpipe|softpipe|software|basic render/i.test(rendererName)
    element.dataset.renderer=software?'software':'gpu'
    // The shadow map is redrawn every frame the robot moves: 6144 over the fitted ±2.3 m has the detail 8192 had over ±3 m, at 56 % of the cost.
    const shadowSize=software?2048:renderer.capabilities.maxTextureSize>=8192?6144:Math.min(4096,renderer.capabilities.maxTextureSize)
    light.shadow.mapSize.set(shadowSize,shadowSize)
    light.shadow.radius=3.25
    if(!software)import('./ambientPass').then(({createAmbientPass,createInteractivePass})=>{
      if(disposed)return
      ambient=createAmbientPass(renderer,scene,perspective)
      interactive=createInteractivePass(renderer,scene)
      renderRevision++
    }).catch(()=>setError('Post-processing failed to load; using standard rendering.'))
    let lastCad = '', lastCadTransform = '', cadMesh: T.Group | undefined, disposed=false
    let lastLayers = '', lastOrigin = '', lastLength = -1, lastFirst: Frame | undefined, lastOverlay: Frame[] | undefined, lastReal: Pose[] | undefined, lastLayout = ''
    let lastPlan: Props['plan']
    const objects=pieceInstances();scene.add(objects.group)
    const tubes=loaderTubes();scene.add(tubes.group)
    let priorPieces: Piece[] | undefined
    let shadowState=''
    const calculateRatio = (inspection:boolean) => {
      const native = window.devicePixelRatio
      // A software renderer draws every pixel on the CPU, so it keeps native resolution.
      const factor = inspection && !software ? 2 : 1
      const fit = Math.min(renderer.capabilities.maxTextureSize/viewportWidth,
        renderer.capabilities.maxTextureSize/viewportHeight)
      const budget = Math.sqrt(inspectionPixelBudget/(viewportWidth*viewportHeight))
      return Math.min(native * factor,fit,Math.max(native,budget))
    }
    const setRaster = (ratio:number) => {
      if(renderer.getPixelRatio()!==ratio)renderer.setPixelRatio(ratio)
      element.dataset.pixelRatio=ratio.toString()
    }
    const fitTopProjection = (angle:number) => {
      const aspect=viewportWidth/viewportHeight, theta=angle*DEG
      const span=fieldExtent*(Math.abs(Math.sin(theta))+Math.abs(Math.cos(theta)))+.32
      const vertical=span/Math.min(aspect,1)
      topView.top=vertical;topView.bottom=-vertical;topView.left=-vertical*aspect;topView.right=vertical*aspect
      topView.updateProjectionMatrix()
    }
    const resize = () => {
      const {clientWidth:w,clientHeight:h}=element
      if (!w || !h) return
      viewportWidth=w;viewportHeight=h
      element.dataset.nativePixelRatio=String(window.devicePixelRatio)
      const aspect=w/h
      perspective.aspect=aspect;perspective.updateProjectionMatrix()
      fitTopProjection(live.current.mapRotation)
      if(fitOnResize&&lastView==='orbit')fitField(perspective,controls.target)
      renderer.setSize(w,h,false)
      renderRevision++
    }
    const resizeObserver=new ResizeObserver(resize); resizeObserver.observe(element); resize()
    const keepCamera=()=>{fitOnResize=false}
    controls.addEventListener('start',keepCamera)
    const ray=new T.Raycaster(), plane=new T.Plane(new T.Vector3(0,1,0),0)
    let measureStart: Pose | undefined
    let headingAim: Pose | undefined
    const groundPoint = (clientX:number,clientY:number) => {
      const b=element.getBoundingClientRect()
      camera.updateMatrixWorld()
      ray.setFromCamera(new T.Vector2((clientX-b.left)/b.width*2-1,-(clientY-b.top)/b.height*2+1),camera)
      const out=ray.ray.intersectPlane(plane,new T.Vector3())
      if(out)return {x:Math.round(out.x*1000),y:Math.round(-out.z*1000),heading:live.current.startHeading??live.current.options.start.heading}
    }
    const usePointer = (e:MouseEvent) => {
      const tool=live.current
      if (!tool.pickingStart && !e.shiftKey && !e.altKey) return
      if (tool.pickingStart && camera!==topView) return
      const point=groundPoint(e.clientX,e.clientY)
      if(!point)return
      if (tool.pickingStart) tool.onPickStart?.(point)
      else if (e.shiftKey) tool.onStart?.(point)
      else if (!measureStart) { measureStart=point; release(measures); measures.clear();renderRevision++ }
      else {
        segment(measureStart,point,8,new T.MeshBasicMaterial({color:0xe4f3ff}),measures,13)
        live.current.onMeasure?.(Math.hypot(point.x-measureStart.x,point.y-measureStart.y), Math.atan2(point.x-measureStart.x,point.y-measureStart.y)/DEG)
        measureStart=undefined;renderRevision++
      }
    }
    const previewHeading = (e:PointerEvent) => {
      if(live.current.pickingStart!=='heading'||camera!==topView)return
      headingAim=groundPoint(e.clientX,e.clientY)
      renderRevision++
    }
    const clearHeadingPreview=()=>{
      if(!headingAim)return
      headingAim=undefined
      renderRevision++
    }
    renderer.domElement.addEventListener('click',usePointer)
    renderer.domElement.addEventListener('pointermove',previewHeading)
    renderer.domElement.addEventListener('pointerleave',clearHeadingPreview)
    let prevLimit=performance.now(), fpsFrames=0, id=0
    const render=(now:number)=>{
      id=requestAnimationFrame(render)
      const {options,view,frames,overlay,realPath,layers,cad,cameraCommand,collision,mapRotation,pickingStart,previewPieces,plan,poll}=live.current
      const polled=poll?.()
      const frame=polled?.frame??live.current.frame, ghost=polled?polled.ghost:live.current.ghost
      if(!viewportWidth||!viewportHeight)return
      if(element.dataset.nativePixelRatio!==String(window.devicePixelRatio))resize()
      const p=frame?.pose ?? options.start
      if (lastCad !== (cad?.url ?? '')) {
        lastCad = cad?.url ?? ''
        if (cadMesh) { robot.robot.remove(cadMesh); release(cadMesh); cadMesh = undefined }
        if (cad) new GLTFLoader().loadAsync(cad.url).then(gltf => {
          if (disposed || lastCad !== cad.url) {release(gltf.scene); return}
          cadMesh=gltf.scene; robot.robot.add(cadMesh); lastCadTransform=''; renderRevision++; setError('')
        }).catch(()=>{if(!disposed&&live.current.cad?.url===cad.url)setError('The GLB could not be loaded; showing the built-in robot model.')})
      }
      if (lastProfile !== options.profile || lastGeneric !== isGeneric(options)) {
        if (cadMesh) robot.robot.remove(cadMesh)
        scene.remove(robot.robot); release(robot.robot)
        lastGeneric=isGeneric(options)
        robot=robotFor(options.profile ?? defaultProfile,lastGeneric)
        scene.add(robot.robot)
        if (cadMesh) robot.robot.add(cadMesh)
        lastProfile=options.profile
        lastLayers=''; renderRevision++
      }
      for (const m of robot.stock) m.visible=!cadMesh
      if (ghost && (!ghostModel || ghostProfile !== options.profile)) {
        if (ghostModel) { scene.remove(ghostModel.robot); release(ghostModel.robot) }
        ghostModel = robotFor(options.profile ?? defaultProfile,isGeneric(options)); ghostProfile = options.profile
        const replaced=new Set<T.Material>()
        ghostModel.robot.traverse(node=>{ if (node instanceof T.Mesh) { for (const x of [node.material].flat()) replaced.add(x); node.material=ghostMaterial; node.castShadow=false; node.receiveShadow=false; node.renderOrder=2 } })
        for (const x of replaced) x.dispose()
        scene.add(ghostModel.robot)
      }
      if (ghostModel) {
        ghostModel.robot.visible = Boolean(ghost)
        if (ghost) posePart(ghostModel, ghost, options.profile)
      }
      element.dataset.ghost = ghost ? 'true' : 'false'
      if(cadMesh && cad) {
        const transform=[cad.scale,cad.yaw,cad.height].join(',')
        if(transform!==lastCadTransform) {
          cadMesh.scale.setScalar(cad.scale); cadMesh.rotation.y=-cad.yaw*DEG; cadMesh.position.y=m(cad.height); lastCadTransform=transform
        }
      }
      if(cameraCommand && cameraCommand.serial!==lastCommand){
        lastCommand=cameraCommand.serial
        if(cameraCommand.type==='fit')lastView=undefined
        else {
          fitOnResize=false
          const factor=cameraCommand.type==='in'?.82:1.22
          if(camera===topView){
            topView.zoom=T.MathUtils.clamp(topView.zoom/factor,.42,7);topView.updateProjectionMatrix()
          } else {
            const offset=camera.position.clone().sub(controls.target).multiplyScalar(factor)
            offset.setLength(T.MathUtils.clamp(offset.length(),.65,18));camera.position.copy(controls.target).add(offset)
          }
        }
      }
      if(lastView!==view){
        camera=view==='top'?topView:perspective
        controls.object=camera;controls.enableRotate=view!=='top'
        fitOnResize=view==='orbit'
        if(view==='orbit')fitField(perspective,controls.target)
        if(view==='top') {
          camera.position.set(0,7,.001);controls.target.set(0,0,0)
          topView.zoom=1;topView.updateProjectionMatrix()
        }
        if(view==='follow') {camera.position.copy(vec(p.x+1100,p.y-1700,1200));controls.target.copy(vec(p.x,p.y,200))}
        if(view==='drive') {camera.position.set(.03,1.63,4.52);controls.target.set(0,.12,0)}
        lastView=view
        element.dataset.view=view
      }
      if(lastMapRotation!==mapRotation){
        const angle=mapRotation*DEG
        topView.up.set(-Math.sin(angle),0,-Math.cos(angle))
        fitTopProjection(mapRotation)
        element.dataset.mapRotation=String(mapRotation)
        lastMapRotation=mapRotation
        clearHeadingPreview()
        renderRevision++
      }
      if(pickingStart!=='heading')clearHeadingPreview()
      const previewLength=headingAim?Math.hypot(headingAim.x-p.x,headingAim.y-p.y):0
      headingArrow.visible=pickingStart==='heading'&&previewLength>=30
      if(headingArrow.visible&&headingAim){
        headingArrow.position.copy(vec(p.x,p.y,36))
        headingArrow.setDirection(vec(headingAim.x-p.x,headingAim.y-p.y,0).normalize())
        headingArrow.setLength(m(previewLength),Math.min(.074,m(previewLength)*.35),.045)
      }
      if(view==='follow') {
        const target=vec(p.x,p.y,200)
        const shift=target.clone().sub(controls.target).multiplyScalar(.16)
        controls.target.add(shift); camera.position.add(shift)
      }
      robot.robot.position.copy(vec(p.x,p.y,0)); robot.robot.rotation.y=-p.heading*DEG
      contact.position.copy(vec(p.x,p.y,1.0));contact.rotation.y=robot.robot.rotation.y
      contact.scale.set(options.profile.widthMm/381,1,options.profile.lengthMm/508)
      robot.lift.position.y=m((frame?.lift ?? 0)*options.profile.liftTravelMmPerTurn)
      if(options.rig?.kind==='generic'){
        // Generic robot: left wheels follow the first left drive motor, right wheels the first right one.
        const sideTurns=(d?:{name:string;dir:number})=>{const sample=d&&frame?.motors[d.name];return sample?(options.rig?.drivetrain?d.dir:1)*sample.turns:0}
        const left=sideTurns(options.rig.left[0]),right=sideTurns(options.rig.right[0])
        for(let i=0;i<robot.wheels.length;i++)robot.wheels[i].rotation.x=-(i<2?left:right)*options.profile.wheelRatio*2*Math.PI
      } else {
        const names=['PIDLeft2','PIDLeft10','PIDRight11','PIDRight17']
        for(let i=0;i<robot.wheels.length;i++){
          const revolutions=frame?.motors[names[i]]?.turns??0
          robot.wheels[i].rotation.x=(i<2?1:-1)*revolutions*options.profile.wheelRatio*2*Math.PI
        }
      }
      for(let i=0;i<robot.supportWheels.length;i++){
        const a=robot.wheels[i*2],b=robot.wheels[i*2+1]
        robot.supportWheels[i].rotation.x=(a.rotation.x+b.rotation.x)/2
      }
      // Idler gears turn with their side's wheels, alternating direction along the train.
      for (const {gear,side,sign} of robot.gears) {
        const a=robot.wheels[side<0?0:2],b=robot.wheels[side<0?1:3]
        gear.rotation.x=sign*(a.rotation.x+b.rotation.x)/2
      }
      const feed=(frame?.motors.Motor3?.turns??0)*Math.PI*2
      for (const {wheel,side} of robot.intake) wheel.rotation.y=side*feed
      const layerKey=JSON.stringify(layers), originKey=JSON.stringify(options.start)
      if(lastLayers!==layerKey||lastOrigin!==originKey||lastLength!==frames.length||lastOverlay!==overlay||lastReal!==realPath||lastFirst!==frames[0]||lastLayout!==options.layout||lastPlan!==plan){
        release(route);route.clear()
        const start=options.start
        if(layers.planned&&plan) {
          route.add(makeLine(plan.path.map(p=>localToField(p,start)),0x283e5c,true,9,1.25,.72))
          for(const p of plan.ends) {
            const q=localToField(p,start)
            mesh(new T.RingGeometry(.016,.022,12).rotateX(-Math.PI/2),new T.MeshBasicMaterial({color:0x364f6c,side:T.DoubleSide}),q.x,q.y,11,route)
          }
        }
        if(layers.actual&&frames.length){
          const path=frames.map(f=>f.pose)
          route.add(makeLine(path,0x342713,false,14,4.7,.57),makeLine(path,0xffc448,false,15,2.3))
        }
        if(layers.odom && frames.length) route.add(makeLine(frames.map(f=>localToField(f.odom,start)),0x52cbe8,false,22,1.65,.92))
        if(overlay?.length) route.add(makeLine(overlay.map(f=>f.pose),0xd188f2,false,27))
        if(realPath&&realPath.length>1) route.add(makeLine(realPath,0xe3a36a,false,29,1.7,.95))
        lastLayers=layerKey;lastOrigin=originKey;lastLength=frames.length;lastFirst=frames[0];lastOverlay=overlay;lastReal=realPath;lastLayout=options.layout;lastPlan=plan
      }
      const contactField=options.layout!=='relative'&&options.physics==='physics'
      const pieces=contactField?(frame?.pieces??previewPieces):previewPieces
      if(pieces!==priorPieces){objects.update(pieces);priorPieces=pieces;renderer.shadowMap.needsUpdate=true;renderRevision++}
      if(layers.collider&&!collisionOverlay){
        collisionOverlay=createCollisionOverlay()
        scene.add(collisionOverlay.group)
      }
      if(tubes.update(contactField?frame?.loaders:undefined)){renderer.shadowMap.needsUpdate=true;renderRevision++}
      collisionOverlay?.update(layers.collider,options,p,frame?.lift??0,pieces,collision,frame?.loaders)
      perimeter.visible=contactField
      objects.group.visible=placeables.visible=tubes.group.visible=contactField&&layers.objects
      grid.visible=layers.grid
      const fieldContacts=String(perimeter.visible)
      if(element.dataset.fieldContacts!==fieldContacts)element.dataset.fieldContacts=fieldContacts
      const poseKey=[p.x,p.y,p.heading,frame?.lift,options.profile.lengthMm,options.profile.widthMm,contactField,layers.objects,cad?.url,lastCadTransform].join('|')
      if(poseKey!==shadowState) {
        renderer.shadowMap.needsUpdate=true;shadowState=poseKey
      }
      const moving=controls.update()
      const signature=[poseKey,frame?.time,ghost?.time,ghost?.pose.x,view,layerKey,originKey,frames.length,overlay?.length,realPath?.length,lastCadTransform,collision?.time,collision?.with,renderRevision].join('/')
      const changed=moving||signature!==lastSignature
      if(changed){
        lastSignature=signature;lastSignatureChange=now
        inspectionRendered=false;ambientRendered=false
        const ratio=calculateRatio(false)
        setRaster(ratio)
        if(interactive){
          const size=[viewportWidth,viewportHeight,ratio].join('/')
          if(size!==interactiveSize){interactive.setSize(viewportWidth,viewportHeight,ratio);interactiveSize=size}
          interactive.render(camera)
        }else renderer.render(scene,camera)
        fpsFrames++
        element.dataset.renderMode='interactive'
      }else if(!inspectionRendered&&now-lastSignatureChange>settleDelay){
        const ratio=calculateRatio(true)
        setRaster(ratio)
        if(ambient&&camera===perspective){
          const size=[viewportWidth,viewportHeight,ratio].join('/')
          if(size!==ambientSize){
            ambient.setSize(viewportWidth,viewportHeight,ratio)
            ambientSize=size
          }
          ambient.render()
          ambientRendered=true
        }else renderer.render(scene,camera)
        inspectionRendered=true;fpsFrames++
        element.dataset.renderMode='inspection'
      }
      if(now-prevLimit>1150){
        metrics.current={fps:Math.round(fpsFrames*1000/(now-prevLimit)),draws:renderer.info.render.calls}
        // Frames per second only mean something while the view keeps changing; a single still frame is not "1 FPS".
        const idle=now-lastSignatureChange>settleDelay||fpsFrames<3
        setRenderText(idle?(ambientRendered?'Ultra · ':inspectionRendered?'Supersampled · ':'')+Number(renderer.getPixelRatio().toFixed(2))+'× pixels':metrics.current.fps+' FPS')
        element.dataset.fps=String(metrics.current.fps)
        element.dataset.draws=String(metrics.current.draws)
        fpsFrames=0;prevLimit=now
      }
    }
    id=requestAnimationFrame(render)
    return () => {
      disposed=true; cancelAnimationFrame(id); resizeObserver.disconnect()
      renderer.domElement.removeEventListener('click',usePointer)
      renderer.domElement.removeEventListener('pointermove',previewHeading)
      renderer.domElement.removeEventListener('pointerleave',clearHeadingPreview)
      controls.dispose();ambient?.dispose();interactive?.dispose();collisionOverlay?.dispose();release(scene);light.shadow.dispose();lighting.dispose();renderer.dispose();renderer.domElement.remove()
    }
  },[])
  return <div className={'viewport-canvas'+(props.pickingStart?' picking':'')} ref={mount} data-testid="viewport">
    {error && <div role="status" className="render-error">{error}</div>}
    {renderText && <small className="fps">{renderText}</small>}
  </div>
}
