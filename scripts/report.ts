import { readFile, writeFile } from 'node:fs/promises'
import { performance } from 'node:perf_hooks'
import { parseBlocks } from '../src/core/blocks'
import { summarizeRun } from '../src/core/analysis'
import { defaultProfile, fitTiming, v32 } from '../src/core/model'
import { batch, batchStats, defaults, headless } from '../src/core/simulation'

const bytes=new Uint8Array(await readFile('public/reference/v32-legacy.v5blocks'))
const p=await parseBlocks(bytes,'Override V32')
const results={}
for(const crazy of [false,true]) {
  for(const mode of ['competition','diagnostic'] as const) {
    const name=(crazy?'Crazy':'Normal')+' '+mode
    Object.assign(results,{[name]:summarizeRun(await headless(p,{mode,crazy}))})
  }
}
Object.assign(results,{
  'Normal kinematic':summarizeRun(await headless(p,{mode:'diagnostic',physics:'kinematic'})),
  'Reference diagnostic':summarizeRun(await headless(p,{mode:'diagnostic',physics:'kinematic',source:'reference'})),
})
const start=performance.now()
const rows=await batch(p,{...defaults,profile:defaultProfile,mode:'diagnostic'},100)
const batchSeconds=(performance.now()-start)/1000
const report={
  source:p.hash, imported:{counts:p.counts,procedures:Object.keys(p.procedures).length,events:p.events.length,issues:p.issues},
  results,batch:{count:rows.length,wallS:batchSeconds,stats:batchStats(rows),rows},
  calibration:{lift:fitTiming(v32.historical.liftTurns),intake:fitTiming(v32.historical.intakeTurns)},
  environment:{node:process.version,platform:process.platform,arch:process.arch,runUtc:new Date().toISOString()},
}
const output=process.argv[2]
if(output)await writeFile(output,JSON.stringify(report,null,2)+'\n')
else console.log(JSON.stringify(report,null,2))
