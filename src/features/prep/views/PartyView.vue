<script setup lang="ts">
import { Pencil, Plus, Trash2 } from '@lucide/vue'
import { computed, onMounted, ref } from 'vue'
import { useAdapters } from '@/lib/adapters/registry'
import BaseButton from '@/lib/ui/BaseButton.vue'
import BaseCard from '@/lib/ui/BaseCard.vue'
import BaseInput from '@/lib/ui/BaseInput.vue'
import type { PartyCharacterV1 } from '@/schemas/library'
import ConfirmDialog from '../components/ConfirmDialog.vue'
import PrepNotice from '../components/PrepNotice.vue'
import PrepPage from '../components/PrepPage.vue'

/** Permanent display identities only. No HP, AC, class, spells or any other sheet data. */
const library = useAdapters().library
const party = ref<PartyCharacterV1[]>([])
const loading = ref(true)
const error = ref<string | null>(null)

const form = ref({ id: null as string | null, characterName: '', playerName: '' })
const nameError = ref<string | undefined>()
const saving = ref(false)
const pendingDelete = ref<PartyCharacterV1 | null>(null)
const deleting = ref(false)

const sorted = computed(() =>
  [...party.value].sort((a, b) => a.characterName.localeCompare(b.characterName)),
)

async function load() {
  loading.value = true
  const res = await library.listParty()
  loading.value = false
  if (res.ok) party.value = res.value
  else error.value = res.error.message
}

function edit(pc: PartyCharacterV1) {
  form.value = { id: pc.id, characterName: pc.characterName, playerName: pc.playerName ?? '' }
  nameError.value = undefined
}

function reset() {
  form.value = { id: null, characterName: '', playerName: '' }
  nameError.value = undefined
}

async function save() {
  const characterName = form.value.characterName.trim()
  const playerName = form.value.playerName.trim()
  if (!characterName) {
    nameError.value = 'Enter a character name.'
    return
  }
  if (characterName.length > 120 || playerName.length > 120) {
    nameError.value = 'Names are limited to 120 characters.'
    return
  }
  saving.value = true
  const res = await library.saveParty({
    ...(form.value.id ? { id: form.value.id } : {}),
    characterName,
    ...(playerName ? { playerName } : {}),
  })
  saving.value = false
  if (!res.ok) {
    error.value = res.error.message
    return
  }
  reset()
  await load()
}

const deleteOpen = computed({
  get: () => pendingDelete.value !== null,
  set: (v) => {
    if (!v) pendingDelete.value = null
  },
})

async function confirmDelete() {
  if (!pendingDelete.value) return
  deleting.value = true
  const res = await library.deleteParty(pendingDelete.value.id)
  deleting.value = false
  pendingDelete.value = null
  if (!res.ok) error.value = res.error.message
  await load()
}

onMounted(load)
</script>

<template>
  <PrepPage title="Party roster">
    <p class="text-muted">
      Names only. Character sheets stay in your usual tool; choose who attends each encounter in the
      encounter builder.
    </p>
    <PrepNotice v-if="error" tone="error">{{ error }}</PrepNotice>

    <BaseCard>
      <template #header>
        <h2 class="text-lg">{{ form.id ? 'Edit character' : 'Add character' }}</h2>
      </template>
      <form class="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-start" @submit.prevent="save">
        <BaseInput
          v-model="form.characterName"
          label="Character name"
          required
          :error="nameError"
        />
        <BaseInput v-model="form.playerName" label="Player name" hint="Optional" />
        <div class="flex gap-2 sm:pt-7">
          <BaseButton type="submit" variant="primary" :loading="saving">
            <Plus v-if="!form.id" class="size-4" aria-hidden="true" />{{ form.id ? 'Save' : 'Add' }}
          </BaseButton>
          <BaseButton v-if="form.id" variant="ghost" @click="reset">Cancel</BaseButton>
        </div>
      </form>
    </BaseCard>

    <p v-if="loading" class="text-muted">Loading roster…</p>
    <p v-else-if="!party.length" class="text-muted">No characters yet.</p>
    <ul v-else class="grid gap-2" aria-label="Party roster">
      <li
        v-for="pc in sorted"
        :key="pc.id"
        class="flex flex-wrap items-center gap-3 rounded-panel border border-line bg-surface px-4 py-2"
      >
        <div class="grid flex-1 gap-0.5">
          <span class="font-semibold">{{ pc.characterName }}</span>
          <span v-if="pc.playerName" class="text-sm text-muted">{{ pc.playerName }}</span>
        </div>
        <BaseButton variant="ghost" :aria-label="`Edit ${pc.characterName}`" @click="edit(pc)">
          <Pencil class="size-4" aria-hidden="true" />
        </BaseButton>
        <BaseButton
          variant="ghost"
          :aria-label="`Remove ${pc.characterName}`"
          @click="pendingDelete = pc"
        >
          <Trash2 class="size-4" aria-hidden="true" />
        </BaseButton>
      </li>
    </ul>

    <ConfirmDialog
      v-model:open="deleteOpen"
      :title="`Remove ${pendingDelete?.characterName ?? 'character'}?`"
      description="They leave the roster. Saved encounters keep the name they were prepared with."
      confirm-label="Remove from roster"
      :loading="deleting"
      @confirm="confirmDelete"
    />
  </PrepPage>
</template>
