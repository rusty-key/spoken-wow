import { resolve } from 'node:path'
import { defineConfig, mergeConfig } from 'vite'
import webConfig from './vite.web.config'

const entry = '/spoken-tauri-entry.ts'

export default defineConfig(mergeConfig(webConfig, {
  plugins: [{
    name: 'spoken-tauri-entry',
    transformIndexHtml: {
      order: 'pre',
      handler: (html: string) => html
        // Tauri sets the policy on the response so its private IPC endpoint is allowed.
        .replace(/<meta http-equiv="Content-Security-Policy"[^>]*>/, '')
        .replace('/src/main.tsx', entry)
        .replace('<body>', '<body class="tauri-preview">')
    },
    resolveId: (id: string) => id === entry ? resolve(__dirname, 'src-tauri/entry.ts') : undefined
  }],
  build: { outDir: resolve(__dirname, 'out/tauri') }
}))
