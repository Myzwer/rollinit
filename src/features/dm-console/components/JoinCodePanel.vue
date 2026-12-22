<script setup lang="ts">
import { Copy, RefreshCw } from '@lucide/vue'
import { encode } from 'uqr'
import { computed, ref } from 'vue'
import BaseButton from '@/lib/ui/BaseButton.vue'
import { formatJoinCode, normalizeJoinCode } from '@/schemas/join-code'

/**
 * Player join: the plaintext code is only known right after it is created (Start encounter or
 * "New join code"); only its hash is stored. The QR code is generated locally (no service) and
 * encodes the same join link that is printed beside it.
 */
const props = defineProps<{
  joinCode: string | null
  /** Disabled reason for generating a new code (offline, read-only, finished). */
  disabledReason?: string | undefined
  busy?: boolean
}>()
const emit = defineEmits<{ replace: []; copyFailed: [] }>()

const code = computed(() => (props.joinCode ? normalizeJoinCode(props.joinCode) : null))
const display = computed(() => (code.value ? formatJoinCode(code.value) : null))
const joinUrl = computed(() => (code.value ? `${location.origin}/join/${code.value}` : null))

/** One SVG path of dark modules; `shape-rendering` keeps edges crisp at any size. */
const qr = computed(() => {
  if (!joinUrl.value) return null
  const { data, size } = encode(joinUrl.value, { ecc: 'M', border: 2 })
  let d = ''
  data.forEach((row, y) =>
    row.forEach((dark, x) => {
      if (dark) d += `M${x} ${y}h1v1h-1z`
    }),
  )
  return { size, d }
})

const copied = ref(false)
async function copyLink() {
  if (!joinUrl.value) return
  try {
    await navigator.clipboard.writeText(joinUrl.value)
    copied.value = true
  } catch {
    emit('copyFailed')
  }
}
</script>

<template>
  <section
    class="grid gap-3 rounded-panel border border-line bg-surface p-4"
    aria-labelledby="join-h"
  >
    <h2 id="join-h" class="text-lg">Player join</h2>
    <div v-if="display && joinUrl && qr" class="grid gap-4 sm:grid-cols-[auto_minmax(0,1fr)]">
      <svg
        role="img"
        :aria-label="`QR code for the join link ${joinUrl}`"
        :viewBox="`0 0 ${qr.size} ${qr.size}`"
        shape-rendering="crispEdges"
        class="size-40 rounded-control bg-white p-1 text-black"
        data-testid="join-qr"
      >
        <path :d="qr.d" fill="currentColor" />
      </svg>
      <div class="grid content-start gap-2">
        <p class="flex flex-wrap items-center gap-3">
          <span class="text-sm text-muted">Code</span>
          <span class="tabular font-heading text-3xl tracking-widest" data-testid="join-code">
            {{ display }}
          </span>
        </p>
        <p class="flex flex-wrap items-center gap-2">
          <a :href="joinUrl" class="break-all text-highlight underline">{{ joinUrl }}</a>
          <BaseButton variant="ghost" @click="copyLink">
            <Copy class="size-4" aria-hidden="true" />{{ copied ? 'Copied' : 'Copy link' }}
          </BaseButton>
        </p>
        <p class="text-xs text-muted">
          Shown once. Only a hash is stored, so note it now if players still need to join.
        </p>
      </div>
    </div>
    <p v-else class="text-sm text-muted">
      The join code is not stored in readable form. Generate a new one if players still need to
      join; players who already joined keep their seats.
    </p>
    <div>
      <BaseButton
        variant="ghost"
        :loading="busy"
        :disabled="disabledReason !== undefined"
        :disabled-reason="disabledReason"
        data-testid="replace-join-code"
        @click="emit('replace')"
      >
        <RefreshCw class="size-4" aria-hidden="true" />New join code
      </BaseButton>
      <p v-if="joinCode" class="mt-1 text-xs text-muted">
        A new code replaces this one immediately. Seats already taken are kept.
      </p>
    </div>
  </section>
</template>
