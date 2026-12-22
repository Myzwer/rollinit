<script setup lang="ts">
import { BookOpen, Pencil } from '@lucide/vue'
import { computed, ref } from 'vue'
import { useConnectionStore } from '@/lib/stores/connection'
import BaseButton from '@/lib/ui/BaseButton.vue'
import { JOURNAL_TEXT_MAX } from '@/schemas/collab'
import type { PlayerSnapshot } from '@/schemas/contracts'
import { sendPlayerCommand } from '../composables/usePlayerCommand'
import { formatTime, nicknameHistory, participantName, type CreatureView } from '../model/view'

/**
 * Per-creature journal: attributed observations plus the attributed rename history, oldest
 * last. A record about one creature, not a chat or feed.
 */
const props = defineProps<{ snapshot: PlayerSnapshot; creature: CreatureView; unlocked: boolean }>()

const connection = useConnectionStore()
const text = ref('')
const saving = ref(false)
const error = ref<string | null>(null)

type Item =
  | { kind: 'note'; id: string; who: string; at: string; text: string }
  | { kind: 'rename'; id: string; who: string; at: string; text: string }

const items = computed<Item[]>(() => {
  const pub = props.snapshot.public
  const notes: Item[] = props.snapshot.collab.journal
    .filter((j) => j.creaturePublicId === props.creature.publicId)
    .map((j) => ({
      kind: 'note',
      id: j.id,
      who: participantName(pub, j.participantId),
      at: j.createdAt,
      text: j.text,
    }))
  const renames: Item[] = nicknameHistory(
    props.snapshot.collab.nicknameEvents,
    props.creature.publicId,
  ).map((e) => ({
    kind: 'rename',
    id: e.id,
    who: participantName(pub, e.participantId),
    at: e.createdAt,
    text: e.nickname,
  }))
  return [...notes, ...renames].sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
})

async function add() {
  const value = text.value.trim()
  if (!value) return
  saving.value = true
  error.value = null
  const res = await sendPlayerCommand(props.snapshot.encounterId, {
    kind: 'journal.add',
    creaturePublicId: props.creature.publicId,
    text: value,
  })
  saving.value = false
  if (res.ok) text.value = ''
  else error.value = res.message
}
</script>

<template>
  <section aria-labelledby="journal-heading" class="grid gap-3">
    <h3 id="journal-heading" class="text-lg">Journal</h3>
    <form v-if="unlocked" class="grid gap-2" @submit.prevent="add">
      <label class="grid gap-1">
        <span class="text-sm font-medium">Add an observation</span>
        <textarea
          v-model="text"
          rows="2"
          :maxlength="JOURNAL_TEXT_MAX"
          class="w-full resize-y rounded-control border border-line bg-canvas p-3 text-ink"
          @keydown.enter.exact.meta.prevent="add"
        />
      </label>
      <div class="flex items-center gap-2">
        <BaseButton
          type="submit"
          :loading="saving"
          :disabled="!text.trim() || !connection.writesAllowed"
          disabled-reason="Write something first, and stay connected."
        >
          Add to journal
        </BaseButton>
        <p v-if="error" role="alert" class="text-sm text-critical">{{ error }}</p>
      </div>
    </form>
    <ol v-if="items.length" class="grid gap-2">
      <li
        v-for="item in items"
        :key="item.id"
        class="grid gap-0.5 rounded-control border border-line bg-canvas px-3 py-2"
      >
        <p class="flex items-center gap-2 text-sm text-muted">
          <Pencil v-if="item.kind === 'rename'" class="size-4" aria-hidden="true" />
          <BookOpen v-else class="size-4" aria-hidden="true" />
          <span class="text-ink">{{ item.who }}</span>
          <span>{{ item.kind === 'rename' ? 'renamed it' : 'noted' }}</span>
          <time :datetime="item.at" class="ml-auto">{{ formatTime(item.at) }}</time>
        </p>
        <p :class="item.kind === 'rename' ? 'font-heading' : ''">
          {{ item.kind === 'rename' ? `“${item.text}”` : item.text }}
        </p>
      </li>
    </ol>
    <p v-else class="text-sm text-muted">Nothing recorded yet.</p>
  </section>
</template>
