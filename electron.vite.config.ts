import { resolve } from 'node:path'
import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import type { Plugin } from 'vite'
import { contentSecurityPolicy } from './src/shared/csp'

const shared = { '@shared': resolve(__dirname, 'src/shared') }

// The production policy is also sent as a response header by the app:// protocol handler.
// Dev needs inline scripts for React Fast Refresh and a websocket for HMR.
function cspMeta(): Plugin {
  let dev = false
  return {
    name: 'ce-csp-meta',
    configResolved(config) {
      dev = config.command === 'serve'
    },
    transformIndexHtml(html) {
      return html.replace('__CSP__', contentSecurityPolicy(dev))
    }
  }
}

export default defineConfig({
  main: {
    resolve: { alias: shared },
    build: {
      rollupOptions: {
        // The PDF reader runs in a worker thread, so it is built as its own file next to index.js.
        input: {
          index: resolve(__dirname, 'src/main/index.ts'),
          'pdf-worker': resolve(__dirname, 'src/main/import/pdf-worker.ts')
        }
      }
    }
  },
  preload: {
    resolve: { alias: shared }
  },
  renderer: {
    resolve: {
      alias: { ...shared, '@renderer': resolve(__dirname, 'src/renderer/src') }
    },
    plugins: [react(), tailwindcss(), cspMeta()],
    build: {
      assetsInlineLimit: 0,
      minify: true
    }
  }
})
