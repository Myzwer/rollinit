import { fileURLToPath, URL } from 'node:url'
import tailwindcss from '@tailwindcss/vite'
import vue from '@vitejs/plugin-vue'
import { defineConfig } from 'vite'

// The SPA is built by Vite; privileged code lives only in /api (Vercel functions).
// Only VITE_-prefixed variables are exposed to the browser bundle. Never prefix a secret.
export default defineConfig({
  plugins: [vue(), tailwindcss()],
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  envPrefix: 'VITE_',
  build: { sourcemap: false, target: 'es2022' },
})
