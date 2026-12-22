/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Public Supabase URL (browser-safe). */
  readonly VITE_SUPABASE_URL?: string
  /** Public anon/publishable key (browser-safe by design; RLS protects data). */
  readonly VITE_SUPABASE_ANON_KEY?: string
  /** When "mock", the SPA uses in-memory mock adapters and synthetic fixtures. */
  readonly VITE_ADAPTERS?: 'mock' | 'supabase'
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
