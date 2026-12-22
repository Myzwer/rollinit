<script setup lang="ts">
import { ArrowLeft, FileJson, Plus, Save, Search, UserPlus, X } from '@lucide/vue'
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useAdapters } from '@/lib/adapters/registry'
import BaseButton from '@/lib/ui/BaseButton.vue'
import BaseCard from '@/lib/ui/BaseCard.vue'
import BaseInput from '@/lib/ui/BaseInput.vue'
import type { ImportIssue } from '@/schemas/import'
import type { CreatureRecordV1, PartyCharacterV1 } from '@/schemas/library'
import BuilderCreatureCard from '../components/BuilderCreatureCard.vue'
import IssueList from '../components/IssueList.vue'
import PrepLink from '../components/PrepLink.vue'
import PrepNotice from '../components/PrepNotice.vue'
import PrepPage from '../components/PrepPage.vue'
import { newUuid, nowIso } from '../core/browser'
import {
  addCreature,
  addTemporaryParticipant,
  countCombatants,
  draftFromPrepared,
  draftToPrepared,
  emptyDraft,
  isRosterSelected,
  missingInitiatives,
  refreshSnapshot,
  removeEntry,
  removeParticipant,
  setGrouping,
  setQuantity,
  snapshotStatus,
  toggleRosterCharacter,
  updateEntry,
  updateInstance,
  type EncounterDraft,
} from '../core/builder'
import { matchesCreatureSearch } from '../core/creature-view'
import { NEW_DRAFT_KEY, usePrepDraftStore } from '../stores/drafts'

const route = useRoute()
const router = useRouter()
const library = useAdapters().library
const drafts = usePrepDraftStore()

const key = computed(() => (route.params.id ? String(route.params.id) : NEW_DRAFT_KEY))
const isNew = computed(() => key.value === NEW_DRAFT_KEY)

const creatures = ref<CreatureRecordV1[]>([])
const party = ref<PartyCharacterV1[]>([])
const loading = ref(true)
const loadError = ref<string | null>(null)
const query = ref('')
const tempName = ref('')
const issues = ref<ImportIssue[]>([])
const saving = ref(false)
const savedNotice = ref(false)
const restored = ref(false)

const entry = computed(() => drafts.get(key.value))
const draft = computed(() => entry.value?.draft ?? null)
const dirty = computed(() => entry.value?.dirty ?? false)
const recordsById = computed(() => new Map(creatures.value.map((c) => [c.id, c])))
const results = computed(() =>
  creatures.value
    .filter((c) => matchesCreatureSearch(c.definition, query.value))
    .sort((a, b) => a.definition.name.localeCompare(b.definition.name))
    .slice(0, 50),
)
const totals = computed(() => (draft.value ? countCombatants(draft.value) : null))
const missing = computed(() => (draft.value ? missingInitiatives(draft.value) : []))

function apply(fn: (d: EncounterDraft) => EncounterDraft) {
  if (!draft.value) return
  savedNotice.value = false
  drafts.update(key.value, fn(draft.value))
}

function setName(name: string) {
  apply((d) => ({ ...d, name: name.slice(0, 120) }))
}

function addRecord(rec: CreatureRecordV1, allegiance: 'enemy' | 'ally' = 'enemy') {
  apply((d) => addCreature(d, rec, { now: nowIso(), newId: newUuid, allegiance }))
}

function addTemp() {
  if (!tempName.value.trim()) return
  apply((d) => addTemporaryParticipant(d, tempName.value, newUuid))
  tempName.value = ''
}

/** Creature just imported from this builder: add it once, then drop the query. */
async function consumeAdded() {
  const added = route.query.added
  if (typeof added !== 'string') return
  const rec = recordsById.value.get(added)
  if (rec) addRecord(rec)
  const query = { ...route.query }
  delete query.added
  await router.replace({ query })
}

async function load() {
  loading.value = true
  loadError.value = null
  const [c, p] = await Promise.all([library.listCreatures(), library.listParty()])
  if (!c.ok || !p.ok) {
    loadError.value =
      (!c.ok ? c.error.message : !p.ok ? p.error.message : null) ?? 'Failed to load.'
    loading.value = false
    return
  }
  creatures.value = c.value
  party.value = p.value

  const existing = drafts.get(key.value)
  if (existing) {
    restored.value = existing.dirty
  } else if (isNew.value) {
    drafts.load(key.value, emptyDraft(newUuid))
  } else {
    const list = await library.listPrepared()
    if (!list.ok) {
      loadError.value = list.error.message
      loading.value = false
      return
    }
    const found = list.value.find((e) => e.id === key.value)
    if (found) drafts.load(key.value, draftFromPrepared(found))
  }
  loading.value = false
  await consumeAdded()
}

async function save() {
  if (!draft.value) return
  issues.value = []
  const r = draftToPrepared(draft.value, nowIso())
  if (!r.ok) {
    issues.value = r.issues
    return
  }
  saving.value = true
  const res = await library.savePrepared(r.encounter)
  saving.value = false
  if (!res.ok) {
    issues.value = res.error.issues?.length
      ? res.error.issues
      : [{ path: '', message: res.error.message }]
    return
  }
  drafts.load(res.value.id, draftFromPrepared(res.value))
  restored.value = false
  savedNotice.value = true
  if (isNew.value) {
    drafts.discard(NEW_DRAFT_KEY)
    await router.replace({ name: 'encounter-edit', params: { id: res.value.id } })
  }
}

async function discardChanges() {
  drafts.discard(key.value)
  restored.value = false
  savedNotice.value = false
  issues.value = []
  await load()
}

watch(key, load)
onMounted(load)
</script>

<template>
  <PrepPage :title="isNew ? 'New encounter' : 'Edit encounter'" wide>
    <template #eyebrow>
      <PrepLink :to="{ name: 'encounters' }" variant="ghost" class="-ml-4 justify-self-start">
        <ArrowLeft class="size-4" aria-hidden="true" />Encounters
      </PrepLink>
    </template>
    <template v-if="draft" #actions>
      <BaseButton v-if="dirty && !isNew" variant="ghost" @click="discardChanges">
        Discard changes
      </BaseButton>
      <BaseButton variant="primary" :loading="saving" @click="save">
        <Save class="size-4" aria-hidden="true" />Save encounter
      </BaseButton>
    </template>

    <p v-if="loading" class="text-muted">Loading…</p>
    <PrepNotice v-else-if="loadError" tone="error">{{ loadError }}</PrepNotice>
    <PrepNotice v-else-if="!draft" tone="attention" title="Encounter not found">
      It may have been deleted.
    </PrepNotice>

    <template v-else>
      <PrepNotice v-if="restored && dirty" tone="info">
        Your unsaved changes were kept.
        <button type="button" class="underline" @click="discardChanges">Discard them</button>
      </PrepNotice>
      <PrepNotice v-if="savedNotice" tone="success">Encounter saved.</PrepNotice>
      <IssueList :issues="issues" title="Not saved yet" />

      <div class="max-w-xl">
        <BaseInput
          :model-value="draft.name"
          label="Encounter name"
          required
          @update:model-value="setName"
        />
      </div>

      <div class="grid items-start gap-4 lg:grid-cols-[minmax(18rem,2fr)_3fr]">
        <!-- Left: attendees and library selection -->
        <div class="grid gap-4">
          <BaseCard>
            <template #header><h2 class="text-lg">Attending characters</h2></template>
            <p v-if="!party.length" class="text-sm text-muted">
              No roster yet. Add characters on the Party roster page or add a temporary PC below.
            </p>
            <ul class="grid gap-1" aria-label="Roster">
              <li v-for="pc in party" :key="pc.id">
                <label
                  class="flex min-h-touch items-center gap-3 rounded-control px-2 hover:bg-raised"
                >
                  <input
                    type="checkbox"
                    class="size-4 accent-primary"
                    :checked="isRosterSelected(draft, pc.id)"
                    @change="apply((d) => toggleRosterCharacter(d, pc, newUuid))"
                  />
                  <span>{{ pc.characterName }}</span>
                  <span v-if="pc.playerName" class="text-sm text-muted">{{ pc.playerName }}</span>
                </label>
              </li>
            </ul>
            <form class="mt-3 flex items-end gap-2" @submit.prevent="addTemp">
              <div class="flex-1">
                <BaseInput
                  v-model="tempName"
                  label="Temporary PC"
                  hint="This encounter only; not added to the roster."
                />
              </div>
              <BaseButton type="submit" class="mb-7" :disabled="!tempName.trim()">
                <UserPlus class="size-4" aria-hidden="true" />Add
              </BaseButton>
            </form>
          </BaseCard>

          <BaseCard>
            <template #header>
              <h2 class="text-lg">Creature library</h2>
              <PrepLink
                :to="{ name: 'library-import', query: { returnTo: route.path } }"
                variant="ghost"
              >
                <FileJson class="size-4" aria-hidden="true" />Import new
              </PrepLink>
            </template>
            <div class="relative">
              <BaseInput v-model="query" label="Search creatures" type="search" />
              <Search
                class="pointer-events-none absolute right-3 bottom-3 size-4 text-muted"
                aria-hidden="true"
              />
            </div>
            <p v-if="!creatures.length" class="mt-3 text-sm text-muted">
              The library is empty. Use “Import new”; your draft is kept.
            </p>
            <ul class="mt-3 grid max-h-[28rem] gap-1 overflow-y-auto" aria-label="Library results">
              <li
                v-for="rec in results"
                :key="rec.id"
                class="flex items-center gap-2 rounded-control px-2 py-1 hover:bg-raised"
              >
                <span class="min-w-0 flex-1">
                  <span class="block truncate">{{ rec.definition.name }}</span>
                  <span class="block text-sm text-muted">
                    {{ rec.definition.creatureType ?? 'Creature' }}
                    <template v-if="rec.definition.challengeRating">
                      · CR {{ rec.definition.challengeRating }}</template
                    >
                  </span>
                </span>
                <BaseButton
                  variant="secondary"
                  :aria-label="`Add ${rec.definition.name} as enemy`"
                  @click="addRecord(rec)"
                >
                  <Plus class="size-4" aria-hidden="true" />Enemy
                </BaseButton>
                <BaseButton
                  variant="ghost"
                  :aria-label="`Add ${rec.definition.name} as ally`"
                  @click="addRecord(rec, 'ally')"
                >
                  Ally
                </BaseButton>
              </li>
            </ul>
          </BaseCard>
        </div>

        <!-- Right: selected combatants -->
        <section class="grid gap-3" aria-labelledby="combatants-title">
          <div class="flex flex-wrap items-baseline justify-between gap-2">
            <h2 id="combatants-title" class="text-lg">Combatants</h2>
            <p v-if="totals" class="tabular text-sm text-muted">
              {{ draft.participants.length }} PCs · {{ totals.enemies }} enemies ·
              {{ totals.allies }} allies
              <template v-if="totals.hidden"> · {{ totals.hidden }} hidden</template>
            </p>
          </div>

          <ul
            v-if="draft.participants.length"
            class="flex flex-wrap gap-2"
            aria-label="Player characters"
          >
            <li
              v-for="p in draft.participants"
              :key="p.id"
              class="inline-flex items-center gap-1 rounded-control border border-line bg-surface py-1 pr-1 pl-3"
            >
              {{ p.displayName }}
              <span v-if="p.kind === 'temporary'" class="text-sm text-muted">(temporary)</span>
              <button
                type="button"
                class="inline-flex size-9 items-center justify-center rounded-control hover:bg-raised"
                :aria-label="`Remove ${p.displayName}`"
                @click="apply((d) => removeParticipant(d, p.id))"
              >
                <X class="size-4" aria-hidden="true" />
              </button>
            </li>
          </ul>
          <p v-else class="text-sm text-muted">No player characters selected.</p>

          <p
            v-if="!draft.creatures.length"
            class="rounded-panel border border-dashed border-line p-4 text-muted"
          >
            Add enemies or allies from the library.
          </p>
          <BuilderCreatureCard
            v-for="e in draft.creatures"
            :key="e.entryId"
            :entry="e"
            :status="snapshotStatus(e, recordsById)"
            @quantity="(n) => apply((d) => setQuantity(d, e.entryId, n, newUuid))"
            @grouping="(g) => apply((d) => setGrouping(d, e.entryId, g))"
            @entry="(patch) => apply((d) => updateEntry(d, e.entryId, patch))"
            @instance="(id, patch) => apply((d) => updateInstance(d, e.entryId, id, patch))"
            @refresh="
              recordsById.get(e.creatureId) &&
              apply((d) => refreshSnapshot(d, e.entryId, recordsById.get(e.creatureId)!, nowIso()))
            "
            @remove="apply((d) => removeEntry(d, e.entryId))"
          />

          <PrepNotice v-if="missing.length" tone="info">
            {{ missing.length }} initiative value{{ missing.length === 1 ? '' : 's' }} not entered
            yet. That is fine: you can enter them in the lobby before combat begins.
          </PrepNotice>
        </section>
      </div>
    </template>
  </PrepPage>
</template>
