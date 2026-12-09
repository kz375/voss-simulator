import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'
import { parseBlocks, routeSteps } from '../src/core/blocks'
import { halfField } from '../src/core/field'
import { competitionStackCheckStart, defaultProfile, idealRoute, routeForSource, v32 } from '../src/core/model'
import { Hardware, Motor, preparePhysics } from '../src/core/plant'
import { DT, headless } from '../src/core/simulation'

const program = parseBlocks(new Uint8Array(readFileSync('public/reference/v32.v5blocks')), 'Override V32')

test('当前比赛积木进入 Match，带 Preload 完成 11 步',async()=>{
  const source=await program
  expect(source.hash).toBe(v32.sources.blocks)
  expect(source.issues).toEqual([])
  expect(source.counts).toEqual({active:7348,disabled:14,supported:7348})
  expect([...new Set([...routeSteps(source).values()].map(step=>step.step))]).toHaveLength(11)
  const route=routeForSource(source.hash)!
  expect(idealRoute(route).ends).toHaveLength(11)
  const replay=await headless(source,{layout:'match',start:competitionStackCheckStart})
  expect(replay.status).toBe('15 s limit')
  expect(replay.duration).toBe(15)
  expect(replay.completed).toBe(true)
  expect(replay.steps.map(step=>step.step)).toEqual([1,2,3,4,5,6,7,8,9,10,11])
  expect(replay.logs.filter(log=>log.code<0)).toEqual([])
  expect(replay.logs.find(log=>log.tag==='AR')?.target).toBeCloseTo(Number(route.steps[1][1]))
  expect(replay.frames[0].pieces.filter(piece=>piece.held)).toEqual([
    expect.objectContaining({id:'preload',kind:'pin',color:'red'}),
  ])
  expect(replay.frames.find(frame=>frame.pieces.some(piece=>piece.id==='preload'&&!piece.held))?.step).toBe(4)
  // V32 stops about 24 mm short of the first stack; only the old long-range catch took it in. The V36 test in
  // collision.test.ts checks that a real approach takes the stack in once the rollers reach it.
})

test('测距随朝向区分前方与侧面，Optical 读取场地实物',async()=>{
  await preparePhysics()
  const start={x:0,y:halfField-defaultProfile.lengthMm/2-50,heading:0}
  const hw=new Hardware({...defaultProfile,gpsInstalled:1,sideDistInstalled:1},start,'physics','match')
  const bare=new Hardware(defaultProfile,start,'physics','match')
  try {
    hw.update(DT,DT,-1)
    bare.update(DT,DT,-1)
    // Neither GPS14 nor the side Distance16 is fitted by default.
    expect(bare.gps().quality).toBe(0)
    expect(bare.distanceMm('Distance16')).toBeUndefined()
    expect(bare.distanceMm('Distance12')).toBeCloseTo(50,1)
    expect(hw.distanceMm('Distance12')).toBeCloseTo(50,1)
    expect(hw.distanceMm('Distance16')).not.toBeCloseTo(50)
    expect(hw.gps()).toMatchObject({x:0,heading:0,quality:100})
    expect(hw.gps().y).toBeCloseTo(start.y)
    expect(hw.optical('Optical6')).toEqual({found:true,hue:50,brightness:0})
    hw.setOpticalLight('Optical6',100)
    expect(hw.optical('Optical6').brightness).toBeGreaterThan(50)
  }finally{hw.dispose();bare.dispose()}
  const abstract=new Hardware(defaultProfile,start,'kinematic','relative')
  expect(abstract.distanceMm('Distance12')).toBeUndefined()
  expect(abstract.optical('Optical6').found).toBe(false)
  expect(abstract.gps().quality).toBe(0)
})

test('电机扭矩限制抑制加速，零扭矩无法从静止驱动',()=>{
  const spec={name:'test',port:1,rpm:100,reverse:false,resource:'Lift',sign:1}
  const rates=[0,50,100].map(torque=>{
    const motor=new Motor(spec)
    motor.setMaxTorque(torque)
    motor.spin(1)
    motor.advance(DT,DT,{maxRps:1,tau:.045,voltage:12})
    return motor.rps
  })
  expect(rates[0]).toBe(0)
  expect(rates[1]).toBeGreaterThan(0)
  expect(rates[2]).toBeGreaterThan(rates[1])
})
