<script setup lang="ts">
import { BookOpen, ListChecks, Settings, Users } from '@lucide/vue'
import { RouterLink } from 'vue-router'
import BaseDrawer from '@/lib/ui/BaseDrawer.vue'

/** DM off-canvas menu: Encounters, Creature Library, Party/Roster, Settings/backup. */
const open = defineModel<boolean>('open', { required: true })

const items = [
  { to: '/encounters', label: 'Encounters', icon: ListChecks },
  { to: '/library', label: 'Creature library', icon: BookOpen },
  { to: '/party', label: 'Party roster', icon: Users },
  { to: '/settings', label: 'Settings and backup', icon: Settings },
]
</script>

<template>
  <BaseDrawer v-model:open="open" title="Menu">
    <nav aria-label="Main">
      <ul class="grid gap-1">
        <li v-for="item in items" :key="item.to">
          <RouterLink
            :to="item.to"
            class="flex min-h-touch items-center gap-3 rounded-control px-3 py-2 text-base hover:bg-raised"
            active-class="bg-raised text-highlight"
            @click="open = false"
          >
            <component :is="item.icon" class="size-5 shrink-0" aria-hidden="true" />
            {{ item.label }}
          </RouterLink>
        </li>
      </ul>
    </nav>
  </BaseDrawer>
</template>
