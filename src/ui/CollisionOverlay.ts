import * as T from 'three'
import { ConvexGeometry } from 'three/addons/geometries/ConvexGeometry.js'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { convexSections, fieldFixtures, loaderTube, pieceOrientation, pieceShapes, robotFixtures, type Collision, type Shape } from '../core/collision'
import { loaders } from '../core/field'
import type { Piece } from '../core/field'
import { DEG, type Pose, type Profile } from '../core/model'
import type { Options } from '../core/simulation'
import { scenePoint } from './fieldScene'

const wire = (shapes: Shape[]) => {
  const geometry = shapes.flatMap(shape => {
    if (shape.shape === 'box') return [new T.BoxGeometry(shape.width/1000,shape.height/1000,shape.length/1000)]
    if (shape.shape === 'cylinder') return [new T.CylinderGeometry(shape.radius/1000,shape.radius/1000,shape.height/1000,16)]
    return convexSections(shape).map(vertices=>{
      const points: T.Vector3[]=[]
      for (let i=0;i<vertices.length;i+=3) points.push(new T.Vector3(vertices[i],vertices[i+1],vertices[i+2]))
      return new ConvexGeometry(points)
    })
  })
  const edges=geometry.map(base=>{
    const edge=new T.EdgesGeometry(base,16)
    base.dispose()
    return edge
  })
  const combined=mergeGeometries(edges)
  for (const edge of edges) edge.dispose()
  return combined
}

export function createCollisionOverlay() {
  const group = new T.Group(), fixed = new T.Group(), robot = new T.Group(), objects = new T.Group()
  const frameMaterial = new T.LineBasicMaterial({ color:0x43c8f4, transparent:true, opacity:.84 })
  const fieldMaterial = new T.LineBasicMaterial({ color:0xb194ff, transparent:true, opacity:.73 })
  const pieceMaterial = new T.LineBasicMaterial({ color:0x6ff0aa, transparent:true, opacity:.76 })
  const impactMaterial = new T.MeshBasicMaterial({ color:0xff544b, depthTest:false, toneMapped:false })
  const sphere = new T.Mesh(new T.SphereGeometry(.015, 12, 8), impactMaterial)
  const halo = new T.Mesh(new T.RingGeometry(.026, .032, 24).rotateX(-Math.PI/2), impactMaterial.clone())
  halo.material.side = T.DoubleSide
  const impact = new T.Group()
  sphere.renderOrder = halo.renderOrder = 10
  impact.add(sphere, halo)
  group.add(fixed, robot, objects, impact)

  for (const fixture of fieldFixtures()) {
    const part = new T.LineSegments(wire([fixture]), fieldMaterial)
    part.position.copy(scenePoint(fixture.x, fixture.y, fixture.z))
    if (fixture.rotation) part.quaternion.set(fixture.rotation.x, fixture.rotation.y, fixture.rotation.z, fixture.rotation.w)
    fixed.add(part)
  }
  // Each loader's tube: its wall slabs in one group, moved up and down as the tube is raised.
  const tubeWire = wire([loaderTube(loaders[0], 0)[0]])
  const tubes = loaders.map(l => {
    const part = new T.Group(), base = scenePoint(0, 0, loaderTube(l, 0)[0].z).y
    for (const f of loaderTube(l, 0)) {
      const slab = new T.LineSegments(tubeWire, fieldMaterial)
      slab.position.copy(scenePoint(f.x, f.y, f.z))
      if (f.rotation) slab.quaternion.set(f.rotation.x, f.rotation.y, f.rotation.z, f.rotation.w)
      part.add(slab)
    }
    fixed.add(part)
    return { part, l, base }
  })
  const wires = { cup:wire(pieceShapes('cup')), pin:wire(pieceShapes('pin')) }
  const byId = new Map<string, T.LineSegments>()
  let profile: Profile | undefined, layout: Options['layout'] | undefined
  let movingParts: { part: T.LineSegments; baseZ: number }[] = []
  function update(show: boolean, options: Options, pose: Pose, lift: number, pieces: Piece[], hit?: Collision, raise?: number[]) {
    group.visible = show && options.physics === 'physics'
    if (!group.visible) return
    for (const { part, l, base } of tubes) part.position.y = scenePoint(0, 0, loaderTube(l, raise?.[l.i] ?? 0)[0].z).y - base
    const fieldActive = options.layout !== 'relative'
    fixed.visible = objects.visible = fieldActive
    if (profile !== options.profile || layout !== options.layout) {
      for (const object of robot.children) (object as T.LineSegments).geometry.dispose()
      robot.clear()
      movingParts = []
      for (const fixture of robotFixtures(options.profile, options.layout)) {
        const part = new T.LineSegments(wire([fixture]), frameMaterial)
        part.position.copy(scenePoint(fixture.x, fixture.y, fixture.z))
        if (fixture.rotation) part.quaternion.set(fixture.rotation.x, fixture.rotation.y, fixture.rotation.z, fixture.rotation.w)
        robot.add(part)
        if (fixture.moving) movingParts.push({ part, baseZ:part.position.y })
      }
      profile = options.profile
      layout = options.layout
    }
    robot.position.copy(scenePoint(pose.x, pose.y, 0))
    robot.rotation.y = -pose.heading * DEG
    for (const { part, baseZ } of movingParts) part.position.y = baseZ + lift * options.profile.liftTravelMmPerTurn/1000
    if (fieldActive) {
      const ids = new Set<string>()
      for (const piece of pieces) {
        if (piece.held) continue
        ids.add(piece.id)
        let object = byId.get(piece.id)
        if (!object) {
          object = new T.LineSegments(wires[piece.kind], pieceMaterial)
          byId.set(piece.id, object)
          objects.add(object)
        }
        object.position.copy(scenePoint(piece.x, piece.y, piece.z))
        const q = pieceOrientation(piece)
        object.quaternion.set(q.x, q.y, q.z, q.w)
      }
      for (const [id, object] of byId) if (!ids.has(id)) {
        objects.remove(object)
        byId.delete(id)
      }
    }
    impact.visible = Boolean(hit?.point)
    if (hit?.point) impact.position.copy(scenePoint(hit.point.x, hit.point.y, hit.point.z))
  }
  function dispose() {
    for (const object of [...fixed.children, ...robot.children]) if (object instanceof T.LineSegments) object.geometry.dispose()
    tubeWire.dispose()
    wires.cup.dispose();wires.pin.dispose()
    for (const material of [frameMaterial, fieldMaterial, pieceMaterial, impactMaterial, halo.material]) material.dispose()
    sphere.geometry.dispose();halo.geometry.dispose()
    group.removeFromParent()
  }
  return { group, update, dispose }
}
