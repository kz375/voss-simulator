import { parser } from '@lezer/python'
import type { SyntaxNode } from '@lezer/common'
import { parseBlocks, sha256, type Block, type Device, type Issue, type Procedure, type Program } from './blocks'
import { motors, type MotorSpec } from './model'

const childNodes = (n: SyntaxNode) => {
  const children: SyntaxNode[] = []
  for (let c = n.firstChild; c; c = c.nextSibling) if (c.name !== 'Comment') children.push(c)
  return children
}
const eventsType = (kind: string) => 'v5_events_when_' + kind
const builtins = new Set(['abs','round','min','max','float','int','str','len','math.sqrt','math.sin','math.cos','math.floor','math.ceil','math.atan2','math.radians','math.degrees'])
const units: Record<string,string> = { PERCENT:'pct', RPM:'rpm', TURNS:'rev', DEGREES:'deg', DPS:'dps' }
type Scope = { owner: string; args: Set<string>; global: Set<string>; local: Set<string> }
type Call = { name: string; args: SyntaxNode[]; kwargs: Record<string,SyntaxNode> }

export async function parsePython(bytes: Uint8Array<ArrayBuffer>, name: string): Promise<Program> {
  if (!bytes.length || bytes.length > 512 * 1024) throw new Error('Python file is empty or larger than 512 KiB')
  const source = new TextDecoder('utf-8',{fatal:true}).decode(bytes)
  const tree = parser.parse(source)
  const location = (node: SyntaxNode) => 'py:' + (source.slice(0,node.from).split('\n').length) + ':' + (node.from - source.lastIndexOf('\n',node.from-1))
  const read = (node?: SyntaxNode) => node ? source.slice(node.from,node.to).trim() : ''
  const issues: Issue[] = []
  const fingerprints: Program['fingerprints'] = Object.create(null)
  const procedures: Program['procedures'] = Object.create(null)
  const variables: Program['variables'] = Object.create(null)
  const devices: Device[] = []
  const specs = new Map(motors.map(m=>[m.name,m]))
  const aliases = new Map<string,string>()
  const brains = new Set<string>()
  const controllers = new Set<string>()
  const gyros = new Set<string>()
  const bumpers = new Set<string>()
  const topics = new Set<string>()
  const events: Block[] = []
  const counts = {active:0,disabled:0,supported:0}
  const disabled: Block[] = []
  const functions = new Map<string,SyntaxNode>()
  const top = childNodes(tree.topNode)
  const global: Scope = {owner:'module',args:new Set(),global:new Set(),local:new Set()}
  const addIssue = (node: SyntaxNode, owner: string, reason: string) => issues.push({id:location(node),type:node.name,owner,reason})
  let serial=0
  let omitted = 0
  function make(node: SyntaxNode, type: string, field: Block['field'] = {}, value: Block['value'] = {}, statement: Block['statement'] = {}, mutation: Block['mutation'] = {}): Block {
    if (serial++ > 25000) throw new Error('Python program is too large')
    const id=location(node)+'#'+serial
    fingerprints[id]=JSON.stringify([type,read(node).slice(0,4000),field])
    counts.active++
    if(type!=='py_unsupported')counts.supported++
    return { id,type,disabled:false,field,fieldId:{},value,statement,mutation }
  }
  const unsupported = (node: SyntaxNode, scope: Scope, why: string) => {
    if (issues.length<300) addIssue(node,scope.owner,why)
    else omitted++
    return make(node,'py_unsupported')
  }
  const lit=(node:SyntaxNode,v:string,type:'number'|'text'|'bool'='number')=>make(node,'py_literal',{value:v,kind:type})
  const link=(blocks:(Block|undefined)[])=>{
    const list=blocks.filter((b):b is Block=>Boolean(b))
    for(let i=0;i<list.length-1;i++)list[i].next=list[i+1]
    return list[0]
  }
  function call(node:SyntaxNode):Call {
    const [callee,argumentsNode]=childNodes(node)
    const raw=argumentsNode ? childNodes(argumentsNode).filter(n=>!['(',')',','].includes(n.name)) : []
    const args:SyntaxNode[]=[],kwargs:Record<string,SyntaxNode>=Object.create(null)
    for(let i=0;i<raw.length;i++){
      if(raw[i+1]?.name==='AssignOp'&&raw[i+2]){kwargs[read(raw[i])]=raw[i+2];i+=2}
      else args.push(raw[i])
    }
    return {name:read(callee),args,kwargs}
  }
  function blockVars(node:SyntaxNode, scope:Scope, depth=0) {
    if (depth>96) throw new Error('Python statements nested too deeply')
    const cs=childNodes(node)
    if(node.name==='FunctionDefinition')return
    if(node.name==='ScopeStatement') {
      if(read(cs[0])!=='global')addIssue(node,scope.owner,'Only global declarations are supported')
      for(const c of cs.filter(c=>c.name==='VariableName'))scope.global.add(read(c))
    }
    if(['AssignStatement','UpdateStatement'].includes(node.name)&&cs[0]?.name==='VariableName') {
      scope.local.add(read(cs[0]))
    }
    if(node.name==='ForStatement'&&cs[1]?.name==='VariableName')scope.local.add(read(cs[1]))
    for(const c of cs)blockVars(c,scope,depth+1)
  }
  function variable(node:SyntaxNode, scope:Scope, name:string) {
    const local=scope.args.has(name)||(scope.owner!=='module'&&scope.local.has(name)&&!scope.global.has(name))
    return make(node,'py_variable',{name,local:String(local)})
  }
  function expr(node: SyntaxNode|undefined, scope: Scope, depth=0):Block|undefined {
    if(!node)return undefined
    if(depth>100)throw new Error('Python expression nested too deeply')
    const cs=childNodes(node), txt=read(node), one=(c:SyntaxNode)=>expr(c,scope,depth+1)
    switch(node.name){
      case 'Number': return Number.isFinite(Number(txt.replaceAll('_','')))?lit(node,txt.replaceAll('_','')):unsupported(node,scope,'Only finite real numbers are supported')
      case 'Boolean': return lit(node,txt,'bool')
      case 'String': {
        if(!/^(['"])(?:\\.|[^\\\r\n])*\1$/.test(txt))return unsupported(node,scope,'Only single-line strings are supported')
        return lit(node,txt.slice(1,-1).replace(/\\([nrt'"\\])/g,(_,$1:string)=>({n:'\n',r:'\r',t:'\t'}[$1]??$1)),'text')
      }
      case 'VariableName':
        if(['SECONDS','MSEC','PERCENT','RPM','TURNS','DEGREES','DPS','VOLT','FORWARD','REVERSE','COAST','BRAKE','HOLD','PRIMARY','PARTNER'].includes(txt))return lit(node,txt,'text')
        return variable(node,scope,txt)
      case 'ParenthesizedExpression':return one(cs[1])
      case 'UnaryExpression':return make(node,'py_unary',{op:read(cs[0])},{value:one(cs[1])})
      case 'BinaryExpression': {
        const op=read(cs[1])
        if(cs.length!==3||!['+','-','*','/','//','%','**','and','or','==','!=','<','>','<=','>='].includes(op))return unsupported(node,scope,'Operator not supported')
        return make(node,'py_binary',{op},{left:one(cs[0]),right:one(cs[2])})
      }
      case 'MemberExpression':if(txt==='math.pi')return lit(node,String(Math.PI));break
      case 'CallExpression': {
        const c=call(node)
        if(builtins.has(c.name)&&!Object.keys(c.kwargs).length)return make(node,'py_builtin',{name:c.name},Object.fromEntries(c.args.map((n,i)=>[String(i),one(n)])))
        const [base,method,member]=c.name.split('.')
        const name=aliases.get(base)
        if(name&&['position','velocity','temperature','is_done'].includes(method))return make(node,({
          position:'v5_sensing_position_of_motor',velocity:'v5_sensing_velocity_of_motor',temperature:'v5_sensing_temperature_of_motor',is_done:'v5_sensing_motor_is_done',
        })[method as 'position'],{MOTOR:name,UNITS:units[read(c.args[0])]??(method==='position'?'deg':'rpm')})
        if(gyros.has(base)&&['rotation','heading','is_calibrating','gyro_rate'].includes(method))return make(node,'py_sensor',{kind:method,units:read(c.args[0])})
        if(bumpers.has(base)&&method==='pressing')return make(node,'v5_sensing_pressing_bumper',{BUMPER:'LiftBumper'})
        if(brains.has(base)&&method==='timer'&&member==='time')return make(node,'py_sensor',{kind:'timer',units:read(c.args[0])})
        if(controllers.has(base)&&member==='position'&&/^axis[1-4]$/.test(method))return make(node,'v5_sensing_position_of_controller',{AXIS:'Axis'+method.at(-1)})
        if(controllers.has(base)&&member==='pressing'&&/^button[A-Z][A-Za-z0-9]*$/.test(method))return make(node,'v5_sensing_pressing_controller',{BUTTON:'Button'+method.slice(6)})
        return unsupported(node,scope,'Call is not in the virtual API · '+c.name)
      }
    }
    return unsupported(node,scope,'Expression syntax not supported')
  }
  function event(node:SyntaxNode,kind:string,body:Block|undefined,field:Block['field']={}){
    const e=make(node,eventsType(kind),field);e.next=body;events.push(e);return e
  }
  const invoke=(node:SyntaxNode,name:string,args:Block['value'])=>make(node,'procedures_call',{},args,{},{
    proceduredefid:name,proccode:name,argumentids:JSON.stringify(Object.keys(args)),python:'true',
  })
  function st(node:SyntaxNode, scope:Scope):Block|undefined {
    const cs=childNodes(node)
    const one=(n:SyntaxNode|undefined)=>expr(n,scope)
    const body=(n:SyntaxNode|undefined)=>n&&link(childNodes(n).filter(c=>c.name!==':').map(c=>st(c,scope)))
    switch(node.name){
      case 'PassStatement':
      case 'ScopeStatement':return undefined
      case 'BreakStatement':return make(node,'v5_control_break')
      case 'ContinueStatement':return make(node,'py_continue')
      case 'ReturnStatement':return cs.length===1?make(node,'py_return'):unsupported(node,scope,'Only a bare return is supported')
      case 'AssignStatement':
      case 'UpdateStatement': {
        if(cs.length!==3||cs[0].name!=='VariableName')return unsupported(node,scope,'Only single-variable assignment is supported')
        const name=read(cs[0]), local=scope.owner!=='module'&&!scope.global.has(name)
        if(!local)variables[name]=name
        return make(node,'py_assign',{name,local:String(local),op:read(cs[1])},{value:one(cs[2])})
      }
      case 'IfStatement': {
        const conditions:Block['value']={},parts:Block['statement']={}
        let branch=1
        for(let i=0;i<cs.length;i++){
          if(['if','elif'].includes(cs[i].name)) {
            conditions['CONDITION'+branch]=one(cs[++i]);parts['SUBSTACK'+branch++]=body(cs[++i])
          } else if(cs[i].name==='else')parts.SUBSTACK_ELSE=body(cs[++i])
        }
        return make(node,'v5_control_if_elseif_else',{},conditions,parts)
      }
      case 'WhileStatement':return cs.length===3?make(node,'py_while',{}, {condition:one(cs[1])},{body:body(cs[2])}):unsupported(node,scope,'while-else is not supported')
      case 'ForStatement': {
        const c=cs[3]?.name==='CallExpression'?call(cs[3]):undefined
        if(cs.length!==5||cs[1].name!=='VariableName'||c?.name!=='range'||c.args.length!==1)return unsupported(node,scope,'Only "for name in range(count)" is supported')
        const key=read(cs[1]),local=scope.owner!=='module'&&!scope.global.has(key)
        if(!local)variables[key]=key
        return make(node,'py_for',{name:key,local:String(local)},{count:one(c.args[0])},{body:body(cs[4])})
      }
      case 'ExpressionStatement': {
        if(cs[0]?.name==='String')return undefined
        if(cs[0]?.name!=='CallExpression')return unsupported(node,scope,'Only function or device calls are supported')
        const c=call(cs[0]), [base,method,detail]=c.name.split('.')
        const args=c.args
        if(functions.has(c.name)&&!Object.keys(c.kwargs).length)return invoke(node,c.name,Object.fromEntries(args.map((a,i)=>[String(i),one(a)])))
        if(c.name==='wait')return make(node,'py_wait',{msec:String(read(args[1])==='MSEC')},{duration:one(args[0])})
        if(c.name==='print'||brains.has(base)&&method==='screen'&&detail==='print')return make(node,'py_print',{},Object.fromEntries(args.map((a,i)=>[String(i),one(a)])))
        if(brains.has(base)&&method==='screen'&&['clear_screen','set_cursor','set_font','next_row'].includes(detail))return make(node,'v5_other_comment')
        if(c.name==='Thread'&&functions.has(read(args[0])))return make(node,'v5_events_broadcast',{BROADCAST_OPTION:'thread:'+read(args[0])})
        if(topics.has(base)&&['broadcast','broadcast_and_wait'].includes(method))return make(node,'v5_events_broadcast',{BROADCAST_OPTION:base,andwait_mutator:String(method==='broadcast_and_wait')})
        if(gyros.has(base)&&method==='calibrate')return make(node,'py_calibrate')
        const motor=aliases.get(base)
        if(motor&&['set_velocity','spin','spin_for','spin_to_position','stop','set_stopping','set_position','set_timeout'].includes(method)){
          const [direction,amount,posUnits,speed,speedUnits,wait]=args
          return make(node,'py_motor',{motor,method},Object.fromEntries([
            ['0',one(direction)],['1',one(amount)],['2',one(posUnits)],['3',one(speed)],['4',one(speedUnits)],['5',one(wait)],
            ...Object.entries(c.kwargs).map(([k,v])=>[k,one(v)]),
          ]))
        }
        return unsupported(node,scope,'Virtual API not supported · '+c.name)
      }
    }
    return unsupported(node,scope,'Statement syntax not supported')
  }
  for(const n of top.filter(n=>n.name==='FunctionDefinition')) {
    const name=read(n.getChild('VariableName')??undefined)
    if(!name||functions.has(name))addIssue(n,'module','Duplicate function name')
    functions.set(name,n)
  }
  const moduleBlocks:SyntaxNode[]=[]
  let auto='', driver=''
  for(const n of top){
    const cs=childNodes(n), txt=read(n)
    if(n.name==='FunctionDefinition')continue
    if(n.name==='ImportStatement'){
      if(!['from vex import *','import math','import vex'].includes(txt))addIssue(n,'module','Python import is not allowed')
      continue
    }
    const callNode = n.name==='AssignStatement'?cs[2]:n.name==='ExpressionStatement'?cs[0]:undefined
    if(callNode?.name==='CallExpression') {
      const {name,args}=call(callNode), alias=read(cs[0])
      if(name==='Competition'){driver=read(args[0]);auto=read(args[1]);continue}
      if(name==='Brain'){brains.add(alias);continue}
      if(name==='Controller'){controllers.add(alias);continue}
      if(name==='Event'){topics.add(alias);continue}
      if(name==='Inertial'&&read(args[0])==='Ports.PORT21'){gyros.add(alias);devices.push({name:alias,port:[21],type:'Inertial',settings:{}});continue}
      if(name==='Bumper'&&/\.h$/i.test(read(args[0]))){bumpers.add(alias);devices.push({name:alias,port:[8],type:'Bumper',settings:{}});continue}
      if(name==='Motor'){
        const raw=Number(read(args[0]).match(/^Ports\.PORT(\d+)$/)?.[1])
        const gear:Record<string,number>={'GearSetting.RATIO_6_1':600,'GearSetting.RATIO_18_1':200,'GearSetting.RATIO_36_1':100}
        const rpm=gear[read(args[1])]??(args[1]?NaN:200)
        const declared=motors.find(m=>m.name===alias)??motors.find(m=>m.port===raw)
        if(!declared||!rpm||![0,1].includes(args[2]?Number(read(args[2])==='True'):0)){
          addIssue(n,'module','Python devices must use the robot motors and standard cartridges')
        }else{
          aliases.set(alias,declared.name)
          const spec:MotorSpec={...declared,port:raw,rpm,reverse:read(args[2])==='True'}
          specs.set(declared.name,spec)
          devices.push({name:alias,port:[raw],type:'Motor',settings:{rpm:String(rpm),reverse:String(spec.reverse)}})
        }
        continue
      }
    }
    moduleBlocks.push(n)
  }
  if(new Set([...specs.values()].map(m=>m.port)).size!==specs.size||[...specs.values()].some(m=>!(m.port>=1&&m.port<=21)||m.port===21)) addIssue(tree.topNode,'module','Motor port conflict or out of range')
  if(!auto&&functions.has('autonomous'))auto='autonomous'
  if(!auto&&functions.has('onevent_autonomous_0'))auto='onevent_autonomous_0'
  for(const [name,node] of functions) {
    const params=node.getChild('ParamList'), main=node.getChild('Body')
    const p=params?childNodes(params).filter(x=>!['(',')',','].includes(x.name)):[]
    if(p.some(x=>x.name!=='VariableName'))addIssue(node,name,'Defaults, unpacking and type hints are not supported')
    const args=p.filter(x=>x.name==='VariableName').map(x=>read(x))
    const scope:Scope={owner:name,args:new Set(args),local:new Set(),global:new Set()}
    if(main)blockVars(main,scope)
    procedures[name]={id:name,name,args,body:main?link(childNodes(main).filter(n=>n.name!==':').map(n=>st(n,scope))):undefined}
    if(!args.length)event(node,'broadcasted',invoke(node,name,{}),{BROADCAST_OPTION:'thread:'+name})
  }
  const moduleRuntime: (Block|undefined)[]=[]
  for(const n of moduleBlocks){
    const cs=childNodes(n), node=n.name==='ExpressionStatement'?cs[0]:undefined
    if(node?.name==='CallExpression'){
      const c=call(node), [base,method]=c.name.split('.'), callback=read(c.args[0])
      if(topics.has(base)&&!method&&functions.has(callback)){event(n,'broadcasted',invoke(n,callback,{}),{BROADCAST_OPTION:base});continue}
      if(bumpers.has(base)&&method==='pressed'&&functions.has(callback)){event(n,'bumper',invoke(n,callback,{}),{BUMPER:'LiftBumper',EVENTTYPE:'pressed'});continue}
    }
    moduleRuntime.push(st(n,global))
  }
  const initial=link(moduleRuntime)
  if(initial)event(tree.topNode,'started',initial)
  let route: Block|undefined
  if(functions.has(auto))route=event(functions.get(auto)!,'autonomous',invoke(functions.get(auto)!,auto,{}))
  else addIssue(tree.topNode,'module','No supported Competition autonomous callback found')
  if(functions.has(driver))event(functions.get(driver)!,'driver',invoke(functions.get(driver)!,driver,{}))
  if(tree.topNode.type.isError||tree.toString().includes('⚠'))addIssue(tree.topNode,'module','Python syntax error')
  if(omitted)issues.push({id:'',type:'parser',owner:'module',reason:omitted+' more incompatible items'})
  events.push(...disabled)
  return { name,kind:'python',hash:await sha256(bytes),format:'Python AST',version:'Restricted VEX API',devices,motors:[...specs.values()],procedures,events,route,issues,counts,variables,fingerprints }
}

export async function parseProgram(bytes:Uint8Array<ArrayBuffer>,name:string) {
  if (/\.py$/i.test(name))return parsePython(bytes,name)
  return parseBlocks(bytes,name)
}
