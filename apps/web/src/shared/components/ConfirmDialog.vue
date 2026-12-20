<script setup lang="ts">
import { AlertTriangle, LoaderCircle } from 'lucide-vue-next'
import BaseModal from './BaseModal.vue'

withDefaults(
  defineProps<{
    open: boolean
    title: string
    message: string
    confirmLabel?: string
    cancelLabel?: string
    tone?: 'primary' | 'danger'
    loading?: boolean
  }>(),
  { confirmLabel: '确认', cancelLabel: '取消', tone: 'primary', loading: false },
)
const emit = defineEmits<{ confirm: []; cancel: [] }>()
</script>

<template>
  <BaseModal :open="open" :title="title" size="sm" @close="emit('cancel')">
    <div class="confirm-content">
      <div class="confirm-icon" :class="{ danger: tone === 'danger' }" aria-hidden="true">
        <AlertTriangle :size="22" />
      </div>
      <p class="confirm-message">{{ message }}</p>
      <div v-if="$slots.default" class="confirm-extra">
        <slot />
      </div>
    </div>
    <template #footer>
      <button type="button" class="btn btn-secondary" :disabled="loading" @click="emit('cancel')">
        {{ cancelLabel }}
      </button>
      <button
        type="button"
        class="btn"
        :class="tone === 'danger' ? 'btn-danger-solid' : 'btn-primary'"
        :disabled="loading"
        data-autofocus
        @click="emit('confirm')"
      >
        <LoaderCircle v-if="loading" :size="16" class="spin" aria-hidden="true" />
        {{ confirmLabel }}
      </button>
    </template>
  </BaseModal>
</template>

<style scoped>
.confirm-content {
  display: flex;
  align-items: flex-start;
  gap: 0.9rem;
}

.confirm-icon {
  display: grid;
  place-items: center;
  width: 44px;
  height: 44px;
  flex: 0 0 auto;
  border-radius: 12px;
  color: var(--color-warning);
  background: var(--color-warning-soft);
}

.confirm-icon.danger {
  color: var(--color-destructive);
  background: var(--color-destructive-soft);
}

.confirm-message {
  margin: 0.1rem 0 0;
  white-space: pre-line;
}

.confirm-extra {
  margin-top: 0.75rem;
}

.spin {
  animation: spin 0.8s linear infinite;
}

@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}
</style>
