<script setup lang="ts">
import { ArrowLeft, Pencil, Trash2 } from '@lucide/vue'
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useAdapters } from '@/lib/adapters/registry'
import BaseButton from '@/lib/ui/BaseButton.vue'
import BaseCard from '@/lib/ui/BaseCard.vue'
import type { CreatureDefinitionV1 } from '@/schemas/creature'
import type { ImportIssue } from '@/schemas/import'
import type { CreatureRecordV1 } from '@/schemas/library'
import ConfirmDialog from '../components/ConfirmDialog.vue'
import CreatureEditor from '../components/CreatureEditor.vue'
import CreatureInspector from '../components/CreatureInspector.vue'
import PrepLink from '../components/PrepLink.vue'
import PrepNotice from '../components/PrepNotice.vue'
import PrepPage from '../components/PrepPage.vue'
import { importAttention } from '../core/importing'

const route = useRoute()
const router = useRouter()
const library = useAdapters().library

const record = ref<CreatureRecordV1 | null>(null)
const loading = ref(true)
const loadError = ref<string | null>(null)
const editing = ref(false)
const saving = ref(false)
const serverIssues = ref<ImportIssue[]>([])
const saved = ref(false)
const deleteOpen = ref(false)
const deleting = ref(false)

const id = computed(() => String(route.params.id))
const justImported = computed(() => route.query.imported === '1')
const attention = computed(() => (record.value ? importAttention(record.value.definition) : []))

async function load() {
  loading.value = true
  const res = await library.listCreatures()
  loading.value = false
  if (!res.ok) {
    loadError.value = res.error.message
    return
  }
  record.value = res.value.find((c) => c.id === id.value) ?? null
}

async function save(definition: CreatureDefinitionV1, privateSourceText: string) {
  if (!record.value) return
  saving.value = true
  serverIssues.value = []
  const res = await library.saveCreature({
    id: record.value.id,
    definition,
    ...(privateSourceText.trim() ? { privateSourceText } : {}),
  })
  saving.value = false
  if (!res.ok) {
    serverIssues.value = res.error.issues?.length
      ? res.error.issues
      : [{ path: '', message: res.error.message }]
    return
  }
  record.value = res.value
  editing.value = false
  saved.value = true
}

async function remove() {
  if (!record.value) return
  deleting.value = true
  const res = await library.deleteCreature(record.value.id)
  deleting.value = false
  deleteOpen.value = false
  if (res.ok) await router.push({ name: 'library' })
  else loadError.value = res.error.message
}

watch(id, load)
onMounted(load)
</script>

<template>
  <PrepPage :title="record?.definition.name ?? 'Creature'">
    <template #eyebrow>
      <PrepLink :to="{ name: 'library' }" variant="ghost" class="-ml-4 justify-self-start">
        <ArrowLeft class="size-4" aria-hidden="true" />Library
      </PrepLink>
    </template>
    <template v-if="record" #actions>
      <BaseButton v-if="!editing" @click="((editing = true), (saved = false))">
        <Pencil class="size-4" aria-hidden="true" />Edit
      </BaseButton>
      <BaseButton variant="danger" @click="deleteOpen = true">
        <Trash2 class="size-4" aria-hidden="true" />Delete
      </BaseButton>
    </template>

    <p v-if="loading" class="text-muted">Loading…</p>
    <PrepNotice v-else-if="loadError" tone="error">{{ loadError }}</PrepNotice>
    <PrepNotice v-else-if="!record" tone="attention" title="Creature not found">
      It may have been deleted. Saved encounters keep their own copy.
    </PrepNotice>

    <template v-else>
      <PrepNotice
        v-if="justImported && !saved"
        tone="success"
        title="Imported and saved to the library"
      >
        It is ready for encounters now. Inspecting or editing it is optional.
      </PrepNotice>
      <PrepNotice v-if="saved" tone="success">
        Changes saved. Existing encounters keep their snapshot until you refresh it in the builder.
      </PrepNotice>

      <PrepNotice v-if="attention.length" tone="attention" title="Handled manually by the DM">
        <ul class="grid gap-1">
          <li v-for="(a, i) in attention" :key="i">{{ a.text }}</li>
        </ul>
      </PrepNotice>

      <p class="text-muted">
        {{ [record.definition.size, record.definition.creatureType].filter(Boolean).join(' ') }}
        <template v-if="record.definition.challengeRating">
          · CR {{ record.definition.challengeRating }}
        </template>
        <template v-if="record.definition.source.label">
          · {{ record.definition.source.label }}
        </template>
      </p>
      <p v-if="record.definition.summary">{{ record.definition.summary }}</p>
      <p
        v-if="record.definition.dmNote"
        class="rounded-control border border-line bg-surface px-3 py-2 text-sm"
      >
        <strong>DM note:</strong> {{ record.definition.dmNote }}
      </p>

      <BaseCard v-if="editing">
        <template #header><h2 class="text-lg">Edit creature</h2></template>
        <CreatureEditor
          :creature="record.definition"
          :private-source-text="record.privateSourceText ?? ''"
          :saving="saving"
          :server-issues="serverIssues"
          @save="save"
          @cancel="editing = false"
        />
      </BaseCard>
      <BaseCard v-else>
        <CreatureInspector :creature="record.definition" />
      </BaseCard>

      <details
        v-if="record.privateSourceText && !editing"
        class="rounded-panel border border-line bg-surface p-4"
      >
        <summary class="cursor-pointer">Private source text</summary>
        <p class="mt-2 whitespace-pre-wrap text-sm">{{ record.privateSourceText }}</p>
      </details>
    </template>

    <ConfirmDialog
      v-model:open="deleteOpen"
      :title="`Delete ${record?.definition.name ?? 'creature'}?`"
      description="It disappears from the library. Saved encounters keep their own copy and are not changed."
      confirm-label="Delete creature"
      :loading="deleting"
      @confirm="remove"
    />
  </PrepPage>
</template>
