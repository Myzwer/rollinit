<script setup lang="ts">
import { TabsContent, TabsList, TabsRoot, TabsTrigger } from 'reka-ui'

export interface TabItem {
  value: string
  label: string
  /** Optional attention count (e.g. unresolved damage). Rendered with text, not colour alone. */
  badge?: number
}

defineProps<{ items: TabItem[]; label: string }>()
const model = defineModel<string>({ required: true })
</script>

<template>
  <TabsRoot v-model="model" class="grid gap-3">
    <TabsList :aria-label="label" class="flex flex-wrap gap-1 border-b border-line">
      <TabsTrigger
        v-for="item in items"
        :key="item.value"
        :value="item.value"
        class="inline-flex min-h-touch items-center gap-2 rounded-t-control border border-b-0 border-transparent px-4 py-2 text-base text-muted data-[state=active]:border-line data-[state=active]:bg-surface data-[state=active]:text-ink"
      >
        {{ item.label }}
        <span
          v-if="item.badge"
          class="tabular rounded-control bg-attention-bg px-1.5 text-sm text-attention"
        >
          {{ item.badge }}<span class="sr-only"> need attention</span>
        </span>
      </TabsTrigger>
    </TabsList>
    <TabsContent
      v-for="item in items"
      :key="item.value"
      :value="item.value"
      class="outline-offset-4"
    >
      <slot :name="item.value" />
    </TabsContent>
  </TabsRoot>
</template>
