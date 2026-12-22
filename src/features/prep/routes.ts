import type { RouteRecordRaw } from 'vue-router'

/**
 * Owned by the PREP workstream: library, roster, encounter builder, settings/backup.
 * Replace the placeholder components with real views; keep paths, names and meta stable
 * (they are part of the Phase 0 route contract in docs/CONTRACTS.md).
 */
const placeholder = () => import('@/views/RoutePlaceholder.vue')
const meta = (title: string) => ({ title, owner: 'prep', requires: 'owner', area: 'dm' }) as const

export const prepRoutes: RouteRecordRaw[] = [
  { path: '/encounters', name: 'encounters', component: placeholder, meta: meta('Encounters') },
  {
    path: '/encounters/new',
    name: 'encounter-new',
    component: placeholder,
    meta: meta('New encounter'),
  },
  {
    path: '/encounters/:id/edit',
    name: 'encounter-edit',
    component: placeholder,
    meta: meta('Edit encounter'),
  },
  { path: '/library', name: 'library', component: placeholder, meta: meta('Creature library') },
  {
    path: '/library/import',
    name: 'library-import',
    component: placeholder,
    meta: meta('Import creature'),
  },
  {
    path: '/library/:id',
    name: 'library-creature',
    component: placeholder,
    meta: meta('Creature'),
  },
  { path: '/party', name: 'party', component: placeholder, meta: meta('Party roster') },
  {
    path: '/settings',
    name: 'settings',
    component: placeholder,
    meta: meta('Settings and backup'),
  },
]
