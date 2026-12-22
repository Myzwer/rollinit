<script setup lang="ts">
import { Pencil } from '@lucide/vue'
import { nextTick, ref } from 'vue'
import { useConnectionStore } from '@/lib/stores/connection'
import BaseButton from '@/lib/ui/BaseButton.vue'
import { NICKNAME_MAX } from '@/schemas/collab'
import type { PlayerSnapshot } from '@/schemas/contracts'
import { sendPlayerCommand } from '../composables/usePlayerCommand'
import type { CreatureView } from '../model/view'

/** Shared nickname: any seated player can rename a revealed creature; history is attributed. */
const props = defineProps<{ snapshot: PlayerSnapshot; creature: CreatureView; unlocked: boolean }>()

const connection = useConnectionStore()
const editing = ref(false)
const value = ref('')
const saving = ref(false)
const error = ref<string | null>(null)
const input = ref<HTMLInputElement | null>(null)

async function start() {
  value.value = props.creature.nickname ?? ''
  error.value = null
  editing.value = true
  await nextTick()
  input.value?.select()
}

async function save() {
  const nickname = value.value.trim()
  if (!nickname) {
    error.value = 'Enter a name.'
    return
  }
  if (nickname === props.creature.nickname) {
    editing.value = false
    return
  }
  saving.value = true
  const res = await sendPlayerCommand(props.snapshot.encounterId, {
    kind: 'nickname.set',
    creaturePublicId: props.creature.publicId,
    nickname,
  })
  saving.value = false
  if (res.ok) editing.value = false
  else error.value = res.message
}
</script>

<template>
  <div class="grid gap-1">
    <div v-if="!editing" class="flex flex-wrap items-center gap-2">
      <h2
        class="font-heading text-2xl leading-tight"
        :class="creature.defeated ? 'text-muted line-through' : ''"
      >
        {{ creature.name }}
      </h2>
      <BaseButton
        v-if="unlocked && !creature.defeated"
        variant="ghost"
        :disabled="!connection.writesAllowed"
        disabled-reason="Offline."
        aria-label="Rename for everyone"
        @click="start"
      >
        <Pencil class="size-4" aria-hidden="true" /> Rename
      </BaseButton>
    </div>
    <form v-else class="flex flex-wrap items-end gap-2" @submit.prevent="save">
      <label class="grid min-w-48 flex-1 gap-1">
        <span class="text-sm font-medium">Nickname (everyone sees it)</span>
        <input
          ref="input"
          v-model="value"
          :maxlength="NICKNAME_MAX"
          autocomplete="off"
          class="min-h-touch rounded-control border border-line bg-canvas px-3 text-lg text-ink"
          @keydown.esc.prevent="editing = false"
        />
      </label>
      <BaseButton type="submit" variant="primary" :loading="saving">Save name</BaseButton>
      <BaseButton variant="ghost" @click="editing = false">Cancel</BaseButton>
    </form>
    <p v-if="creature.nickname" class="text-sm text-muted">
      Shown to players as “{{ creature.label }}”
    </p>
    <p v-if="error" role="alert" class="text-sm text-critical">{{ error }}</p>
  </div>
</template>
