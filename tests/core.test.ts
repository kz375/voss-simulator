import { readFileSync } from 'node:fs'
import { describe, expect, test } from 'vitest'
import { diffPrograms, parseBlocks, routeSteps } from '../src/core/blocks'
import { parsePython } from '../src/core/python'
import { fieldWidth, goals, startingPieces } from '../src/core/field'
import { arcLimit, defaultProfile, feet, fieldToLocal, fitTiming, idealRoute, legalRadius, localToField, motors, v32 } from '../src/core/model'
import { Hardware } from '../src/core/plant'
import { defaults, headless, perturb, Simulation } from '../src/core/simulation'

const bytes = () => new Uint8Array(readFileSync('public/reference/v32-legacy.v5blocks'))
const source = parseBlocks(bytes(), 'Override V32')

describe('V32 数据、单位与几何', () => {
  test('真实项目 SHA-256、轮组符号、覆盖数及 13 步路线', async () => {
    const p=await source
    expect(p.hash).toBe(v32.sources.legacyBlocks)
    expect(p.counts).toEqual({active:7019,disabled:5,supported:7019})
    expect(p.issues).toEqual([])
    expect(new Set([...routeSteps(p).values()].map(n=>n.step)).size).toBe(13)
    expect(p.motors).toHaveLength(11)
    expect(p.motors.filter(m=>m.resource==='Drive').map(m=>m.sign)).toEqual([-1,-1,1,1])
    expect(p.motors.every(m=>!m.reverse)).toBe(true)
    expect(diffPrograms(p,p)).toMatchObject({added:0,removed:0,changed:0,devicesChanged:false})
  })
  test('英尺混合单位与 7 / 10 英寸半径检查',()=>{
    expect([feet(1,0),feet(0,100),feet(-1,100),feet(-.5,0),feet(1.1,100)]).toEqual([304.8,100,-204.8,-152.4,435.28000000000003])
    expect(legalRadius(177.8)).toBe(false)
    expect(legalRadius(254)).toBe(true)
    expect(arcLimit(254,false)).toBeCloseTo(23.758,2)
    expect(arcLimit(254,true)).toBeCloseTo(58.195,2)
  })
  test('官方内宽、九个 Goal、程序终点与坐标换算',()=>{
    expect(fieldWidth).toBe(3566.4)
    expect(goals).toHaveLength(9)
    expect(startingPieces('match').length-startingPieces('skills').length).toBe(5)
    const last=idealRoute().ends.at(-1)!
    expect(last.x).toBeCloseTo(1159,0)
    expect(last.y).toBeCloseTo(161,0)
    expect(last.heading).toBeCloseTo(231.5)
    const start={x:205,y:100,heading:90}
    const p={x:10,y:20,heading:741}
    const recovered=fieldToLocal(localToField(p,start),start)
    expect(recovered.x).toBeCloseTo(10)
    expect(recovered.y).toBeCloseTo(20)
    expect(recovered.heading).toBeCloseTo(741)
  })
  test('每圈实际距离与程序距离分离并保留 Encoder 原方向',()=>{
    const h=new Hardware(defaultProfile,{x:0,y:0,heading:0},'kinematic','relative',motors)
    for(const spec of motors.filter(m=>m.resource==='Drive'))h.motor(spec.name).spin(spec.sign)
    for(let i=0;i<20;i++)h.update(.005,(i+1)*.005,(i+1)*.005)
    expect(h.motor('PIDLeft2').position).toBeCloseTo(-1)
    expect(h.motor('PIDRight11').position).toBeCloseTo(1)
    expect(h.encoderSides().left).toBeCloseTo(1)
    expect(h.pose.y).toBeCloseTo(155.6)
    expect(v32.hardware.controllerMmPerTurn.value).toBe(150)
  })
  test('校准以历史样本拟合并可重现随机扰动',()=>{
    expect(fitTiming(v32.historical.liftTurns)).toMatchObject({count:3})
    expect(fitTiming(v32.historical.intakeTurns).turnsPerS).toBeCloseTo(2.7778)
    expect(perturb(defaults,32)).toEqual(perturb(defaults,32))
    expect(perturb(defaults,32).profile.traction).not.toBe(perturb(defaults,33).profile.traction)
  })
})

describe('无渲染模拟与安全退出',()=>{
  test.each([false,true])('原始积木在 Rapier 中完成 13 步（Crazy=%s）',async crazy=>{
    const r=await headless(await source,{mode:'diagnostic',physics:'physics',crazy,record:false})
    expect(r.completed).toBe(true)
    expect(r.final.step).toBe(13)
    expect(r.final.vars.elevatorTarget).toBe(1.447)
    expect(r.logs.filter(x=>x.code<0)).toEqual([])
    expect(r.logs.find(x=>x.tag==='AR')?.target).toBeCloseTo(701.3)
    expect(r.duration).toBeGreaterThan(15)
    expect(r.tasks.every(x=>x.state!=='active')).toBe(true)
  })
  test('两种分帧粒度产生同一 15 秒结果并停止所有电机',async ()=>{
    const a=await Simulation.create(await source,{physics:'kinematic'})
    const b=await Simulation.create(await source,{physics:'kinematic'})
    while(!a.finished)a.step(1)
    while(!b.finished)b.step(63)
    const x=a.result(), y=b.result()
    expect(x.duration).toBe(15)
    expect(x.completed).toBe(false)
    expect(x.final).toEqual(y.final)
    expect(x.logs).toEqual(y.logs)
    expect(Object.values(x.final.motors).every(m=>m.rpm===0&&m.command===0)).toBe(true)
    expect(x.tasks.every(t=>t.state!=='active')).toBe(true)
    a.dispose();b.dispose()
  })
  test('原始 Driver 源逻辑与虚拟摇杆驱动底盘',async()=>{
    const s=await Simulation.create(await source,{mode:'driver',physics:'kinematic',record:false})
    s.hardware.axes.Axis3=65
    s.step(125)
    expect(s.frame.local.y).toBeGreaterThan(100)
    expect(s.frame.motors.PIDLeft2.mode).toBe('voltage')
    s.hardware.axes.Axis3=0
    s.hardware.buttons.add('ButtonL1')
    s.step(60)
    expect(s.frame.lift).toBeGreaterThan(.15)
    expect(s.frame.bumper).toBe(false)
    s.stop()
    s.dispose()
  })
  test('Match 西侧起点可原地左转和右转', async () => {
    const start={x:-1277,y:0,heading:0}
    for (const direction of [-1,1]) {
      const s=await Simulation.create(await source,{mode:'driver',layout:'match',start,record:false})
      try {
        s.hardware.axes.Axis1=direction*100
        s.step(180)
        expect(direction*s.frame.pose.heading).toBeGreaterThan(300)
        expect(Math.hypot(s.frame.pose.x-start.x,s.frame.pose.y-start.y)).toBeLessThan(5)
        expect(s.hardware.collisions).toEqual([])
      } finally {s.dispose()}
    }
  })
  test.each(['forward','reverse','turn','arc','invalidArc'] as const)('独立参考台架 %s',async referenceCase=>{
    const r=await headless(await source,{source:'reference',mode:'diagnostic',physics:'kinematic',referenceCase,record:false})
    expect(r.completed).toBe(true)
    expect(r.logs).toHaveLength(1)
    expect(r.logs[0].code).toBe(referenceCase==='invalidArc'?-4:1)
    if(referenceCase==='turn')expect(Math.abs(r.final.local.heading-90)).toBeLessThanOrEqual(v32.reference.turn.toleranceDeg)
    if(referenceCase==='forward')expect(r.final.local.y).toBeGreaterThan(300)
    if(referenceCase==='reverse')expect(r.final.local.y).toBeLessThan(-150)
  })
  test('Rapier 碰撞阻止车体穿过场墙，编码器继续反映电机',async()=>{
    const r=await headless(await source,{source:'reference',mode:'diagnostic',physics:'physics',layout:'match',referenceCase:'forward',
      start:{x:0,y:fieldWidth/2-410,heading:0},record:false})
    expect(r.collisions.some(c=>c.with==='North wall')).toBe(true)
    expect(r.final.local.y).toBeLessThan(200)
    expect(r.final.odom.y).toBeGreaterThan(r.final.local.y+100)
  })
})

describe('导入与编译',()=>{
  test('拒绝非法格式并定位不支持的实际积木',async()=>{
    await expect(parseBlocks(new TextEncoder().encode('{"mode":"Blocks"}'))).rejects.toThrow('VEXcode V5 Blocks')
    const json=JSON.parse(new TextDecoder().decode(bytes()))
    json.workspace=json.workspace.replace('type="v5_motion_spin_at_voltage"','type="unknown_v5_move"')
    const p=await parseBlocks(new TextEncoder().encode(JSON.stringify(json)))
    expect(p.issues.some(e=>e.type==='unknown_v5_move'&&!!e.id)).toBe(true)
    await expect(headless(p,{physics:'kinematic'})).rejects.toThrow('unsupported features')
  })
  test('受限 Python 的函数参数、循环、Event 和设备反馈',async()=>{
    const file=new TextEncoder().encode(`from vex import *
import math
brain = Brain()
left1 = Motor(Ports.PORT2, GearSetting.RATIO_6_1, False)
left2 = Motor(Ports.PORT10, GearSetting.RATIO_6_1, False)
right1 = Motor(Ports.PORT11, GearSetting.RATIO_6_1, False)
right2 = Motor(Ports.PORT17, GearSetting.RATIO_6_1, False)
event = Event()
def go(pct):
    left1.spin(REVERSE, pct, PERCENT)
    left2.spin(REVERSE, pct, PERCENT)
    right1.spin(FORWARD, pct, PERCENT)
    right2.spin(FORWARD, pct, PERCENT)
def callback():
    for i in range(3):
        wait(50, MSEC)
    go(40)
    wait(0.5, SECONDS)
    go(0)
def autonomous():
    event.broadcast_and_wait()
    print(math.sin(0.4))
def driver():
    pass
event(callback)
competition = Competition(driver, autonomous)
`)
    const p=await parsePython(file,'fixture.py')
    expect(p.issues).toEqual([])
    const r=await headless(p,{physics:'kinematic',mode:'diagnostic',record:false})
    expect(r.completed).toBe(true)
    expect(r.final.local.y).toBeCloseTo(311.2,0)
  })
  test('Python 属性和系统模块无法通过预检查',async()=>{
    const p=await parsePython(new TextEncoder().encode('import pathlib\ndef autonomous():\n    open("settings")\n'),'blocked.py')
    expect(p.issues.length).toBeGreaterThanOrEqual(2)
  })
  test('循环中的同个断点每次都能停住并继续',async()=>{
    const p=await parsePython(new TextEncoder().encode('from vex import *\ndef autonomous():\n    for i in range(3):\n        wait(0.02, SECONDS)\n'),'break.py')
    const wait=p.procedures.autonomous.body?.statement.body
    expect(wait).toBeDefined()
    const s=await Simulation.create(p,{physics:'kinematic',mode:'diagnostic'})
    try {
      s.runtime.breakpoints.add(wait!.id)
      const times:number[]=[]
      while(!s.finished&&times.length<=3){
        s.step(100)
        if(s.runtime.pauseRequested)times.push(s.time)
      }
      expect(times).toHaveLength(3)
      expect(new Set(times).size).toBe(3)
      expect(s.finished).toBe(true)
    } finally {s.dispose()}
  })
})
