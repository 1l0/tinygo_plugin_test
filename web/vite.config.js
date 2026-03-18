import { defineConfig } from 'vite'

export default defineConfig({
  // worker.js は public/ から配信するため特別な設定不要
  server: {
    headers: {
      // SharedArrayBuffer が必要な場合に備えて COOP/COEP を設定
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Embedder-Policy': 'require-corp',
    },
  },
})
