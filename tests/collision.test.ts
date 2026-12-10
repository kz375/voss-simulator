import { readFileSync } from 'node:fs'
import { beforeAll, describe, expect, test } from 'vitest'
import { parseBlocks, type Program } from '../src/core/blocks'
import { preloadId } from '../src/core/collision'
import { goals, halfField, loaders, nestedPinOffsetMm, startingPieces } from '../src/core/field'
import { defaultProfile, firstStackCheckStart, origin } from '../src/core/model'
import { Hardware, preparePhysics } from '../src/core/plant'
import { defaults, DT, Simulation, headless, v32PreloadAlliance } from '../src/core/simulation'
import { readReplay } from '../src/core/storage'

let program: Program
beforeAll(async () => {
  program = await parseBlocks(new Uint8Array(readFileSync('public/reference/v32-legacy.v5blocks')))
})

describe('Match 实体碰撞', () => {
  test('开局叠放赛件两秒内不被碰撞解算弹散', async () => {
    const placed = startingPieces('match')
    const s = await Simulation.create(program, { layout:'match', mode:'driver' })
    try {
      const pieces = s.frame.pieces
      expect(pieces).toHaveLength(73)
      const maxDrift = Math.max(...pieces.map((p,i)=>Math.hypot(p.x-placed[i].x,p.y-placed[i].y)))
      expect(maxDrift).toBeLessThan(5)
      expect(pieces.filter(p=>p.goal)).toHaveLength(5)
      expect(pieces.filter(p=>p.stackOn)).toHaveLength(16)
      expect(s.hardware.collisions).toEqual([])
    } finally { s.dispose() }
  })

  test.each(['goal','loader'] as const)('接触 %s 阻挡真实位移并记录接触点', async type => {
    const g = goals[4], l = loaders[0]
    const start = type==='goal' ? { x:g.x, y:g.y-500, heading:0 } : { x:-halfField+543, y:l.y, heading:-90 }
    const r = await headless(program, { layout:'match', source:'reference', referenceCase:'forward', mode:'diagnostic', start })
    const hit = r.collisions.find(c=>c.with===(type==='goal'?g.id:'Loader 1'))
    expect(hit?.part).toBe('Claw')
    expect(hit?.point).toBeDefined()
    expect(r.final.odom.y-r.final.local.y).toBeGreaterThan(30)
    expect(r.frames.some(frame=>Math.abs(frame.time-hit!.time)<1e-8)).toBe(true)
    expect(readReplay(JSON.parse(JSON.stringify(r))).collisions).toEqual(r.collisions)
  })

  test('空走廊没有宽相位接近误报', async () => {
    const r = await headless(program, { layout:'match', source:'reference', referenceCase:'forward',
      mode:'diagnostic', start:{ x:-1380, y:-160, heading:0 } })
    expect(r.final.local.y).toBeGreaterThan(265)
    expect(r.collisions).toEqual([])
  })

  test('升高夹爪会接触 Toggle 并在到达围栏之前停住', async () => {
    await preparePhysics()
    const start = { x:-halfField+570, y:0, heading:-90 }
    const hw = new Hardware(defaultProfile, start, 'physics', 'match')
    try {
      hw.motor('Motor4').spin(1)
      hw.motor('Motor9').spin(-1)
      // Raise the claw to the same height as before the lift was calibrated (1.92 turns at 145 mm per turn).
      let raiseSteps = 0
      // The lift coasts about 14 mm after its motors stop.
      while (raiseSteps<400 && hw.lift*defaultProfile.liftTravelMmPerTurn<1.92*145-14) hw.update(DT, raiseSteps++*DT, -1)
      hw.motor('Motor4').finish()
      hw.motor('Motor9').finish()
      hw.motor('PIDLeft2').spin(-1)
      hw.motor('PIDLeft10').spin(-1)
      hw.motor('PIDRight11').spin(1)
      hw.motor('PIDRight17').spin(1)
      for (let i=0; i<245; i++) hw.update(DT, (i+raiseSteps)*DT, i*DT)
      expect(hw.collisions.map(c=>[c.with,c.part])).toEqual([['Toggle 1','Claw']])
      expect(hw.pose.x - defaultProfile.lengthMm/2).toBeGreaterThan(-halfField+20)
    } finally { hw.dispose() }
  })

  test('A cup pinched between the robot and the wall is not launched, and neither is the robot', async () => {
    await preparePhysics()
    // Drive at full speed into the cup stack that stands against the south wall.
    const stack = startingPieces('match').filter(p => p.y < -halfField + 60 && Math.abs(p.x + 598) < 100)
    expect(stack.length).toBeGreaterThan(0)
    const h = new Hardware(defaultProfile, { x: -598, y: -halfField + 420, heading: 180 }, 'physics', 'match')
    try {
      for (let i = 0; i < 200; i++) h.update(DT, i * DT, -1)
      for (const [name, dir] of [['PIDLeft2', -1], ['PIDLeft10', -1], ['PIDRight11', 1], ['PIDRight17', 1]] as const) h.motor(name).spin(dir)
      const robotTop = Math.max(...[...h.motors.values()].filter(m => m.spec.resource === 'Drive').map(m => m.spec.rpm)) / 60 * defaultProfile.physicalMmPerTurn
      let robotFastest = 0, pieceFastest = 0, before = h.pieces.map(p => ({ ...p })), pose = h.pose
      for (let i = 0; i < 400; i++) {
        h.update(DT, (200 + i) * DT, i * DT)
        robotFastest = Math.max(robotFastest, Math.hypot(h.pose.x - pose.x, h.pose.y - pose.y) / DT)
        for (const p of h.pieces) {
          const b = before.find(x => x.id === p.id)
          if (b && !p.held) pieceFastest = Math.max(pieceFastest, Math.hypot(p.x - b.x, p.y - b.y) / DT)
        }
        before = h.pieces.map(p => ({ ...p })); pose = h.pose
      }
      // No metres-per-second launches: the robot stays near its top speed, objects a little above it.
      expect(robotFastest).toBeLessThan(robotTop * 1.3)
      expect(pieceFastest).toBeLessThan(Math.max(2200, robotTop * 1.6) * 1.05)
      // Nothing ends up through the wall.
      expect(Math.min(...h.pieces.map(p => p.y))).toBeGreaterThan(-halfField - 5)
      expect(h.pose.y).toBeGreaterThan(-halfField)
    } finally { h.dispose() }
  })

  test('同一围栏的高速冲量明显大于低速冲量，车体都停在场内', async () => {
    await preparePhysics()
    const wallImpact=(pct:number)=>{
      const h=new Hardware(defaultProfile,{x:0,y:halfField-630,heading:0},'physics','match')
      try {
        for(let i=0;i<400;i++)h.update(DT,i*DT,-1)
        for(const motor of ['PIDLeft2','PIDLeft10','PIDRight11','PIDRight17']){
          h.motor(motor).setVelocity(pct)
          h.motor(motor).spin(motor.startsWith('PIDLeft')?-1:1)
        }
        for(let i=0;i<480;i++)h.update(DT,(400+i)*DT,(i+1)*DT)
        expect(h.pose.y+defaultProfile.lengthMm/2).toBeLessThan(halfField)
        expect(h.collisions).toHaveLength(1)
        expect(h.collisions[0].with).toBe('North wall')
        return h.collisions[0]
      } finally {h.dispose()}
    }
    const slow=wallImpact(25), fast=wallImpact(90)
    expect(slow.approachMmps).toBeGreaterThan(300)
    expect(fast.approachMmps).toBeGreaterThan(1100)
    expect(fast.impulseNs).toBeGreaterThan(2*slow.impulseNs!)
    expect(fast.impulseNs).toBeLessThan(12)
  })

  test('开局嵌套的 Pin 受冲量后能从杯口脱离', async () => {
    await preparePhysics()
    const h=new Hardware(defaultProfile,{x:-885,y:-790,heading:0},'physics','match')
    try {
      for(let i=0;i<400;i++)h.update(DT,i*DT,-1)
      const pin=h.pieces.find(p=>p.id==='p23')!
      const cup=h.pieces.find(p=>p.id===pin.stackOn)!
      const start={x:cup.x,y:cup.y}
      expect(cup.kind).toBe('cup')
      h.world!.forEachRigidBody(body=>{
        const p=body.translation()
        if(Math.hypot(p.x-pin.x/1000,p.y-pin.z/1000,p.z+pin.y/1000)<.001){
          body.applyImpulse({x:.065,y:.12,z:0},true)
        }
      })
      for(let i=0;i<160;i++)h.update(DT,(400+i)*DT,(i+1)*DT)
      expect(pin.stackOn).toBeUndefined()
      expect(Math.hypot(pin.x-cup.x,pin.y-cup.y)).toBeGreaterThan(90)
      // The pin's shoulder sits snug on the lip, so a sideways flick drags the cup along and can tip it over;
      // it stays close by.
      expect(Math.hypot(start.x-cup.x,start.y-cup.y)).toBeLessThan(200)
    } finally {h.dispose()}
  })

  test('夹爪能在实际场地吸入、抬起并释放开局 Pin/Cup stack', async () => {
    await preparePhysics()
    const cupStart=startingPieces('match').find(p=>p.id==='c22')!
    // The stack stands in the intake's mouth, just short of the grip point: the rollers reach it without suction.
    const h=new Hardware(defaultProfile,{x:cupStart.x+268,y:cupStart.y,heading:270},'physics','match')
    try {
      for(let i=0;i<400;i++)h.update(DT,i*DT,-1)
      h.motor('Motor3').spin(1)
      for(let i=0;i<45;i++)h.update(DT,(400+i)*DT,(i+1)*DT)
      const cup=h.pieces.find(p=>p.id==='c22')!, pin=h.pieces.find(p=>p.id==='p23')!
      expect(cup.held).toBe(true)
      expect(pin.held).toBe(true)
      expect(pin.stackOn).toBe(cup.id)
      const lowerZ=cup.z
      h.motor('Motor4').spin(1)
      h.motor('Motor9').spin(-1)
      for(let i=0;i<60;i++)h.update(DT,(445+i)*DT,(46+i)*DT)
      expect(cup.z-lowerZ).toBeGreaterThan(35)
      expect(pin.z-cup.z).toBeCloseTo(nestedPinOffsetMm)
      h.motor('Motor3').spin(-1)
      for(let i=0;i<30;i++)h.update(DT,(505+i)*DT,(106+i)*DT)
      expect(cup.held).toBe(false)
      expect(pin.held).toBe(false)
    } finally {h.dispose()}
  })

  test('实际 15 秒程序检测到赛件碰撞，碰撞后赛件移动和旋转', async () => {
    const placed = startingPieces('match')
    const r = await headless(program, { layout:'match' })
    expect(r.duration).toBe(15)
    expect(r.collisions.some(c=>/^[cp]\d/.test(c.with))).toBe(true)
    const moved = r.final.pieces.filter(p=>{
      const start=placed.find(piece=>piece.id===p.id)
      return start&&Math.hypot(p.x-start.x,p.y-start.y)>40
    })
    expect(moved.length).toBeGreaterThan(0)
    expect(moved.some(p=>p.orientation && Math.abs(p.orientation.x)+Math.abs(p.orientation.z)>.05)).toBe(true)
    expect(r.final.pieces.every(p=>Math.abs(p.x)<halfField && Math.abs(p.y)<halfField)).toBe(true)
    expect(r.collisions.every(c=>c.point && c.time>=0 && c.time<=15)).toBe(true)
    expect(r.collisions.every(c=>c.impulseNs!>0 && c.approachMmps!>=0)).toBe(true)
  })

  // The centre goal's octagonal pedestal is wider than the gap between the intake arms. With the aligner against
  // it, the arms rest on the pedestal's sides and the lift slides up along them; the robot stays put.
  test('车身抵住中央 Goal 时，升降沿 Goal 侧面平稳上升，车身保持不动', async () => {
    await preparePhysics()
    const hw=new Hardware(defaultProfile,{x:420,y:0,heading:-90},'physics','match')
    const sides:[string,number][]=[['PIDLeft2',-1],['PIDLeft10',-1],['PIDRight11',1],['PIDRight17',1]]
    try {
      for(const [name,dir] of sides)hw.motor(name).spin(dir)
      let steps=0
      while(steps<400&&!hw.collisions.some(c=>c.with==='G9'))hw.update(DT,steps*DT,steps++*DT)
      for(let i=0;i<40;i++)hw.update(DT,steps*DT,steps++*DT)
      expect(hw.collisions.some(c=>c.with==='G9')).toBe(true)
      for(const [name] of sides)hw.motor(name).finish()
      for(let i=0;i<40;i++)hw.update(DT,steps*DT,steps++*DT)
      hw.motor('Motor4').spin(1)
      hw.motor('Motor9').spin(-1)
      let previous=hw.pose, lift=hw.lift
      for(let i=0;i<120;i++){
        hw.update(DT,steps*DT,steps++*DT)
        expect(Math.hypot(hw.pose.x-previous.x,hw.pose.y-previous.y)).toBeLessThan(8)
        expect(hw.lift).toBeGreaterThanOrEqual(lift-1e-6)
        previous=hw.pose;lift=hw.lift
      }
      // It slides up the pedestal's side until the claws reach the chamfer at its top edge.
      expect(hw.lift).toBeGreaterThan(.15)
    } finally {hw.dispose()}
  })

  // The intake catches a piece only when its rollers reach it. V36 from the user's start drives up to the first
  // stack (cup c22 with pin p23) and takes it in.
  test('V36 从实际起点开到第一组 Stack，滚轮碰到后吸入整组', async () => {
    const v36=await parseBlocks(new Uint8Array(readFileSync('public/reference/v36.v5blocks')),'Override V36 with testing PID')
    // V36's TurnPID floor is 8% of 12 V, which on the real robot (and with the fitted drive friction) stalls its turns
    // about 10 degrees short. This test is about the catch, so the drive turns freely here.
    const free={...defaultProfile,turnStartCwPct:0,turnStartCcwPct:0,turnKeepCwPct:0,turnKeepCcwPct:0,driveStartPct:0}
    const s=await Simulation.create(v36,{layout:'match',start:{x:-1525,y:8,heading:90},profile:free})
    try {
      s.step(1600)
      const picked=s.frames.find(f=>['c22','p23'].every(id=>f.pieces.find(p=>p.id===id)?.held))
      expect(picked).toBeDefined()
      expect(picked!.time).toBeGreaterThan(4)
      expect(picked!.time).toBeLessThan(8)
    } finally {s.dispose()}
  })

  test('V32 开局只持有一颗预装 Pin，随升降移动并在第 3 步释放', async () => {
    const s=await Simulation.create(program,{layout:'match',start:firstStackCheckStart})
    try {
      const initial=s.frame.pieces.filter(p=>p.held)
      expect(initial).toEqual([expect.objectContaining({id:preloadId,kind:'pin',color:'red',bottom:'yellow'})])
      expect(s.frame.pieces).toHaveLength(startingPieces('match').length+1)
      s.step(380)
      const raised=s.frame.pieces.find(p=>p.id===preloadId)!
      expect(raised.held).toBe(true)
      expect(raised.z).toBeGreaterThan(initial[0].z+60)
      expect(Math.hypot(raised.x-initial[0].x,raised.y-initial[0].y)).toBeGreaterThan(100)
      // The robot waits against Goal G1 (stopped by the aligner) until its drive step times out, then releases.
      s.step(400)
      const release=s.frames.find(f=>f.pieces.some(p=>p.id===preloadId&&!p.held))
      expect(release?.step).toBe(3)
      expect(s.frame.pieces.find(p=>p.id===preloadId)?.held).toBe(false)
      s.stop()
      expect(readReplay(JSON.parse(JSON.stringify(s.result()))).frames[0].pieces.filter(p=>p.held)).toEqual(initial)
    } finally {s.dispose()}
  })

  test('Match 蓝方和 Skills 使用对应预装颜色，独立台架维持空夹爪', () => {
    const start={x:1320,y:0,heading:270}
    expect(v32PreloadAlliance({...defaults,layout:'match',start},program.hash)).toBe('blue')
    expect(v32PreloadAlliance({...defaults,layout:'skills',start},program.hash)).toBe('red')
    expect(v32PreloadAlliance({...defaults,layout:'match',source:'reference',referenceCase:'turn'},program.hash)).toBeUndefined()
  })

  test('旧回放中的碰撞条目继续可读', async () => {
    const r = await headless(program, { layout:'match', source:'reference', referenceCase:'forward',
      mode:'diagnostic', start:{ x:0, y:halfField-410, heading:0 } })
    const previous = r.collisions.map(({time,with:id})=>({time,with:id}))
    expect(previous.length).toBeGreaterThan(0)
    expect(readReplay({...r,version:'0.1.0',collisions:previous}).collisions).toEqual(previous)
  })
})

describe('碰撞分级', () => {
  test('车身高速撞场地设施是意外撞击，夹爪接触和慢速接触算正常', async () => {
    const { collisionSeverity } = await import('../src/core/collision')
    expect(collisionSeverity({ time: 1, with: 'G1', part: 'Chassis', approachMmps: 400, impulseNs: 3 })).toBe('hit')
    expect(collisionSeverity({ time: 1, with: 'West wall', part: 'Chassis', approachMmps: 300, impulseNs: 0.5 })).toBe('hit')
    expect(collisionSeverity({ time: 1, with: 'G1', part: 'Claw', approachMmps: 0, impulseNs: 0.2 })).toBe('ok')
    expect(collisionSeverity({ time: 1, with: 'G1', part: 'Chassis', approachMmps: 0, impulseNs: 0.1 })).toBe('ok')
    expect(collisionSeverity({ time: 1, with: 'p23', part: 'Chassis', approachMmps: 835, impulseNs: 0.09 })).toBe('bump')
  })
  test('车身碰撞体离地高度和车架一致', async () => {
    const { chassisClearance, robotFixtures } = await import('../src/core/collision')
    const chassis = robotFixtures(defaultProfile, 'match').filter(f => f.id === 'Chassis' && f.shape === 'box')
    for (const f of chassis) if (f.shape === 'box') expect(f.z - f.height / 2).toBeGreaterThanOrEqual(chassisClearance - 1)
  })
})

describe('robot collision parts', () => {
  test('match the drawn robot: open frame, three wheels a side, goal aligner, sensors, moving intake', async () => {
    const { robotFixtures, driveLayout, alignerBar, collisionSeverity } = await import('../src/core/collision')
    const parts = robotFixtures(defaultProfile, 'match')
    const count = (id: string) => parts.filter(p => p.id === id).length
    // 3 omni wheels + 3 idler gears per side.
    expect(count('Wheel')).toBe(12)
    expect(parts.filter(p => p.id === 'Wheel').every(p => p.shape === 'cylinder' && p.z - p.radius > 0)).toBe(true)
    expect(count('Aligner')).toBe(3)
    expect(count('Sensor')).toBe(2)
    expect(parts.filter(p => p.moving).every(p => p.id === 'Claw' || p.id === 'Carriage')).toBe(true)
    // Nothing reaches past the robot's measured footprint except the intake's flex wheels in front.
    for (const p of parts) if (p.id !== 'Claw' && p.shape === 'box' && !p.rotation) {
      expect(Math.abs(p.x) + p.width / 2).toBeLessThanOrEqual(defaultProfile.widthMm / 2 + 1)
      expect(Math.abs(p.y) + p.length / 2).toBeLessThanOrEqual(defaultProfile.lengthMm / 2 + 1)
    }
    const { front, middle, rear } = driveLayout(defaultProfile.wheelbaseMm)
    expect(front - rear).toBeCloseTo(defaultProfile.wheelbaseMm)
    expect(middle).toBeGreaterThan(rear); expect(middle).toBeLessThan(front)
    expect(2 * alignerBar(defaultProfile.widthMm, defaultProfile.lengthMm).halfWidth).toBeCloseTo(80.8)
    expect(collisionSeverity({ time: 1, with: 'G3', part: 'Aligner', approachMmps: 400, impulseNs: 2.5 })).toBe('ok')
    expect(collisionSeverity({ time: 1, with: 'West wall', part: 'Aligner', approachMmps: 400, impulseNs: 2.5 })).toBe('hit')
  })
})
