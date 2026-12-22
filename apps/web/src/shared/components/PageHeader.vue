<script setup lang="ts">
withDefaults(
  defineProps<{
    eyebrow?: string
    title: string
    description?: string
    titleId?: string
  }>(),
  { eyebrow: '', description: '', titleId: undefined },
)
</script>

<template>
  <header class="page-header">
    <div class="page-heading">
      <p v-if="eyebrow" class="eyebrow">{{ eyebrow }}</p>
      <h1 :id="titleId" class="page-title">{{ title }}</h1>
      <p v-if="description" class="page-subtitle">{{ description }}</p>
      <slot name="meta" />
      <slot />
    </div>
    <slot name="actions" />
  </header>
</template>
