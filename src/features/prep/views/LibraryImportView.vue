<script setup lang="ts">
import { ArrowLeft, ClipboardCopy, Download, Upload } from '@lucide/vue'
import { computed, onMounted, ref, useId } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import { useAdapters } from '@/lib/adapters/registry'
import BaseButton from '@/lib/ui/BaseButton.vue'
import BaseCard from '@/lib/ui/BaseCard.vue'
import BaseTabs from '@/lib/ui/BaseTabs.vue'
import { MAX_IMPORT_BYTES, type ImportIssue } from '@/schemas/import'
import IssueList from '../components/IssueList.vue'
import PrepLink from '../components/PrepLink.vue'
import PrepNotice from '../components/PrepNotice.vue'
import PrepPage from '../components/PrepPage.vue'
import PrepTextarea from '../components/PrepTextarea.vue'
import { copyText, downloadText, readFileText } from '../core/browser'
import { parseCreatureText, safeBuilderReturn } from '../core/importing'
import { buildIngestionPrompt, buildIngestionSpec, INGESTION_SPEC_TITLE } from '../ingestion/spec'

const JSON_PLACEHOLDER = '{ "schemaVersion": 1, "name": "…" }'

const route = useRoute()
const router = useRouter()
const library = useAdapters().library

const mode = ref(route.query.mode === 'ai' ? 'ai' : 'json')
const returnTo = computed(() => safeBuilderReturn(route.query.returnTo))

const text = ref('')
const privateSource = ref('')
const issues = ref<ImportIssue[]>([])
const saving = ref(false)
const copyState = ref<'idle' | 'copied' | 'failed'>('idle')
const fileId = useId()
const aiEnabled = ref<boolean | null>(null)

async function copyPrompt() {
  copyState.value = (await copyText(buildIngestionPrompt())) ? 'copied' : 'failed'
}

function downloadSpec() {
  downloadText('rollinit-ingestion-spec-v1.md', buildIngestionSpec(), 'text/markdown')
}

async function onFile(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  if (!file) return
  try {
    text.value = await readFileText(file, MAX_IMPORT_BYTES)
    issues.value = []
  } catch (e) {
    issues.value = [
      { path: '', message: e instanceof Error ? e.message : 'Could not read the file.' },
    ]
  } finally {
    input.value = ''
  }
}

async function importJson() {
  issues.value = []
  const parsed = parseCreatureText(text.value)
  if (!parsed.ok) {
    issues.value = parsed.errors
    return
  }
  saving.value = true
  const res = await library.saveCreature({
    definition: parsed.creature,
    ...(privateSource.value.trim() ? { privateSourceText: privateSource.value } : {}),
  })
  saving.value = false
  if (!res.ok) {
    issues.value = res.error.issues?.length
      ? res.error.issues
      : [{ path: '', message: res.error.message }]
    return
  }
  if (returnTo.value) {
    await router.push({ path: returnTo.value, query: { added: res.value.id } })
  } else {
    await router.push({
      name: 'library-creature',
      params: { id: res.value.id },
      query: { imported: '1' },
    })
  }
}

onMounted(async () => {
  const res = await library.getSettings()
  aiEnabled.value = res.ok ? res.value.aiImporter.enabled : false
})
</script>

<template>
  <PrepPage title="Import creature">
    <template #actions>
      <PrepLink :to="returnTo ?? { name: 'library' }" variant="ghost">
        <ArrowLeft class="size-4" aria-hidden="true" />{{
          returnTo ? 'Back to encounter' : 'Back to library'
        }}
      </PrepLink>
    </template>

    <PrepNotice v-if="returnTo">
      Your encounter draft is kept. After a successful import you go straight back to it with the
      new creature added.
    </PrepNotice>

    <BaseTabs
      v-model="mode"
      label="Import method"
      :items="[
        { value: 'json', label: 'Import JSON' },
        { value: 'ai', label: 'AI importer' },
      ]"
    >
      <template #json>
        <div class="grid gap-4">
          <BaseCard>
            <template #header>
              <h2 class="text-lg">1. Get JSON for your stat block</h2>
            </template>
            <p class="text-sm text-muted">
              Copy the ingestion prompt ({{ INGESTION_SPEC_TITLE }}), paste it into any assistant
              followed by the stat block you already have, then paste the JSON answer below. No
              account or API key is needed.
            </p>
            <template #footer>
              <BaseButton @click="copyPrompt">
                <ClipboardCopy class="size-4" aria-hidden="true" />Copy ingestion prompt
              </BaseButton>
              <BaseButton variant="ghost" @click="downloadSpec">
                <Download class="size-4" aria-hidden="true" />Download spec (.md)
              </BaseButton>
              <span v-if="copyState === 'copied'" role="status" class="text-sm text-success">
                Prompt copied.
              </span>
              <span v-else-if="copyState === 'failed'" role="status" class="text-sm text-attention">
                Copy was blocked by the browser. Use Download spec instead.
              </span>
            </template>
          </BaseCard>

          <BaseCard>
            <template #header>
              <h2 class="text-lg">2. Paste or upload the creature JSON</h2>
            </template>
            <form class="grid gap-3" @submit.prevent="importJson">
              <PrepTextarea
                v-model="text"
                label="Creature JSON"
                :rows="12"
                monospace
                :placeholder="JSON_PLACEHOLDER"
                hint="A valid creature is saved to the library immediately. You can inspect or edit it afterwards."
              />
              <div class="flex flex-wrap items-center gap-3">
                <label
                  :for="fileId"
                  class="inline-flex min-h-touch cursor-pointer items-center gap-2 rounded-control border border-line bg-raised px-4 py-2 hover:bg-line focus-within:outline-2 focus-within:outline-focus"
                >
                  <Upload class="size-4" aria-hidden="true" />Upload .json file
                  <input
                    :id="fileId"
                    type="file"
                    accept=".json,application/json,text/plain"
                    class="sr-only"
                    @change="onFile"
                  />
                </label>
              </div>
              <details>
                <summary class="cursor-pointer text-sm text-muted">
                  Keep the original source text privately (optional)
                </summary>
                <div class="mt-2">
                  <PrepTextarea
                    v-model="privateSource"
                    label="Private source text"
                    :rows="5"
                    hint="Stored with this creature for your reference only. Never shown to players."
                  />
                </div>
              </details>
              <IssueList :issues="issues" title="Not imported. Nothing was saved." />
              <div>
                <BaseButton type="submit" variant="primary" :loading="saving">
                  Import and save
                </BaseButton>
              </div>
            </form>
          </BaseCard>
        </div>
      </template>

      <template #ai>
        <BaseCard>
          <template #header>
            <h2 class="text-lg">AI importer</h2>
          </template>
          <div class="grid gap-3">
            <PrepNotice v-if="aiEnabled === false" tone="info" title="The AI importer is off">
              It is optional and only used during preparation, never in combat. Import JSON works
              without it. You can turn it on in
              <RouterLink :to="{ name: 'settings' }" class="underline">Settings</RouterLink> once a
              provider has been authorized.
            </PrepNotice>
            <PrepNotice v-else-if="aiEnabled" tone="attention" title="No AI provider is configured">
              The importer is enabled in Settings, but no provider has been authorized on the server
              yet, so nothing can be sent. Use Import JSON in the meantime.
            </PrepNotice>
            <PrepTextarea
              model-value=""
              label="Stat block text"
              :rows="6"
              disabled
              hint="Unavailable until a provider is configured."
            />
            <div>
              <BaseButton variant="primary" disabled disabled-reason="No AI provider is configured">
                Convert and save
              </BaseButton>
            </div>
          </div>
        </BaseCard>
      </template>
    </BaseTabs>
  </PrepPage>
</template>
