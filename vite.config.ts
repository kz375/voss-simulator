import { defineConfig } from 'vite'

export default defineConfig(({mode})=>mode==='offline' ? {
  publicDir:false,
  build:{
    cssCodeSplit:false,
    modulePreload:false,
    rolldownOptions:{output:{codeSplitting:false}},
  },
} : {})
