import { createPinia } from 'pinia'
import { createApp } from 'vue'
import App from './App.vue'
import { setAdapters } from './lib/adapters/registry'
import { createMockAdapters } from './lib/adapters/mock'
import { createAppRouter } from './router'
import './styles/main.css'

/**
 * Phase 0 boots with the mock adapters (synthetic fixtures only). The production adapters
 * (Supabase auth/RPC/realtime behind `api/`) are wired by the integration lead in place of this
 * block when VITE_ADAPTERS=supabase. No real credentials or data are ever bundled.
 */
if (import.meta.env.VITE_ADAPTERS === 'supabase') {
  throw new Error('Production adapters are not implemented in Phase 0. Use VITE_ADAPTERS=mock.')
}
setAdapters(createMockAdapters({ role: 'dm' }).adapters)

createApp(App).use(createPinia()).use(createAppRouter()).mount('#app')
