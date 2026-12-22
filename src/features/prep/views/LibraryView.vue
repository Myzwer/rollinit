<script setup lang="ts">
import { FileJson, Search, Sparkles, Trash2 } from '@lucide/vue'
import { computed, onMounted, ref } from 'vue'
import { RouterLink } from 'vue-router'
import { useAdapters } from '@/lib/adapters/registry'
import BaseButton from '@/lib/ui/BaseButton.vue'
import BaseInput from '@/lib/ui/BaseInput.vue'
import type { CreatureRecordV1 } from '@/schemas/library'
import ConfirmDialog from '../components/ConfirmDialog.vue'
import PrepLink from '../components/PrepLink.vue'
import PrepNotice from '../components/PrepNotice.vue'
import PrepPage from '../components/PrepPage.vue'
import { matchesCreatureSearch } from '../core/creature-view'

const library = useAdapters().library
const creatures = ref<CreatureRecordV1[]>([])
const loading = ref(true)
const error = ref<string | null>(null)
const query = ref('')
const pendingDelete = ref<CreatureRecordV1 | null>(null)
const deleting = ref(false)
const notice = ref<string | null>(null)

const filtered = computed(() =>
  creatures.value
    .filter((c) => matchesCreatureSearch(c.definition, query.value))
    .sort((a, b) => a.definition.name.localeCompare(b.definition.name)),
)

async function load() {
  loading.value = true
  const res = await library.listCreatures()
  loading.value = false
  if (res.ok) creatures.value = res.value
  else error.value = res.error.message
}

const deleteOpen = computed({
  get: () => pendingDelete.value !== null,
  set: (v) => {
    if (!v) pendingDelete.value = null
  },
})

async function confirmDelete() {
  const target = pendingDelete.value
  if (!target) return
  deleting.value = true
  const res = await library.deleteCreature(target.id)
  deleting.value = false
  pendingDelete.value = null
  if (!res.ok) {
    error.value = res.error.message
    return
  }
  notice.value = `${target.definition.name} was removed from the library.`
  await load()
}

onMounted(load)
</script>

<template>
  <PrepPage title="Creature library">
    <template #actions>
      <PrepLink :to="{ name: 'library-import' }" variant="primary">
        <FileJson class="size-4" aria-hidden="true" />Import JSON
      </PrepLink>
      <PrepLink :to="{ name: 'library-import', query: { mode: 'ai' } }">
        <Sparkles class="size-4" aria-hidden="true" />AI importer
      </PrepLink>
    </template>

    <PrepNotice v-if="notice" tone="success">{{ notice }}</PrepNotice>
    <PrepNotice v-if="error" tone="error">{{ error }}</PrepNotice>

    <div class="relative max-w-md">
      <BaseInput v-model="query" label="Search" type="search" placeholder="Name, type or tactic" />
      <Search
        class="pointer-events-none absolute right-3 bottom-3 size-4 text-muted"
        aria-hidden="true"
      />
    </div>

    <p v-if="loading" class="text-muted">Loading library…</p>
    <PrepNotice v-else-if="!creatures.length" title="Your library is empty">
      Import a creature you already have as JSON. Copy the ingestion prompt from the import page,
      give it to any assistant together with your stat block, and paste the result back.
    </PrepNotice>
    <p v-else-if="!filtered.length" class="text-muted">No creatures match “{{ query }}”.</p>

    <ul v-else class="grid gap-2" aria-label="Creatures">
      <li
        v-for="c in filtered"
        :key="c.id"
        class="flex flex-wrap items-center gap-3 rounded-panel border border-line bg-surface px-4 py-3"
      >
        <div class="grid min-w-0 flex-1 gap-0.5">
          <RouterLink
            :to="{ name: 'library-creature', params: { id: c.id } }"
            class="font-semibold text-ink underline-offset-4 hover:underline"
          >
            {{ c.definition.name }}
          </RouterLink>
          <p class="text-sm text-muted">
            {{
              [c.definition.size, c.definition.creatureType].filter(Boolean).join(' ') || 'Creature'
            }}
            <template v-if="c.definition.challengeRating">
              · CR {{ c.definition.challengeRating }}
            </template>
            · AC {{ c.definition.ac.value }} · HP {{ c.definition.hp.average }}
            <template v-if="c.definition.source.label"> · {{ c.definition.source.label }}</template>
          </p>
        </div>
        <span v-if="c.definition.flags?.length" class="text-sm text-attention">
          {{ c.definition.flags.length }} flagged for manual reference
        </span>
        <BaseButton
          variant="ghost"
          :aria-label="`Delete ${c.definition.name}`"
          @click="pendingDelete = c"
        >
          <Trash2 class="size-4" aria-hidden="true" />
        </BaseButton>
      </li>
    </ul>

    <ConfirmDialog
      v-model:open="deleteOpen"
      :title="`Delete ${pendingDelete?.definition.name ?? 'creature'}?`"
      description="It disappears from the library. Saved encounters keep their own copy and are not changed."
      confirm-label="Delete creature"
      :loading="deleting"
      @confirm="confirmDelete"
    />
  </PrepPage>
</template>
