import { createPinia } from 'pinia'
import { createApp } from 'vue'
import App from './App.vue'
import { setAdapters } from './lib/adapters/registry'
import { createSupabaseAdapters } from './lib/adapters/supabase'
import { createAppRouter } from './router'
import './styles/main.css'

/**
 * Production builds always use the Supabase adapters (auth + realtime signals in the browser,
 * every read/write through `api/`). The in-memory mocks and synthetic fixtures are only loaded
 * by a development server that has not opted into `VITE_ADAPTERS=supabase`; the dynamic import
 * sits behind `import.meta.env.DEV`, so production bundles do not contain them.
 */
async function registerAdapters(): Promise<void> {
  if (import.meta.env.DEV && import.meta.env.VITE_ADAPTERS !== 'supabase') {
    const { createMockAdapters } = await import('./lib/adapters/mock')
    setAdapters(createMockAdapters({ role: 'dm' }).adapters)
    return
  }
  const url = import.meta.env.VITE_SUPABASE_URL
  const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY
  if (!url || !anonKey) {
    throw new Error('Rollinit is not configured: VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY.')
  }
  setAdapters(createSupabaseAdapters({ url, anonKey }))
}

function renderStartupError(message: string): void {
  const root = document.getElementById('app')
  if (!root) return
  const p = document.createElement('p')
  p.setAttribute('role', 'alert')
  p.style.padding = '1rem'
  p.textContent = message
  root.replaceChildren(p)
}

registerAdapters()
  .then(() => {
    createApp(App).use(createPinia()).use(createAppRouter()).mount('#app')
  })
  .catch((error: unknown) => {
    renderStartupError(error instanceof Error ? error.message : 'Rollinit failed to start.')
  })
