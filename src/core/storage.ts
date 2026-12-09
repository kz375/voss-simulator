import { validateProfile } from './model'
import { validLoad } from './loading'
import { SIM_VERSION, type Replay } from './simulation'

const db = () => new Promise<IDBDatabase>((resolve, reject) => {
  const open = indexedDB.open('voss-studio', 1)
  open.onupgradeneeded = () => open.result.createObjectStore('documents')
  open.onerror = () => reject(open.error)
  open.onsuccess = () => resolve(open.result)
})
async function storage<T>(mode: IDBTransactionMode, operation: (s: IDBObjectStore) => IDBRequest<T>) {
  const conn = await db()
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = conn.transaction('documents', mode)
      const request = operation(tx.objectStore('documents'))
      tx.oncomplete = () => resolve(request.result)
      tx.onerror = () => reject(tx.error)
      tx.onabort = () => reject(tx.error)
    })
  } finally { conn.close() }
}
export const storeGet = <T>(key: string): Promise<T | undefined> => storage('readonly', s => s.get(key))
export const storePut = <T>(key: string, value: T) => storage('readwrite', s => s.put(value, key))
export const loadReplays = () => storeGet<{id:string; title:string; replay:Replay}[]>('replays').then(r => r ?? [])
export function download(name: string, value: unknown) {
  const text = typeof value === 'string' && !name.endsWith('.json')
  const href = URL.createObjectURL(new Blob([text ? value as string : JSON.stringify(value, null, 2)], {type: text ? 'text/plain' : 'application/json'}))
  const a = document.createElement('a'); a.href=href; a.download=name; a.click()
  setTimeout(() => URL.revokeObjectURL(href), 1000)
}
export function readReplay(value: unknown): Replay {
  if (!value || typeof value !== 'object') throw new Error('Invalid replay file')
  const r = value as Replay
  if (![SIM_VERSION,'0.1.3','0.1.2','0.1.1','0.1.0'].includes(r.version) || typeof r.program !== 'string' || !/^[a-f0-9]{64}$/.test(r.hash) ||
      !(r.duration >= 0 && r.duration <= 90) || !r.options || !r.final ||
      ![r.frames,r.logs,r.tasks,r.steps,r.collisions].every(Array.isArray) || r.frames.length > 2001 ||
      r.logs.length > 4000 || r.tasks.length > 2500 ||
      !['relative','match','skills'].includes(r.options.layout) || !['competition','skills','diagnostic','driver'].includes(r.options.mode) ||
      !['kinematic','physics'].includes(r.options.physics)) throw new Error('Replay version or data is not compatible')
  if (r.collisions.length > 1000 || r.collisions.some(c => !c || typeof c.with !== 'string' ||
      !Number.isFinite(c.time) || c.time < 0 || c.time > r.duration + 1e-8 ||
      (c.part !== undefined && typeof c.part !== 'string') ||
      [c.impulseNs,c.approachMmps].some(n=>n!==undefined&&(!Number.isFinite(n)||n<0)) ||
      (c.point !== undefined && (!c.point || ![c.point.x,c.point.y,c.point.z].every(Number.isFinite))))) throw new Error('Collision records are damaged')
  const loads = r.options.loads
  if (loads !== undefined && (!Array.isArray(loads) || loads.length > 200 || !loads.every(validLoad))) throw new Error('Loader plan is damaged')
  if (r.loaded !== undefined && (!Array.isArray(r.loaded) || r.loaded.length > 300 || !r.loaded.every(validLoad))) throw new Error('Loader record is damaged')
  if (r.rules !== undefined && (!Array.isArray(r.rules) || r.rules.length > 500 ||
      r.rules.some(n => !n || !Number.isFinite(n.time) || typeof n.rule !== 'string' || typeof n.text !== 'string'))) throw new Error('Rule checks are damaged')
  validateProfile(r.options.profile)
  const pose = (p: Replay['final']['pose']) => p && [p.x,p.y,p.heading].every(x=>typeof x==='number' && Number.isFinite(x) && Math.abs(x)<1e7)
  if (!pose(r.options.start)) throw new Error('Invalid replay start pose')
  let time = -1
  for (const f of [...r.frames,r.final]) {
    if (!f || !pose(f.pose) || !pose(f.local) || !pose(f.odom) || !Number.isFinite(f.time) || f.time < time ||
        f.time > r.duration || !Array.isArray(f.pieces) || f.pieces.length > 150 || !f.motors || !f.vars ||
        (f.loaders !== undefined && (!Array.isArray(f.loaders) || f.loaders.length !== 4 || !f.loaders.every(Number.isFinite))) ||
        f.pieces.some(p => !p || !['pin','cup'].includes(p.kind) || !['red','blue','neutral','yellow'].includes(p.color) ||
          !['red','blue','neutral','yellow'].includes(p.bottom) || (![p.x,p.y,p.z,p.angle].every(Number.isFinite) ||
            (p.orientation !== undefined && (!p.orientation || ![p.orientation.x,p.orientation.y,p.orientation.z,p.orientation.w].every(Number.isFinite)))))) throw new Error('Replay frames are damaged')
    time=f.time
  }
  return r
}
export function validateGlb(buffer: ArrayBuffer) {
  if(buffer.byteLength < 24 || buffer.byteLength > 40 * 1024 * 1024) throw new Error('Invalid GLB size (40 MiB max)')
  const view=new DataView(buffer)
  if(view.getUint32(0,true)!==0x46546c67 || view.getUint32(4,true)!==2 || view.getUint32(8,true)!==buffer.byteLength ||
     view.getUint32(16,true)!==0x4e4f534a || 20+view.getUint32(12,true)>buffer.byteLength) throw new Error('Needs a valid GLB 2.0 file')
  const data=JSON.parse(new TextDecoder().decode(new Uint8Array(buffer,20,view.getUint32(12,true))))
  if([...(data.images??[]),...(data.buffers??[])].some(a=>typeof a.uri==='string' && !a.uri.startsWith('data:')) ||
     data.extensionsRequired?.some((e:string)=>!['KHR_materials_unlit','KHR_texture_transform','KHR_mesh_quantization'].includes(e))) throw new Error('GLB has external resources or unsupported extensions')
}
