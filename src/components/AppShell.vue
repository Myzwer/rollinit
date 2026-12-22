<script setup lang="ts">
import { Menu } from '@lucide/vue'
import { computed, ref } from 'vue'
import { useRoute } from 'vue-router'
import { useConnectionStore } from '@/lib/stores/connection'
import { useIdentityStore } from '@/lib/stores/identity'
import ConnectionBanner from './ConnectionBanner.vue'
import NavDrawer from './NavDrawer.vue'

/**
 * Responsive shell. DM area: hamburger + off-canvas menu. Player area: no portal chrome, just
 * the encounter title bar. Public area (sign-in): centered content. The main region is a
 * single CSS grid cell that scrolls on its own so headers/footers never clip.
 */
const route = useRoute()
const identity = useIdentityStore()
const connection = useConnectionStore()
const menuOpen = ref(false)
const area = computed(() => route.meta.area ?? 'public')
const fill = computed(() => route.meta.layout === 'fill')
</script>

<template>
  <div
    class="grid min-h-dvh grid-rows-[auto_auto_minmax(0,1fr)]"
    :class="fill ? 'md:h-dvh' : ''"
    :data-layout="fill ? 'fill' : 'default'"
  >
    <header class="flex items-center gap-3 border-b border-line bg-surface px-4 py-2">
      <button
        v-if="area === 'dm'"
        type="button"
        class="inline-flex size-touch items-center justify-center rounded-control hover:bg-raised"
        aria-label="Open menu"
        @click="menuOpen = true"
      >
        <Menu class="size-6" aria-hidden="true" />
      </button>
      <p class="font-heading text-lg">Rollinit</p>
      <p v-if="route.meta.title" class="text-muted">{{ route.meta.title }}</p>
      <p class="ml-auto flex items-center gap-3 text-sm text-muted">
        <span v-if="identity.isOwner">DM</span>
        <span v-else-if="identity.isGuest">Player</span>
        <span class="sr-only">Connection: {{ connection.status }}</span>
      </p>
    </header>
    <ConnectionBanner />
    <main
      class="grid min-h-0"
      :class="
        fill
          ? 'content-start overflow-y-auto md:content-stretch md:overflow-hidden'
          : [
              'content-start justify-items-start gap-4 overflow-y-auto p-4',
              area === 'public' ? 'place-content-center justify-items-center' : '',
            ]
      "
    >
      <slot />
    </main>
    <NavDrawer v-if="area === 'dm'" v-model:open="menuOpen" />
  </div>
</template>
