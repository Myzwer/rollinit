<script setup lang="ts">
import { ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useAdapters } from '@/lib/adapters/registry'
import { useIdentityStore } from '@/lib/stores/identity'
import BaseButton from '@/lib/ui/BaseButton.vue'
import BaseCard from '@/lib/ui/BaseCard.vue'
import BaseInput from '@/lib/ui/BaseInput.vue'

/**
 * DM sign-in. The mechanism (magic link vs password) is an open integration decision; this view
 * only needs the adapter outcome. Credentials are never stored, logged or put in the URL.
 */
const email = ref('')
const password = ref('')
const error = ref('')
const busy = ref(false)
const route = useRoute()
const router = useRouter()
const identity = useIdentityStore()

async function submit() {
  error.value = ''
  busy.value = true
  const res = await useAdapters().identity.signInOwner({
    email: email.value,
    ...(password.value ? { password: password.value } : {}),
  })
  busy.value = false
  if (!res.ok) {
    error.value = res.error.message
    return
  }
  await identity.refresh()
  const target =
    typeof route.query.redirect === 'string' && route.query.redirect.startsWith('/')
      ? route.query.redirect
      : '/'
  await router.replace(target)
}
</script>

<template>
  <BaseCard as="article" class="w-full max-w-md">
    <template #header><h1 class="text-2xl">Sign in</h1></template>
    <form class="grid gap-3" @submit.prevent="submit">
      <BaseInput v-model="email" label="Email" type="email" required />
      <BaseInput
        v-model="password"
        label="Password"
        type="password"
        hint="Lorem ipsum dolor sit amet."
      />
      <p v-if="error" role="alert" class="text-sm text-critical">{{ error }}</p>
      <BaseButton type="submit" variant="primary" :loading="busy">Sign in</BaseButton>
    </form>
  </BaseCard>
</template>
