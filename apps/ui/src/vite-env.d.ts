/// <reference types="vite/client" />

declare module 'markdown-it-emoji/lib/data/full.mjs' {
  const shortcodes: Record<string, string>
  export default shortcodes
}

declare module '*.vue' {
  import type { DefineComponent } from 'vue'
  const component: DefineComponent
  export default component
}
