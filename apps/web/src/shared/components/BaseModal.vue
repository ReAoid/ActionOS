<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref, useId, watch } from 'vue'
import { X } from 'lucide-vue-next'

const props = withDefaults(
  defineProps<{
    open: boolean
    title: string
    subtitle?: string
    size?: 'sm' | 'md' | 'lg' | 'xl'
  }>(),
  { subtitle: '', size: 'md' },
)
const emit = defineEmits<{ close: [] }>()
const titleId = useId()
const dialog = ref<HTMLElement | null>(null)
let returnFocus: HTMLElement | null = null

const focusableSelector =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

function focusFirst() {
  const root = dialog.value
  if (!root) return
  const target = root.querySelector<HTMLElement>('[data-autofocus]') ?? root.querySelector<HTMLElement>(focusableSelector) ?? root
  target.focus({ preventScroll: true })
}

function onKeydown(event: KeyboardEvent) {
  if (!props.open) return
  if (event.key === 'Escape') {
    event.preventDefault()
    emit('close')
    return
  }
  if (event.key !== 'Tab' || !dialog.value) return
  const nodes = Array.from(dialog.value.querySelectorAll<HTMLElement>(focusableSelector)).filter(
    (node) => node.offsetParent !== null || node === document.activeElement,
  )
  if (nodes.length === 0) {
    event.preventDefault()
    dialog.value.focus()
    return
  }
  const first = nodes[0]!
  const last = nodes[nodes.length - 1]!
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault()
    last.focus()
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault()
    first.focus()
  }
}

function lockScroll(lock: boolean) {
  if (typeof document === 'undefined') return
  document.body.style.overflow = lock ? 'hidden' : ''
}

watch(
  () => props.open,
  async (open) => {
    if (open) {
      returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
      lockScroll(true)
      await nextTick()
      focusFirst()
    } else {
      lockScroll(false)
      returnFocus?.focus?.({ preventScroll: true })
      returnFocus = null
    }
  },
  { immediate: true },
)

onBeforeUnmount(() => lockScroll(false))
</script>

<template>
  <Teleport to="body">
    <Transition name="modal-fade">
      <div v-if="open" class="modal-overlay" @mousedown.self="emit('close')">
        <section
          ref="dialog"
          class="modal-panel"
          :class="`modal-${size}`"
          role="dialog"
          aria-modal="true"
          :aria-labelledby="titleId"
          tabindex="-1"
          @keydown="onKeydown"
        >
          <header class="modal-header">
            <div class="grow">
              <h2 :id="titleId" class="modal-title">{{ title }}</h2>
              <p v-if="subtitle" class="modal-subtitle">{{ subtitle }}</p>
            </div>
            <button type="button" class="icon-button" aria-label="关闭对话框" @click="emit('close')">
              <X :size="20" aria-hidden="true" />
            </button>
          </header>
          <div class="modal-body">
            <slot />
          </div>
          <footer v-if="$slots.footer" class="modal-footer">
            <slot name="footer" />
          </footer>
        </section>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.modal-overlay {
  position: fixed;
  inset: 0;
  z-index: 200;
  display: grid;
  place-items: center;
  padding: 1rem;
  background: rgba(5, 31, 28, 0.58);
}

.modal-panel {
  display: flex;
  flex-direction: column;
  width: min(100%, 34rem);
  max-height: min(90vh, 56rem);
  background: var(--color-surface);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-xl);
  outline: none;
  overflow: hidden;
}

.modal-sm {
  width: min(100%, 26rem);
}

.modal-lg {
  width: min(100%, 50rem);
}

.modal-xl {
  width: min(100%, 68rem);
}

.modal-header {
  display: flex;
  align-items: flex-start;
  gap: 1rem;
  padding: 1.25rem 1.25rem 0.8rem;
}

.modal-title {
  margin: 0;
  font-size: 1.2rem;
  color: var(--color-primary-dark);
}

.modal-subtitle {
  margin: 0.35rem 0 0;
  font-size: 0.86rem;
  color: var(--color-muted-foreground);
}

.modal-body {
  padding: 0.5rem 1.25rem 1.25rem;
  overflow-y: auto;
}

.modal-footer {
  display: flex;
  justify-content: flex-end;
  flex-wrap: wrap;
  gap: 0.65rem;
  padding: 0.9rem 1.25rem;
  border-top: 1px solid var(--color-border);
  background: var(--color-surface-soft);
}

.modal-fade-enter-active,
.modal-fade-leave-active {
  transition: opacity 160ms ease;
}

.modal-fade-enter-from,
.modal-fade-leave-to {
  opacity: 0;
}

@media (max-width: 600px) {
  .modal-overlay {
    align-items: end;
    padding: 0;
  }

  .modal-panel,
  .modal-sm,
  .modal-lg,
  .modal-xl {
    width: 100%;
    max-height: 94dvh;
    border-radius: 22px 22px 0 0;
  }

  .modal-footer {
    padding-bottom: max(0.9rem, env(safe-area-inset-bottom));
  }
}
</style>
