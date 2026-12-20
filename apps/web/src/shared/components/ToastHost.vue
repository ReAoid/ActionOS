<script setup lang="ts">
import { CircleAlert, CircleCheck, Info, X } from 'lucide-vue-next'
import { useAppStore } from '../../stores/app'

const app = useAppStore()
const icons = { success: CircleCheck, error: CircleAlert, info: Info }
</script>

<template>
  <Teleport to="body">
    <div class="toast-host" aria-live="polite" aria-atomic="false">
      <TransitionGroup name="toast">
        <div
          v-for="toast in app.toasts"
          :key="toast.id"
          class="toast"
          :class="`toast-${toast.tone}`"
          :role="toast.tone === 'error' ? 'alert' : 'status'"
        >
          <component :is="icons[toast.tone]" :size="19" aria-hidden="true" style="flex: 0 0 auto" />
          <span class="grow">{{ toast.message }}</span>
          <button type="button" class="toast-close" aria-label="关闭提示" @click="app.dismissToast(toast.id)">
            <X :size="16" aria-hidden="true" />
          </button>
        </div>
      </TransitionGroup>
    </div>
  </Teleport>
</template>

<style scoped>
.toast-host {
  position: fixed;
  z-index: 300;
  top: 1rem;
  right: 1rem;
  display: flex;
  flex-direction: column;
  gap: 0.6rem;
  width: min(24rem, calc(100vw - 2rem));
  pointer-events: none;
}

.toast {
  display: flex;
  align-items: flex-start;
  gap: 0.6rem;
  padding: 0.8rem 0.85rem;
  border-radius: var(--radius-md);
  border: 1px solid var(--color-border);
  background: var(--color-surface);
  color: var(--color-foreground);
  font-size: 0.88rem;
  line-height: 1.45;
  pointer-events: auto;
}

.toast-success {
  border-color: #a9d8bc;
  background: #f1fbf5;
}

.toast-error {
  border-color: #e5aaaa;
  background: #fff3f2;
  color: #701a1a;
}

.toast-info {
  border-color: #b5d8e4;
  background: #f1faff;
}

.toast-close {
  display: inline-grid;
  place-items: center;
  width: 30px;
  height: 30px;
  margin: -4px -4px 0 0;
  flex: 0 0 auto;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: inherit;
}

.toast-close:hover {
  background: rgba(0, 0, 0, 0.06);
}

.toast-enter-active,
.toast-leave-active {
  transition: opacity 180ms ease, transform 180ms ease;
}

.toast-enter-from,
.toast-leave-to {
  opacity: 0;
  transform: translateY(-6px);
}

@media (max-width: 720px) {
  .toast-host {
    top: 0.6rem;
    right: 0.6rem;
    width: calc(100vw - 1.2rem);
  }
}
</style>
