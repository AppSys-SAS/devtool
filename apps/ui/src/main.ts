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

/** The longest wait for the font of the interface before showing the interface anyway. */
const FONT_WAIT_MS = 1000

/**
 * Waits for the font of the interface, so that its first texts are not drawn while the browser hides the text of a
 * font still loading, at most {@link FONT_WAIT_MS}.
 * @returns Resolves once the font is loaded or failed, or once the wait is over.
 */
async function interfaceFontLoaded (): Promise<void> {
  await Promise.race([
    document.fonts.load('1em "Inter Variable"').catch(() => undefined),
    new Promise(resolve => {
      setTimeout(resolve, FONT_WAIT_MS)
    })
  ])
}

addAPIProvider('', { resources: [window.location.origin], path: '/icons/' })
reloadOnStaleBuild(router, import.meta.url)

const app = createApp(App)
app.use(router)
void interfaceFontLoaded().then(() => app.mount('#app'))
