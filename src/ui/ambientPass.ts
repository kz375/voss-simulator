import { Box3, HalfFloatType, Vector3, WebGLRenderTarget, type PerspectiveCamera, type Scene, type WebGLRenderer } from 'three'
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js'
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js'
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js'
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js'

export function createAmbientPass(renderer:WebGLRenderer,scene:Scene,camera:PerspectiveCamera){
  if(!renderer.extensions.has('EXT_color_buffer_float'))return
  const context=renderer.getContext()
  if(!(context instanceof WebGL2RenderingContext))return
  const available=context.getInternalformatParameter(context.RENDERBUFFER,context.RGBA16F,context.SAMPLES) as Int32Array
  const samples=available?.includes(4)?4:available?.includes(2)?2:0
  const target=new WebGLRenderTarget(1,1,{type:HalfFloatType,samples})
  const composer=new EffectComposer(renderer,target)
  composer.setPixelRatio(1)
  const render=new RenderPass(scene,camera)
  const ao=new GTAOPass(scene,camera,512,512)
  const output=new OutputPass()
  ao.blendIntensity=.42
  ao.updateGtaoMaterial({radius:.13,distanceExponent:1.45,thickness:.062,scale:1,samples:12})
  ao.updatePdMaterial({radius:2.6,rings:2,samples:10})
  ao.setSceneClipBox(new Box3(new Vector3(-2.2,-.12,-2.2),new Vector3(2.2,.65,2.2)))
  composer.addPass(render);composer.addPass(ao);composer.addPass(output)
  return {
    setSize(width:number,height:number,ratio:number){
      // Keep color at inspection resolution and calculate only the occlusion mask on a smaller grid.
      composer.setSize(Math.floor(width*ratio),Math.floor(height*ratio))
      const maskRatio=Math.min(ratio,1.4)
      ao.setSize(Math.floor(width*maskRatio),Math.floor(height*maskRatio))
    },
    render(){composer.render()},
    dispose(){render.dispose();ao.dispose();output.dispose();composer.dispose()},
  }
}
