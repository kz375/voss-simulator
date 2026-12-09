import { test } from 'vitest'
import RAPIER from '@dimforge/rapier3d-compat'
test('params', async () => {
  await RAPIER.init()
  const w = new RAPIER.World({ x: 0, y: -9.81, z: 0 })
  const ip: any = w.integrationParameters
  const proto = Object.getOwnPropertyNames(Object.getPrototypeOf(ip))
  console.log('IP', proto.join(','))
  console.log('VER', (RAPIER as any).version?.())
})
