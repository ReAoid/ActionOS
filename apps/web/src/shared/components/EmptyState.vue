<script setup lang="ts">
import { Inbox } from 'lucide-vue-next'

withDefaults(defineProps<{ title: string; description?: string }>(), { description: '' })
</script>

<template>
  <div class="empty-state">
    <div class="empty-state-icon" aria-hidden="true">
      <slot name="icon"><Inbox :size="24" /></slot>
    </div>
    <h3>{{ title }}</h3>
    <p v-if="description">{{ description }}</p>
    <div v-if="$slots.default" class="cluster" style="justify-content: center; margin-top: 0.35rem">
      <slot />
    </div>
  </div>
</template>
