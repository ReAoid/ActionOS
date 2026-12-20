<script setup lang="ts">
import { nextTick, onBeforeUnmount, reactive, ref, watch } from 'vue'
import { CalendarDays, CirclePlus, Info, LoaderCircle, X } from 'lucide-vue-next'
import { PRIORITIES } from '@actionos/shared'
import { api, ApiError, errorMessage } from '../../../shared/api/client'
import type { Goal } from '../../../shared/api/types'
import { priorityLabel } from '../../../shared/utils/format'
import { useAppStore } from '../../../stores/app'

const props = defineProps<{ open: boolean }>()
const emit = defineEmits<{
  close: []
  created: [goalId: string]
}>()

const app = useAppStore()
const panel = ref<HTMLElement | null>(null)
const creating = ref(false)
const createError = ref('')
const formErrors = reactive<Record<string, string>>({})
const form = reactive({
  title: '',
  description: '',
  expectedResult: '',
  criteriaText: '',
  startDate: '',
  dueDate: '',
  priority: 'MEDIUM' as 'HIGH' | 'MEDIUM' | 'LOW',
})

let returnFocus: HTMLElement | null = null
const focusableSelector = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

function clearFormErrors() {
  for (const key of Object.keys(formErrors)) delete formErrors[key]
}

function resetForm() {
  form.title = ''
  form.description = ''
  form.expectedResult = ''
  form.criteriaText = ''
  form.startDate = ''
  form.dueDate = ''
  form.priority = 'MEDIUM'
  createError.value = ''
  clearFormErrors()
}

function focusFirst() {
  const root = panel.value
  if (!root) return
  const target = root.querySelector<HTMLElement>('[data-autofocus]')
    ?? root.querySelector<HTMLElement>(focusableSelector)
    ?? root
  target.focus({ preventScroll: true })
}

function requestClose() {
  if (creating.value) return
  emit('close')
}

function onKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    event.preventDefault()
    requestClose()
    return
  }

  if (event.key !== 'Tab' || !panel.value) return
  const nodes = Array.from(panel.value.querySelectorAll<HTMLElement>(focusableSelector)).filter(
    (node) => node.offsetParent !== null || node === document.activeElement,
  )

  if (nodes.length === 0) {
    event.preventDefault()
    panel.value.focus()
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

watch(
  () => props.open,
  async (open) => {
    if (open) {
      resetForm()
      returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
      document.body.style.overflow = 'hidden'
      await nextTick()
      focusFirst()
    } else {
      document.body.style.overflow = ''
      returnFocus?.focus({ preventScroll: true })
      returnFocus = null
    }
  },
  { immediate: true },
)

onBeforeUnmount(() => {
  document.body.style.overflow = ''
})

function validateCreate(): boolean {
  clearFormErrors()
  if (!form.title.trim()) formErrors.title = '请填写目标名称。'
  if (!form.expectedResult.trim()) formErrors.expectedResult = '请写清楚最终希望实现的结果。'
  if (!form.criteriaText.trim()) formErrors.completionCriteria = '至少填写一条可检查的目标验收标准。'
  if (form.startDate && form.dueDate && form.dueDate < form.startDate) {
    formErrors.dueDate = '目标截止日期不能早于计划开始日期。'
  }
  return Object.keys(formErrors).length === 0
}

async function createGoal() {
  if (creating.value || !validateCreate()) return

  creating.value = true
  createError.value = ''
  try {
    const criteria = form.criteriaText
      .split('\n')
      .map((line) => line.replace(/^[-*]\s*/, '').trim())
      .filter(Boolean)

    const result = await api.post<{ goal: Goal }>('/goals', {
      title: form.title.trim(),
      description: form.description.trim(),
      expectedResult: form.expectedResult.trim(),
      completionCriteria: criteria,
      startDate: form.startDate || null,
      dueDate: form.dueDate || null,
      priority: form.priority,
    })

    app.notify('目标已创建，已自动生成初始正式版本 V1 和 Working Plan。', 'success')
    emit('created', result.data.goal.id)
  } catch (e) {
    createError.value = errorMessage(e)
    if (e instanceof ApiError) {
      for (const detail of e.details) {
        const key = detail.path?.split('.').pop()
        if (key) formErrors[key] = detail.message
      }
    }
  } finally {
    creating.value = false
  }
}
</script>

<template>
  <Teleport to="body">
    <Transition name="goal-drawer">
      <div v-if="open" class="drawer-overlay" @mousedown.self="requestClose">
        <section
          ref="panel"
          class="goal-drawer-panel"
          role="dialog"
          aria-modal="true"
          aria-labelledby="goal-drawer-title"
          tabindex="-1"
          @keydown="onKeydown"
        >
          <header class="drawer-header">
            <div class="drawer-heading">
              <span class="drawer-heading-icon" aria-hidden="true"><CirclePlus :size="19" /></span>
              <div>
                <h2 id="goal-drawer-title">创建一个新目标</h2>
                <p>先定义目标本身，计划内容之后可以通过 Working Plan 完善。</p>
              </div>
            </div>
            <button type="button" class="icon-button drawer-close" aria-label="关闭创建目标面板" :disabled="creating" @click="requestClose">
              <X :size="19" aria-hidden="true" />
            </button>
          </header>

          <form id="goal-create-form" class="drawer-form" novalidate @submit.prevent="createGoal">
            <div v-if="createError" class="alert alert-danger" role="alert">{{ createError }}</div>

            <section class="form-section">
              <div class="form-section-heading">
                <span class="section-index">01</span>
                <div>
                  <h3>目标定义</h3>
                  <p>说明你要实现什么，以及为什么要实现。</p>
                </div>
              </div>

              <div class="field">
                <label class="label" for="goal-title">目标名称<span class="required-mark">必填</span></label>
                <input
                  id="goal-title"
                  v-model="form.title"
                  class="input"
                  maxlength="200"
                  placeholder="例如：通过研究生考试"
                  :aria-invalid="Boolean(formErrors.title)"
                  data-autofocus
                />
                <p v-if="formErrors.title" class="error-text" role="alert">{{ formErrors.title }}</p>
              </div>

              <div class="field">
                <label class="label" for="goal-description">背景描述<span class="required-mark">选填</span></label>
                <textarea
                  id="goal-description"
                  v-model="form.description"
                  class="textarea textarea-sm"
                  maxlength="5000"
                  placeholder="补充这个目标的背景、动机与范围。"
                />
              </div>
            </section>

            <section class="form-section">
              <div class="form-section-heading">
                <span class="section-index">02</span>
                <div>
                  <h3>成功标准</h3>
                  <p>明确如何判断整个目标真正实现。</p>
                </div>
              </div>

              <div class="field">
                <label class="label" for="goal-expected">预期结果<span class="required-mark">必填</span></label>
                <textarea
                  id="goal-expected"
                  v-model="form.expectedResult"
                  class="textarea textarea-sm"
                  maxlength="5000"
                  placeholder="最终要实现什么？写成一个可观察到的结果。"
                  :aria-invalid="Boolean(formErrors.expectedResult)"
                />
                <p v-if="formErrors.expectedResult" class="error-text" role="alert">{{ formErrors.expectedResult }}</p>
              </div>

              <div class="field">
                <label class="label" for="goal-criteria">目标验收标准<span class="required-mark">必填</span></label>
                <textarea
                  id="goal-criteria"
                  v-model="form.criteriaText"
                  class="textarea"
                  maxlength="4000"
                  placeholder="每行一条可检查的标准，例如：&#10;通过指定考试并达到录取要求&#10;取得正式录用结果"
                  :aria-invalid="Boolean(formErrors.completionCriteria)"
                />
                <p class="help">这是整个目标的验收依据，不等同于阶段验收标准或任务完成标准。每行填写一条。</p>
                <p v-if="formErrors.completionCriteria" class="error-text" role="alert">{{ formErrors.completionCriteria }}</p>
              </div>
            </section>

            <section class="form-section">
              <div class="form-section-heading">
                <span class="section-index">03</span>
                <div>
                  <h3>时间与日常安排</h3>
                  <p>用于目标管理和日常安排，可在后续调整。</p>
                </div>
              </div>

              <div class="date-fields">
                <div class="field">
                  <label class="label" for="goal-start">计划开始日期<span class="required-mark">选填</span></label>
                  <div class="date-input-wrap">
                    <CalendarDays :size="15" aria-hidden="true" />
                    <input id="goal-start" v-model="form.startDate" class="input" type="date" />
                  </div>
                </div>
                <div class="field">
                  <label class="label" for="goal-due">目标截止日期<span class="required-mark">选填</span></label>
                  <div class="date-input-wrap">
                    <CalendarDays :size="15" aria-hidden="true" />
                    <input
                      id="goal-due"
                      v-model="form.dueDate"
                      class="input"
                      type="date"
                      :aria-invalid="Boolean(formErrors.dueDate)"
                    />
                  </div>
                  <p v-if="formErrors.dueDate" class="error-text" role="alert">{{ formErrors.dueDate }}</p>
                </div>
              </div>

              <div class="field">
                <label class="label" for="goal-priority">日常优先级</label>
                <select id="goal-priority" v-model="form.priority" class="select">
                  <option v-for="priority in PRIORITIES" :key="priority" :value="priority">
                    {{ priorityLabel(priority) }}
                  </option>
                </select>
                <p class="help">用于日常任务安排，不会进入正式计划版本快照；系统不会擅自修改你的优先级。</p>
              </div>
            </section>

            <div class="drawer-info-note">
              <Info :size="16" aria-hidden="true" />
              <span>创建后自动生成正式计划 V1 和对应 Working Plan。V1 可以先只有目标定义，之后再逐步拆解阶段与任务。</span>
            </div>
          </form>

          <footer class="drawer-footer">
            <button type="button" class="btn btn-secondary" :disabled="creating" @click="requestClose">取消</button>
            <button type="submit" form="goal-create-form" class="btn btn-accent" :disabled="creating" :aria-busy="creating">
              <LoaderCircle v-if="creating" :size="16" class="spin" aria-hidden="true" />
              <CirclePlus v-else :size="16" aria-hidden="true" />
              创建目标与 V1
            </button>
          </footer>
        </section>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.drawer-overlay {
  position: fixed;
  inset: 0;
  z-index: 300;
  display: flex;
  justify-content: flex-end;
  background: rgba(5, 31, 28, 0.42);
  backdrop-filter: blur(2px);
}

.goal-drawer-panel {
  display: flex;
  flex-direction: column;
  width: min(100%, 540px);
  height: 100%;
  max-height: 100dvh;
  background: var(--color-surface);
  border-left: 1px solid var(--color-border);
  box-shadow: -16px 0 48px rgba(9, 47, 45, 0.16);
  outline: none;
}

.drawer-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 1rem;
  padding: 1.35rem 1.4rem 1.1rem;
  border-bottom: 1px solid var(--color-border);
}

.drawer-heading {
  display: flex;
  align-items: flex-start;
  gap: 0.7rem;
  min-width: 0;
}

.drawer-heading-icon {
  display: grid;
  place-items: center;
  width: 35px;
  height: 35px;
  flex: 0 0 auto;
  border-radius: 11px;
  background: var(--color-primary-soft);
  color: var(--color-primary-strong);
}

.drawer-heading h2 {
  margin: 0;
  color: var(--color-primary-dark);
  font-size: 1.15rem;
}

.drawer-heading p {
  margin: 0.3rem 0 0;
  color: var(--color-muted-foreground);
  font-size: 0.8rem;
  line-height: 1.5;
}

.drawer-close {
  width: 36px;
  height: 36px;
}

.drawer-form {
  display: flex;
  flex-direction: column;
  gap: 1.15rem;
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  padding: 1.1rem 1.4rem 1.3rem;
}

.form-section {
  display: flex;
  flex-direction: column;
  gap: 0.9rem;
}

.form-section + .form-section {
  padding-top: 1.1rem;
  border-top: 1px solid var(--color-border);
}

.form-section-heading {
  display: flex;
  align-items: flex-start;
  gap: 0.65rem;
  margin-bottom: 0.1rem;
}

.section-index {
  display: grid;
  place-items: center;
  width: 27px;
  height: 27px;
  flex: 0 0 auto;
  border-radius: 8px;
  background: var(--color-primary-soft);
  color: var(--color-primary-strong);
  font-size: 0.72rem;
  font-weight: 800;
}

.form-section-heading h3 {
  margin: 0;
  color: var(--color-primary-dark);
  font-size: 0.96rem;
}

.form-section-heading p {
  margin: 0.18rem 0 0;
  color: var(--color-muted-foreground);
  font-size: 0.76rem;
}

.date-fields {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 0.8rem;
}

.date-input-wrap {
  position: relative;
}

.date-input-wrap > svg {
  position: absolute;
  top: 50%;
  left: 0.65rem;
  z-index: 1;
  transform: translateY(-50%);
  color: var(--color-muted-foreground);
  pointer-events: none;
}

.date-input-wrap .input {
  padding-left: 2rem;
  min-width: 0;
}

.drawer-info-note {
  display: flex;
  align-items: flex-start;
  gap: 0.55rem;
  padding: 0.75rem 0.85rem;
  border: 1px solid #b8deeb;
  border-radius: var(--radius-md);
  background: var(--color-info-soft);
  color: #164e63;
  font-size: 0.78rem;
  line-height: 1.55;
}

.drawer-info-note svg {
  flex: 0 0 auto;
  margin-top: 1px;
}

.drawer-footer {
  display: flex;
  justify-content: flex-end;
  flex-wrap: wrap;
  gap: 0.65rem;
  padding: 0.9rem 1.4rem;
  border-top: 1px solid var(--color-border);
  background: var(--color-surface-soft);
}

.spin {
  animation: spin 0.8s linear infinite;
}

@keyframes spin {
  to { transform: rotate(360deg); }
}

.goal-drawer-enter-active,
.goal-drawer-leave-active {
  transition: background 180ms ease;
}

.goal-drawer-enter-active .goal-drawer-panel,
.goal-drawer-leave-active .goal-drawer-panel {
  transition: transform 220ms ease;
}

.goal-drawer-enter-from,
.goal-drawer-leave-to {
  background: rgba(5, 31, 28, 0);
}

.goal-drawer-enter-from .goal-drawer-panel,
.goal-drawer-leave-to .goal-drawer-panel {
  transform: translateX(100%);
}

@media (max-width: 600px) {
  .goal-drawer-panel {
    width: 100%;
    border-left: 0;
  }

  .drawer-header {
    padding: 1rem 1rem 0.85rem;
  }

  .drawer-form {
    padding: 1rem;
  }

  .drawer-footer {
    padding: 0.8rem 1rem max(0.8rem, env(safe-area-inset-bottom));
  }
}

@media (max-width: 380px) {
  .date-fields {
    grid-template-columns: minmax(0, 1fr);
  }

  .drawer-footer > .btn {
    flex: 1 1 auto;
  }
}

@media (prefers-reduced-motion: reduce) {
  .goal-drawer-enter-active,
  .goal-drawer-leave-active,
  .goal-drawer-enter-active .goal-drawer-panel,
  .goal-drawer-leave-active .goal-drawer-panel {
    transition-duration: 0.01ms;
  }
}
</style>
