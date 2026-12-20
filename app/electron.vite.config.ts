import { resolve } from 'path'
import { copyFileSync, mkdirSync, existsSync } from 'fs'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import react from '@vitejs/plugin-react'

function copySqlWasmPlugin() {
  return {
    name: 'copy-sql-wasm',
    closeBundle() {
      const src = resolve(__dirname, 'node_modules/sql.js/dist/sql-wasm.wasm')
      const dstDir = resolve(__dirname, 'out/main')
      if (existsSync(src)) {
        mkdirSync(dstDir, { recursive: true })
        copyFileSync(src, resolve(dstDir, 'sql-wasm.wasm'))
      }
    }
  }
}

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin(), copySqlWasmPlugin()],
    resolve: {
      alias: {
        '@shared': resolve('src/shared'),
        '@main': resolve('src/main')
      }
    }
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
    resolve: {
      alias: {
        '@shared': resolve('src/shared')
      }
    }
  },
  renderer: {
    root: resolve('src/renderer'),
    css: {
      postcss: {
        plugins: []
      }
    },
    resolve: {
      alias: {
        '@shared': resolve('src/shared'),
        '@renderer': resolve('src/renderer/src')
      }
    },
    plugins: [react()]
  }
})
