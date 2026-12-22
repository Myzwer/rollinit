import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { useAdapters } from '../adapters/registry'
import type { Identity } from '../adapters/types'

/** Who the browser is signed in as. The server never trusts this; it re-derives identity per request. */
export const useIdentityStore = defineStore('identity', () => {
  const identity = ref<Identity | null>(null)
  const ready = ref(false)
  const isOwner = computed(() => identity.value?.kind === 'owner')
  const isGuest = computed(() => identity.value?.kind === 'guest')

  async function refresh() {
    identity.value = await useAdapters().identity.current()
    ready.value = true
  }
  async function signOut() {
    await useAdapters().identity.signOut()
    identity.value = null
  }
  return { identity, ready, isOwner, isGuest, refresh, signOut }
})
