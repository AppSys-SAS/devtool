import { addAPIProvider } from '@iconify/vue'
import { createApp } from 'vue'
import pkg from '../package.json'
import App from './App.vue'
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

addAPIProvider('', { resources: [window.location.origin], path: '/icons/' })
reloadOnStaleBuild(router, import.meta.url)

const app = createApp(App)
app.use(router)
app.mount('#app')
