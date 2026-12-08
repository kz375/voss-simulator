import { Box3, HalfFloatType, Vector3, WebGLRenderTarget, type Camera, type PerspectiveCamera, type Scene, type WebGLRenderer } from 'three'
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js'
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js'
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js'
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js'
import { SMAAPass } from 'three/addons/postprocessing/SMAAPass.js'

function floatSamples(renderer:WebGLRenderer){
  if(!renderer.extensions.has('EXT_color_buffer_float'))return
  const context=renderer.getContext()
  if(!(context instanceof WebGL2RenderingContext))return
  const available=context.getInternalformatParameter(context.RENDERBUFFER,context.RGBA16F,context.SAMPLES) as Int32Array
  return available?.includes(4)?4:available?.includes(2)?2:0
}

/** Still frames: supersampled color with ground-truth ambient occlusion. */
export function createAmbientPass(renderer:WebGLRenderer,scene:Scene,camera:PerspectiveCamera){
  if(floatSamples(renderer)===undefined)return
  // The frame is already supersampled, so no MSAA here (it would cost several times the memory for little gain).
  const target=new WebGLRenderTarget(1,1,{type:HalfFloatType,samples:0})
  const composer=new EffectComposer(renderer,target)
  composer.setPixelRatio(1)
  const render=new RenderPass(scene,camera)
  const ao=new GTAOPass(scene,camera,512,512)
  const output=new OutputPass()
  ao.blendIntensity=.46
  ao.updateGtaoMaterial({radius:.12,distanceExponent:1.45,thickness:.06,scale:1,samples:16})
  ao.updatePdMaterial({radius:2.4,rings:3,samples:16})
  ao.setSceneClipBox(new Box3(new Vector3(-2.6,-.12,-2.6),new Vector3(2.6,.7,2.6)))
  composer.addPass(render);composer.addPass(ao);composer.addPass(output)
  return {
    setSize(width:number,height:number,ratio:number){
      composer.setSize(Math.floor(width*ratio),Math.floor(height*ratio))
      // The occlusion mask is smooth, so it is calculated on a grid of at most 2× CSS pixels.
      const maskRatio=Math.min(ratio,2)
      ao.setSize(Math.floor(width*maskRatio),Math.floor(height*maskRatio))
    },
    render(){composer.render()},
    dispose(){render.dispose();ao.dispose();output.dispose();composer.dispose();target.dispose()},
  }
}

/** Frames while the camera or robot moves: native resolution, MSAA plus SMAA for edges inside shading. */
export function createInteractivePass(renderer:WebGLRenderer,scene:Scene){
  const available=floatSamples(renderer)
  if(available===undefined)return
  // On a high-density screen the pixels are already small: SMAA alone smooths the edges and MSAA would only cost time.
  const samples=window.devicePixelRatio>=2?0:available
  const target=new WebGLRenderTarget(1,1,{type:HalfFloatType,samples})
  const composer=new EffectComposer(renderer,target)
  composer.setPixelRatio(1)
  const render=new RenderPass(scene,undefined as unknown as Camera)
  const output=new OutputPass()
  const smaa=new SMAAPass()
  composer.addPass(render);composer.addPass(smaa);composer.addPass(output)
  return {
    setSize(width:number,height:number,ratio:number){composer.setSize(Math.floor(width*ratio),Math.floor(height*ratio))},
    render(camera:Camera){render.camera=camera;composer.render()},
    dispose(){render.dispose();output.dispose();smaa.dispose();composer.dispose();target.dispose()},
  }
}
