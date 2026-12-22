import type { RouteRecordRaw } from 'vue-router'

/**
 * Owned by the PREP workstream: library, roster, encounter builder, settings/backup.
 * Paths, names and meta are part of the Phase 0 route contract in docs/CONTRACTS.md.
 */
const meta = (title: string) => ({ title, owner: 'prep', requires: 'owner', area: 'dm' }) as const
const builder = () => import('./views/EncounterBuilderView.vue')

export const prepRoutes: RouteRecordRaw[] = [
  {
    path: '/encounters',
    name: 'encounters',
    component: () => import('./views/EncountersView.vue'),
    meta: meta('Encounters'),
  },
  {
    path: '/encounters/new',
    name: 'encounter-new',
    component: builder,
    meta: meta('New encounter'),
  },
  {
    path: '/encounters/:id/edit',
    name: 'encounter-edit',
    component: builder,
    meta: meta('Edit encounter'),
  },
  {
    path: '/library',
    name: 'library',
    component: () => import('./views/LibraryView.vue'),
    meta: meta('Creature library'),
  },
  {
    path: '/library/import',
    name: 'library-import',
    component: () => import('./views/LibraryImportView.vue'),
    meta: meta('Import creature'),
  },
  {
    path: '/library/:id',
    name: 'library-creature',
    component: () => import('./views/CreatureView.vue'),
    meta: meta('Creature'),
  },
  {
    path: '/party',
    name: 'party',
    component: () => import('./views/PartyView.vue'),
    meta: meta('Party roster'),
  },
  {
    path: '/settings',
    name: 'settings',
    component: () => import('./views/SettingsView.vue'),
    meta: meta('Settings and backup'),
  },
]
