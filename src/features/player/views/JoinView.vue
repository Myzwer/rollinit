<script setup lang="ts">
import { LogIn, RotateCcw, UserRound } from '@lucide/vue'
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useAdapters } from '@/lib/adapters/registry'
import { useIdentityStore } from '@/lib/stores/identity'
import BaseButton from '@/lib/ui/BaseButton.vue'
import BaseCard from '@/lib/ui/BaseCard.vue'
import BaseInput from '@/lib/ui/BaseInput.vue'
import { JoinCode, type JoinLookupResponse } from '@/schemas/commands'
import { normalizeJoinCode } from '@/schemas/join-code'
import { playerMessage } from '../model/messages'
import { rememberSeat, rememberedSeat } from '../model/seatMemory'
import { screenFor } from '../model/view'

/**
 * Join by code: anonymous guest session -> lobby lookup (names only) -> claim a seat. The server
 * rate-limits and gives one generic failure for wrong, expired or ended codes.
 */
const route = useRoute()
const router = useRouter()
const identity = useIdentityStore()

const code = ref(typeof route.params.code === 'string' ? route.params.code : '')
const codeError = ref<string | undefined>()
const lobby = ref<JoinLookupResponse | null>(null)
const busy = ref(false)
const claiming = ref<string | null>(null)
const error = ref<string | null>(null)

const mySeat = computed(() => (lobby.value ? rememberedSeat(lobby.value.encounterId) : null))

async function lookup() {
  error.value = null
  const parsed = JoinCode.safeParse(code.value)
  if (!parsed.success) {
    codeError.value = 'Codes are 12 letters and numbers, like ABCD-EFGH-JKMN.'
    return
  }
  codeError.value = undefined
  busy.value = true
  try {
    const guest = await useAdapters().identity.ensureGuest()
    if (!guest.ok) {
      error.value = playerMessage(guest.error)
      return
    }
    await identity.refresh()
    const res = await useAdapters().identity.lookupLobby(parsed.data)
    if (!res.ok) {
      lobby.value = null
      error.value = playerMessage(res.error)
      return
    }
    lobby.value = res.value
  } finally {
    busy.value = false
  }
}

async function claim(participantId: string) {
  if (!lobby.value) return
  error.value = null
  claiming.value = participantId
  try {
    const res = await useAdapters().identity.claimSeat({
      code: normalizeJoinCode(code.value),
      participantId,
    })
    if (!res.ok) {
      error.value = playerMessage(res.error)
      if (res.error.code === 'seat_taken') await lookup()
      return
    }
    rememberSeat(res.value.encounterId, res.value.participantId)
    const screen = screenFor(lobby.value.status)
    await router.push({
      name: screen === 'lobby' ? 'play-lobby' : 'play-live',
      params: { id: res.value.encounterId },
    })
  } finally {
    claiming.value = null
  }
}

watch(
  () => route.params.code,
  (next) => {
    if (typeof next === 'string' && next !== code.value) {
      code.value = next
      void lookup()
    }
  },
)

onMounted(() => {
  if (code.value) void lookup()
})
</script>

<template>
  <div class="grid w-full max-w-lg gap-4 justify-self-center">
    <BaseCard as="section" aria-labelledby="join-heading">
      <template #header>
        <h1 id="join-heading" class="text-2xl">Join the encounter</h1>
      </template>
      <form class="grid gap-3" @submit.prevent="lookup">
        <BaseInput
          v-model="code"
          label="Encounter code"
          hint="Ask the DM for the code, or scan their QR code."
          :error="codeError"
          required
        />
        <BaseButton type="submit" variant="primary" :loading="busy">
          <LogIn class="size-5" aria-hidden="true" />
          Find encounter
        </BaseButton>
      </form>
      <p v-if="error" role="alert" class="mt-3 text-critical">{{ error }}</p>
    </BaseCard>

    <BaseCard v-if="lobby" as="section" aria-labelledby="seat-heading">
      <template #header>
        <div class="grid gap-1">
          <h2 id="seat-heading" class="text-xl">{{ lobby.name }}</h2>
          <p class="text-sm text-muted">Choose your character.</p>
        </div>
      </template>
      <ul class="grid gap-2" aria-label="Characters">
        <li v-for="seat in lobby.seats" :key="seat.participantId">
          <BaseButton
            class="w-full justify-start"
            :variant="seat.claimed && mySeat !== seat.participantId ? 'ghost' : 'secondary'"
            :disabled="seat.claimed && mySeat !== seat.participantId"
            :loading="claiming === seat.participantId"
            @click="claim(seat.participantId)"
          >
            <RotateCcw
              v-if="seat.claimed && mySeat === seat.participantId"
              class="size-5"
              aria-hidden="true"
            />
            <UserRound v-else class="size-5" aria-hidden="true" />
            <span>{{ seat.displayName }}</span>
            <span class="ml-auto text-sm text-muted">
              <template v-if="seat.claimed && mySeat === seat.participantId">Rejoin</template>
              <template v-else-if="seat.claimed">Taken</template>
              <template v-else>Available</template>
            </span>
          </BaseButton>
        </li>
      </ul>
    </BaseCard>
  </div>
</template>
