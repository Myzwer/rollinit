<script setup lang="ts">
import type { ImportIssue } from '@/schemas/import'
import PrepNotice from './PrepNotice.vue'

/** Path-addressed validation errors, readable and without stack traces. */
defineProps<{ issues: ImportIssue[]; title: string }>()
</script>

<template>
  <PrepNotice v-if="issues.length" tone="error" :title="title">
    <ul class="grid gap-1" data-testid="issue-list">
      <li v-for="(issue, i) in issues" :key="i" class="break-words">
        <code v-if="issue.path" class="rounded bg-canvas px-1 text-highlight">{{
          issue.path
        }}</code>
        {{ issue.message }}
      </li>
    </ul>
  </PrepNotice>
</template>
