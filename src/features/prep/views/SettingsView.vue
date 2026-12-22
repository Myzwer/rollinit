<script setup lang="ts">
import { Download, Upload } from '@lucide/vue'
import { onMounted, ref, useId } from 'vue'
import { useAdapters } from '@/lib/adapters/registry'
import BaseButton from '@/lib/ui/BaseButton.vue'
import BaseCard from '@/lib/ui/BaseCard.vue'
import type { ExportEnvelopeV1, ImportConflictPolicy, ImportPlan } from '@/schemas/export'
import type { AppSettingsV1 } from '@/schemas/features'
import type { ImportIssue } from '@/schemas/import'
import ConfirmDialog from '../components/ConfirmDialog.vue'
import IssueList from '../components/IssueList.vue'
import PrepNotice from '../components/PrepNotice.vue'
import PrepPage from '../components/PrepPage.vue'
import {
  MAX_BACKUP_BYTES,
  POLICY_TEXT,
  backupFilename,
  envelopeCounts,
  parseBackupText,
} from '../core/backup'
import { downloadText, readFileText } from '../core/browser'
import { cloneData } from '../core/canonical'

const library = useAdapters().library
const fileId = useId()

const settings = ref<AppSettingsV1 | null>(null)
const loadError = ref<string | null>(null)
const savingSettings = ref(false)
const settingsNotice = ref<string | null>(null)

const exporting = ref(false)
const exportError = ref<string | null>(null)

const backup = ref<ExportEnvelopeV1 | null>(null)
const backupName = ref('')
const backupIssues = ref<ImportIssue[]>([])
const policy = ref<ImportConflictPolicy>('skip')
const plan = ref<ImportPlan | null>(null)
const planning = ref(false)
const applying = ref(false)
const confirmOpen = ref(false)
const restoreResult = ref<ImportPlan | null>(null)

const TOGGLES = [
  ['collaboration', 'Player collaboration (shared notes, nicknames, journals)'],
  ['suggestions', 'Action suggestions between players (experimental)'],
  ['recap', 'Victory recap'],
  ['makeYourMark', '“Make Your Mark” award'],
] as const

async function load() {
  const res = await library.getSettings()
  if (res.ok) settings.value = cloneData(res.value)
  else loadError.value = res.error.message
}

async function saveSettings() {
  if (!settings.value) return
  savingSettings.value = true
  settingsNotice.value = null
  const res = await library.saveSettings(settings.value)
  savingSettings.value = false
  if (res.ok) {
    settings.value = cloneData(res.value)
    settingsNotice.value = 'Settings saved. They apply to encounters you start from now on.'
  } else {
    loadError.value = res.error.message
  }
}

async function exportBackup() {
  exporting.value = true
  exportError.value = null
  const res = await library.exportAll()
  exporting.value = false
  if (!res.ok) {
    exportError.value = res.error.message
    return
  }
  downloadText(backupFilename(res.value.exportedAt), `${JSON.stringify(res.value, null, 2)}\n`)
}

function resetRestore() {
  backup.value = null
  plan.value = null
  restoreResult.value = null
  backupIssues.value = []
}

async function onBackupFile(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  resetRestore()
  backupName.value = file.name
  try {
    const parsed = parseBackupText(await readFileText(file, MAX_BACKUP_BYTES))
    if (parsed.ok) backup.value = parsed.envelope
    else backupIssues.value = parsed.errors
  } catch (e) {
    backupIssues.value = [
      { path: '', message: e instanceof Error ? e.message : 'Could not read the file.' },
    ]
  }
}

async function preview() {
  if (!backup.value) return
  planning.value = true
  restoreResult.value = null
  const res = await library.planImport(backup.value, policy.value)
  planning.value = false
  if (res.ok) plan.value = res.value
  else
    backupIssues.value = res.error.issues?.length
      ? res.error.issues
      : [{ path: '', message: res.error.message }]
}

async function apply() {
  if (!backup.value) return
  applying.value = true
  const res = await library.applyImport(backup.value, policy.value)
  applying.value = false
  confirmOpen.value = false
  if (!res.ok) {
    backupIssues.value = res.error.issues?.length
      ? res.error.issues
      : [{ path: '', message: res.error.message }]
    return
  }
  restoreResult.value = res.value
  plan.value = null
  backup.value = null
  await load()
}

function requestApply() {
  if (policy.value === 'replace' && (plan.value?.replace ?? 0) > 0) confirmOpen.value = true
  else void apply()
}

onMounted(load)
</script>

<template>
  <PrepPage title="Settings and backup">
    <PrepNotice v-if="loadError" tone="error">{{ loadError }}</PrepNotice>

    <BaseCard v-if="settings">
      <template #header><h2 class="text-lg">Default table features</h2></template>
      <form class="grid gap-3" @submit.prevent="saveSettings">
        <label v-for="[k, label] in TOGGLES" :key="k" class="flex min-h-touch items-center gap-3">
          <input
            v-model="settings.defaultFeatures[k]"
            type="checkbox"
            class="size-4 accent-primary"
          />
          {{ label }}
        </label>
        <label class="flex flex-wrap items-center gap-3">
          Collaboration unlocks in round
          <input
            v-model.number="settings.defaultFeatures.collaborationUnlockRound"
            type="number"
            min="1"
            max="20"
            class="tabular min-h-touch w-20 rounded-control border border-line bg-canvas px-2 text-ink"
          />
        </label>
        <label class="flex flex-wrap items-center gap-3">
          Player turn timer
          <select
            v-model="settings.defaultFeatures.playerTimer"
            class="min-h-touch rounded-control border border-line bg-canvas px-2 text-ink"
          >
            <option value="elapsed">Show elapsed time</option>
            <option value="off">Off</option>
          </select>
        </label>

        <fieldset class="mt-2 grid gap-2 border-t border-line pt-3">
          <legend class="font-heading text-lg">AI importer (optional)</legend>
          <label class="flex min-h-touch items-center gap-3">
            <input
              v-model="settings.aiImporter.enabled"
              type="checkbox"
              class="size-4 accent-primary"
            />
            Allow the AI importer during preparation
          </label>
          <p class="text-sm text-muted">
            Status: no provider has been authorized, so the AI importer is unavailable whatever this
            switch says. It never runs during combat, and Import JSON always works without it.
          </p>
        </fieldset>

        <PrepNotice v-if="settingsNotice" tone="success">{{ settingsNotice }}</PrepNotice>
        <div>
          <BaseButton type="submit" variant="primary" :loading="savingSettings">
            Save settings
          </BaseButton>
        </div>
      </form>
    </BaseCard>

    <BaseCard>
      <template #header><h2 class="text-lg">Backup</h2></template>
      <p class="text-sm text-muted">
        Downloads your creature library, party roster, prepared encounters and settings as one JSON
        file. It contains no passwords or keys and no finished-encounter history. Keep it somewhere
        safe; it does not depend on the hosted service.
      </p>
      <PrepNotice v-if="exportError" tone="error">{{ exportError }}</PrepNotice>
      <template #footer>
        <BaseButton :loading="exporting" @click="exportBackup">
          <Download class="size-4" aria-hidden="true" />Download backup
        </BaseButton>
      </template>
    </BaseCard>

    <BaseCard>
      <template #header><h2 class="text-lg">Restore from backup</h2></template>
      <div class="grid gap-3">
        <p class="text-sm text-muted">
          The file is checked first and nothing changes until you confirm. Existing records are
          never overwritten unless you choose “Replace existing”.
        </p>
        <div>
          <label
            :for="fileId"
            class="inline-flex min-h-touch cursor-pointer items-center gap-2 rounded-control border border-line bg-raised px-4 py-2 hover:bg-line focus-within:outline-2 focus-within:outline-focus"
          >
            <Upload class="size-4" aria-hidden="true" />Choose backup file
            <input
              :id="fileId"
              type="file"
              accept=".json,application/json"
              class="sr-only"
              @change="onBackupFile"
            />
          </label>
        </div>

        <IssueList :issues="backupIssues" :title="`${backupName || 'Backup'} cannot be restored`" />

        <template v-if="backup">
          <PrepNotice tone="info" :title="backupName">
            Exported {{ new Date(backup.exportedAt).toLocaleString() }}:
            {{ envelopeCounts(backup).creatures }} creatures,
            {{ envelopeCounts(backup).party }} characters,
            {{ envelopeCounts(backup).preparedEncounters }} prepared encounters.
          </PrepNotice>
          <fieldset class="grid gap-2">
            <legend class="mb-1 font-medium">If a record already exists</legend>
            <label
              v-for="(meta, key) in POLICY_TEXT"
              :key="key"
              class="flex items-start gap-3 rounded-control border border-line p-3"
            >
              <input
                v-model="policy"
                type="radio"
                name="restore-policy"
                :value="key"
                class="mt-1 size-4 accent-primary"
                @change="plan = null"
              />
              <span class="grid gap-0.5">
                <span>{{ meta.label }}</span>
                <span class="text-sm text-muted">{{ meta.detail }}</span>
              </span>
            </label>
          </fieldset>
          <div>
            <BaseButton :loading="planning" @click="preview">Check what will change</BaseButton>
          </div>
        </template>

        <PrepNotice v-if="plan" tone="attention" title="Ready to restore">
          <p class="tabular" data-testid="restore-plan">
            {{ plan.create }} to add · {{ plan.replace }} to replace · {{ plan.skip }} to skip
          </p>
          <ul v-if="plan.conflicts.length" class="mt-1 grid gap-0.5">
            <li v-for="c in plan.conflicts.slice(0, 10)" :key="`${c.type}-${c.id}`">
              Already exists: {{ c.name }} ({{ c.type }})
            </li>
            <li v-if="plan.conflicts.length > 10">…and {{ plan.conflicts.length - 10 }} more</li>
          </ul>
          <div class="mt-2">
            <BaseButton variant="primary" :loading="applying" @click="requestApply">
              Restore
            </BaseButton>
          </div>
        </PrepNotice>

        <PrepNotice v-if="restoreResult" tone="success" title="Restore complete">
          {{ restoreResult.create }} added, {{ restoreResult.replace }} replaced,
          {{ restoreResult.skip }} skipped.
        </PrepNotice>
      </div>
    </BaseCard>

    <ConfirmDialog
      v-model:open="confirmOpen"
      title="Replace existing records?"
      :description="`${plan?.replace ?? 0} existing records and your settings will be overwritten by the backup. This cannot be undone.`"
      confirm-label="Replace and restore"
      :loading="applying"
      @confirm="apply"
    />
  </PrepPage>
</template>
