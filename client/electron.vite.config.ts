import { resolve } from 'node:path'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'electron-vite'

export default defineConfig(({ command }) => ({
  main: {
    build: {
      // Native Node-API modules must load from disk instead of Vite's bundle.
      rollupOptions: { external: ['ws', 'koffi', '@nut-tree-fork/nut-js'] }
    }
  },
  preload: {},
  renderer: {
    server: {
      host: '127.0.0.1',
      port: Number(process.env.DESK_RELAY_DEV_PORT ?? 5173),
      fs: { allow: [resolve('..')] }
    },
    css: { postcss: resolve('.') },
    plugins: [
      {
        name: 'desktop-csp',
        transformIndexHtml() {
          const development = command === 'serve'
          const script = development ? "'self' 'unsafe-inline'" : "'self'"
          const connect = development ? "'self' ws://127.0.0.1:*" : "'none'"
          return [{
            tag: 'meta',
            attrs: {
              'http-equiv': 'Content-Security-Policy',
              content: `default-src 'none'; script-src ${script}; style-src 'self' 'unsafe-inline'; connect-src ${connect}; img-src 'self' data:; media-src 'self' blob:; base-uri 'none'; form-action 'none'`
            },
            injectTo: 'head-prepend'
          }]
        }
      },
      react()
    ]
  }
}))
