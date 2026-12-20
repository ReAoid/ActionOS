<script setup lang="ts">
import { CircleAlert, RotateCcw } from 'lucide-vue-next'

defineProps<{ message: string; title?: string }>()
const emit = defineEmits<{ retry: [] }>()
</script>

<template>
  <div class="alert alert-danger error-block" role="alert">
    <div class="row align-start">
      <CircleAlert :size="20" aria-hidden="true" style="flex: 0 0 auto; margin-top: 2px" />
      <div class="grow">
        <strong>{{ title ?? '加载失败' }}</strong>
        <p class="error-message">{{ message }}</p>
      </div>
      <button type="button" class="btn btn-sm btn-secondary" @click="emit('retry')">
        <RotateCcw :size="15" aria-hidden="true" />重试
      </button>
    </div>
  </div>
</template>

<style scoped>
.error-block {
  padding: 1rem;
}

.error-message {
  margin: 0.2rem 0 0;
  font-size: 0.88rem;
}
</style>
