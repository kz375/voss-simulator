import { idealRoute, legacyRoute, routeForSource } from './model'
import type { Frame, Replay } from './simulation'

function nearest(frames:Frame[], at:number, fallback:Frame) {
  if(!frames.length)return fallback
  let low=0,high=frames.length-1
  while(low<high){
    const mid=Math.floor((low+high)/2)
    if(frames[mid].time<at)low=mid+1
    else high=mid
  }
  if(low>0&&at-frames[low-1].time<frames[low].time-at)return frames[low-1]
  return frames[low]
}
export function analyzeSteps(run:Replay){
  const route=run.options.source==='reference'
    ? (run.options.referenceCase==='full'?legacyRoute:undefined)
    : routeForSource(run.hash)
  const ideal=route?idealRoute(route).ends:undefined
  return run.steps.map(s=>{
    const end=s.end??run.duration
    const startFrame=nearest(run.frames,s.start,run.final), frame=nearest(run.frames,end,run.final)
    const logged=run.logs.filter(l=>l.step===s.step)
    const motions=logged.filter(l=>l.tag!=='AND')
    const dominant=[...motions].sort((a,b)=>b.duration-a.duration)[0]
    const idealEnd=ideal?.[s.step-1]
    const elapsed=end-s.start
    const totalMotion=motions.reduce((sum,l)=>sum+l.duration,0)
    return {
      step:s.step, started:s.start, ended:end, elapsed, cancelled:Boolean(s.cancelled),
      groundMm:frame.distance-startFrame.distance,
      theoreticalMm:route?.steps[s.step-1] ? Number(route.steps[s.step-1][1]) : null,
      pose:frame.local, odom:frame.odom,
      positionError:idealEnd?Math.hypot(frame.local.x-idealEnd.x,frame.local.y-idealEnd.y):null,
      headingError:idealEnd?idealEnd.heading-frame.local.heading:null,
      dominant:dominant?{tag:dominant.tag,duration:dominant.duration,code:dominant.code}:null,
      overlapLowerBound:Math.max(0,totalMotion-elapsed), failures:logged.filter(l=>l.code<0),
      codes:logged.map(l=>l.tag+' '+l.code), collisions:run.collisions.filter(c=>c.time>=s.start&&c.time<end+.00001),
    }
  })
}
export function summarizeRun(run:Replay){
  const steps=analyzeSteps(run)
  const drifts=run.frames.map(f=>Math.hypot(f.local.x-f.odom.x,f.local.y-f.odom.y))
  const samples=run.frames.filter(f=>f.proportional!==null||f.mode==='AR')
  const maxErrorMm=Math.max(0,...samples.filter(f=>f.mode!=='TN').map(f=>Math.abs(f.error)))
  const maxHeadingError=Math.max(0,...samples.map(f=>Math.abs(f.headingError)))
  return {
    duration:run.duration, completed:run.completed, status:run.status, collisions:run.collisions.length,
    slot:run.final.step, failures:run.logs.filter(l=>l.code<0).length, final:run.final.local,
    odom:run.final.odom, sourceOdom:{x:run.final.vars.poseX??null,y:run.final.vars.poseY??null}, score:run.score,
    finalDrift:Math.hypot(run.final.local.x-run.final.odom.x,run.final.local.y-run.final.odom.y),
    maxDrift:Math.max(0,...drifts), maxErrorMm, maxHeadingError,
    wallS:run.wallS, longest:[...steps].sort((a,b)=>b.elapsed-a.elapsed).slice(0,4), steps,
  }
}
