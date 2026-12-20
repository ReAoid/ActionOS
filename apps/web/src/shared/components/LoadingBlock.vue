<script setup lang="ts">
withDefaults(defineProps<{ rows?: number; label?: string }>(), { rows: 3, label: '正在加载…' })
</script>

<template>
  <div class="loading-block" role="status" aria-live="polite" :aria-label="label">
    <div v-for="index in rows" :key="index" class="skeleton" :style="{ width: index % 2 ? '100%' : '72%' }" />
    <span class="sr-only">{{ label }}</span>
  </div>
</template>
