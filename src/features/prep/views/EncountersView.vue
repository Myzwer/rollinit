<script setup lang="ts">
import { Copy, Pencil, Play, Plus, Trash2 } from '@lucide/vue'
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { useAdapters } from '@/lib/adapters/registry'
import type { EncounterListItem } from '@/lib/adapters/types'
import BaseButton from '@/lib/ui/BaseButton.vue'
import type { PreparedEncounterV1 } from '@/schemas/library'
import ConfirmDialog from '../components/ConfirmDialog.vue'
import PrepLink from '../components/PrepLink.vue'
import PrepNotice from '../components/PrepNotice.vue'
import PrepPage from '../components/PrepPage.vue'
import { formatDate, newUuid, nowIso } from '../core/browser'
import { countCombatants, duplicatePrepared, missingInitiatives } from '../core/builder'

const router = useRouter()
const { library, commands } = useAdapters()

const prepared = ref<PreparedEncounterV1[]>([])
const runs = ref<EncounterListItem[]>([])
const loading = ref(true)
const error = ref<string | null>(null)
const notice = ref<string | null>(null)
const busy = ref<string | null>(null)
const pendingDelete = ref<{ kind: 'prepared' | 'run'; id: string; name: string } | null>(null)

const sortedPrepared = computed(() =>
  [...prepared.value].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
)
const inProgress = computed(() =>
  runs.value.filter((r) => r.status === 'lobby' || r.status === 'active' || r.status === 'paused'),
)
const finished = computed(() =>
  runs.value.filter((r) => r.status === 'completed' || r.status === 'abandoned'),
)

const STATUS_TEXT: Record<EncounterListItem['status'], string> = {
  prepared: 'Prepared',
  lobby: 'Lobby open',
  active: 'In combat',
  paused: 'Paused',
  completed: 'Completed',
  abandoned: 'Abandoned',
}

async function load() {
  loading.value = true
  const [p, r] = await Promise.all([library.listPrepared(), library.listEncounters()])
  loading.value = false
  if (!p.ok) error.value = p.error.message
  else prepared.value = p.value
  if (!r.ok) error.value = r.error.message
  else runs.value = r.value.filter((x) => x.status !== 'prepared')
}

async function start(p: PreparedEncounterV1) {
  busy.value = p.id
  error.value = null
  const res = await library.startEncounter(p.id)
  busy.value = null
  if (!res.ok) {
    error.value = res.error.message
    return
  }
  // The plaintext join code is shown once; hand it to the DM lobby via history state, not the URL.
  await router.push({
    name: 'live-lobby',
    params: { id: res.value.encounterId },
    state: { joinCode: res.value.joinCode },
  })
}

async function duplicate(p: PreparedEncounterV1) {
  busy.value = p.id
  const res = await library.savePrepared(duplicatePrepared(p, newUuid, nowIso()))
  busy.value = null
  if (!res.ok) {
    error.value = res.error.message
    return
  }
  notice.value = `Created “${res.value.name}”.`
  await load()
}

async function setKeep(run: EncounterListItem, keep: boolean) {
  busy.value = run.id
  const res = await commands.submit({
    commandId: newUuid(),
    encounterId: run.id,
    command: { kind: 'encounter.keep', keep },
  })
  busy.value = null
  if (!res.ok) error.value = res.error.message
  else await load()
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
  busy.value = target.id
  const res =
    target.kind === 'prepared'
      ? await library.deletePrepared(target.id)
      : await commands.submit({
          commandId: newUuid(),
          encounterId: target.id,
          command: { kind: 'encounter.delete', confirm: true },
        })
  busy.value = null
  pendingDelete.value = null
  if (!res.ok) {
    error.value = res.error.message
    return
  }
  notice.value = `Deleted “${target.name}”.`
  await load()
}

const resumeRoute = (r: EncounterListItem) =>
  r.status === 'lobby'
    ? { name: 'live-lobby', params: { id: r.id } }
    : { name: 'live-console', params: { id: r.id } }

onMounted(load)
</script>

<template>
  <PrepPage title="Encounters">
    <template #actions>
      <PrepLink :to="{ name: 'encounter-new' }" variant="primary">
        <Plus class="size-4" aria-hidden="true" />New encounter
      </PrepLink>
    </template>

    <PrepNotice v-if="notice" tone="success">{{ notice }}</PrepNotice>
    <PrepNotice v-if="error" tone="error">{{ error }}</PrepNotice>
    <p v-if="loading" class="text-muted">Loading encounters…</p>

    <template v-else>
      <section v-if="inProgress.length" class="grid gap-2" aria-labelledby="in-progress-title">
        <h2 id="in-progress-title" class="text-lg">In progress</h2>
        <ul class="grid gap-2">
          <li
            v-for="r in inProgress"
            :key="r.id"
            class="flex flex-wrap items-center gap-3 rounded-panel border border-line bg-surface px-4 py-3"
          >
            <div class="grid flex-1 gap-0.5">
              <span class="font-semibold">{{ r.name }}</span>
              <span class="text-sm text-muted">{{ STATUS_TEXT[r.status] }}</span>
            </div>
            <PrepLink :to="resumeRoute(r)" variant="primary">Resume</PrepLink>
          </li>
        </ul>
      </section>

      <section class="grid gap-2" aria-labelledby="prepared-title">
        <h2 id="prepared-title" class="text-lg">Prepared</h2>
        <PrepNotice v-if="!prepared.length" title="No prepared encounters">
          Create one: pick attending characters, add creatures from the library and save.
        </PrepNotice>
        <ul class="grid gap-2">
          <li
            v-for="p in sortedPrepared"
            :key="p.id"
            class="grid gap-3 rounded-panel border border-line bg-surface px-4 py-3 md:grid-cols-[1fr_auto] md:items-center"
            data-testid="prepared-encounter"
          >
            <div class="grid gap-0.5">
              <span class="font-semibold">{{ p.name }}</span>
              <span class="tabular text-sm text-muted">
                {{ p.participants.length }} PCs · {{ countCombatants(p).enemies }} enemies ·
                {{ countCombatants(p).allies }} allies
                <template v-if="countCombatants(p).hidden">
                  · {{ countCombatants(p).hidden }} hidden</template
                >
                · updated {{ formatDate(p.updatedAt) }}
              </span>
              <span v-if="missingInitiatives(p).length" class="text-sm text-muted">
                {{ missingInitiatives(p).length }} initiative value(s) to enter in the lobby
              </span>
            </div>
            <div class="flex flex-wrap gap-2">
              <BaseButton variant="primary" :loading="busy === p.id" @click="start(p)">
                <Play class="size-4" aria-hidden="true" />Start encounter
              </BaseButton>
              <PrepLink :to="{ name: 'encounter-edit', params: { id: p.id } }">
                <Pencil class="size-4" aria-hidden="true" />Edit
              </PrepLink>
              <BaseButton
                :aria-label="`Duplicate ${p.name}`"
                :disabled="busy === p.id"
                @click="duplicate(p)"
              >
                <Copy class="size-4" aria-hidden="true" />
              </BaseButton>
              <BaseButton
                variant="ghost"
                :aria-label="`Delete ${p.name}`"
                @click="pendingDelete = { kind: 'prepared', id: p.id, name: p.name }"
              >
                <Trash2 class="size-4" aria-hidden="true" />
              </BaseButton>
            </div>
          </li>
        </ul>
      </section>

      <section v-if="finished.length" class="grid gap-2" aria-labelledby="finished-title">
        <h2 id="finished-title" class="text-lg">Recently finished</h2>
        <p class="text-sm text-muted">
          Finished encounters are removed automatically after seven days unless you keep them.
        </p>
        <ul class="grid gap-2">
          <li
            v-for="r in finished"
            :key="r.id"
            class="flex flex-wrap items-center gap-3 rounded-panel border border-line bg-surface px-4 py-3"
          >
            <div class="grid flex-1 gap-0.5">
              <span class="font-semibold">{{ r.name }}</span>
              <span class="text-sm text-muted">
                {{ STATUS_TEXT[r.status] }}
                <template v-if="r.keep"> · kept</template>
                <template v-else-if="r.expiresAt">
                  · removed {{ formatDate(r.expiresAt) }}</template
                >
              </span>
            </div>
            <BaseButton
              v-if="r.status === 'completed'"
              :loading="busy === r.id"
              @click="setKeep(r, !r.keep)"
            >
              {{ r.keep ? 'Stop keeping' : 'Keep' }}
            </BaseButton>
            <BaseButton
              variant="ghost"
              :aria-label="`Delete ${r.name}`"
              @click="pendingDelete = { kind: 'run', id: r.id, name: r.name }"
            >
              <Trash2 class="size-4" aria-hidden="true" />
            </BaseButton>
          </li>
        </ul>
      </section>
    </template>

    <ConfirmDialog
      v-model:open="deleteOpen"
      :title="`Delete “${pendingDelete?.name ?? ''}”?`"
      :description="
        pendingDelete?.kind === 'run'
          ? 'The finished encounter and its temporary data are removed. Your library and prepared encounters are not affected.'
          : 'The prepared encounter is removed. Library creatures and the roster are not affected.'
      "
      confirm-label="Delete"
      :loading="busy === pendingDelete?.id"
      @confirm="confirmDelete"
    />
  </PrepPage>
</template>
