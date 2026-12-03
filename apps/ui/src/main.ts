import { addAPIProvider } from '@iconify/vue'
import { createApp } from 'vue'
import pkg from '../package.json'
import App from './App.vue'
import { ABOUT_TEXT } from './lib/about'
import { reloadOnStaleBuild } from './lib/stale-build'
import router from './router'
import './stores/appearance'
import './style.css'

declare global {
  interface Window {
    devtool?: {
      version: string
    }
  }
}

window.devtool = {
  version: pkg.version
}

console.info(ABOUT_TEXT)

addAPIProvider('', { resources: [window.location.origin], path: '/icons/' })
reloadOnStaleBuild(router, import.meta.url)

const app = createApp(App)
app.use(router)
app.mount('#app')
