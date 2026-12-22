<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import { CheckCircle2, Info, LoaderCircle } from 'lucide-vue-next'
import { api, ApiError, errorMessage } from '../../shared/api/client'
import type { ExecutionRecordItem } from '../../shared/api/types'
import BaseModal from '../../shared/components/BaseModal.vue'
import { useAppStore } from '../../stores/app'
import { formatDate, resultLabel } from '../../shared/utils/format'

// 执行确认弹窗只接收执行记录分页/详情接口返回的联表 DTO（ExecutionRecordItem）。
// 任务标题和执行标准优先取当前任务字段，任务信息缺失时回退到记录内保存的 taskSnapshot。
const props = defineProps<{ open: boolean; record: ExecutionRecordItem | null }>()
const emit = defineEmits<{ close: []; confirmed: [record: ExecutionRecordItem]; conflict: [] }>()
const app = useAppStore()
const saving = ref(false)
const formError = ref('')
const fieldErrors = reactive<Record<string, string>>({})
const form = reactive({
  result: '' as '' | '30' | '60' | '100' | '0' | 'NOT_EXECUTED',
  actualDate: '',
  actualContent: '',
  blocker: '',
  note: '',
})
const feedbackForm = reactive({
  originalPlan: '',
  actualResult: '',
  deviation: '',
  problem: '',
  causeAnalysis: '',
  nextAction: '',
})
const hasFeedbackContent = computed(() =>
  Object.values(feedbackForm).some((value) => value.trim().length > 0),
)

const taskTitle = computed(() => {
  const record = props.record
  if (!record) return ''
  return record.taskTitle || record.taskSnapshot?.title || ''
})
const standard = (tier: '30' | '60' | '100'): string => {
  const record = props.record
  if (!record) return ''
  const taskStandard =
    tier === '30'
      ? record.taskExecution30
      : tier === '60'
        ? record.taskExecution60
        : record.taskExecution100
  const snapshotStandard =
    tier === '30'
      ? record.taskSnapshot?.execution30
      : tier === '60'
        ? record.taskSnapshot?.execution60
        : record.taskSnapshot?.execution100
  return taskStandard || snapshotStandard || ''
}
const isActual = computed(() => ['30', '60', '100', '0'].includes(form.result))
const isZero = computed(() => form.result === '0')
const selectedResult = computed(() => {
  if (!form.result) return null
  if (form.result === 'NOT_EXECUTED') return 'NOT_EXECUTED' as const
  return Number(form.result) as 0 | 30 | 60 | 100
})

const options = computed(() => [
  { value: '30', title: '30% · 最小有效执行', hint: standard('30') },
  { value: '60', title: '60% · 正常执行', hint: standard('60') },
  { value: '100', title: '100% · 达到本次执行标准', hint: standard('100') },
  { value: '0', title: '0% · 尝试了，但没有有效成果', hint: '选择此项必须记录 blocker（受阻原因）。' },
  { value: 'NOT_EXECUTED', title: '未执行 · 当天没有采取行动', hint: '不需要填写实际执行日期，也不会算作一次执行成果。' },
])

function resetForm() {
  form.result = ''
  form.actualDate = props.record?.plannedDate ?? app.today
  form.actualContent = ''
  form.blocker = ''
  form.note = ''
  feedbackForm.originalPlan = ''
  feedbackForm.actualResult = ''
  feedbackForm.deviation = ''
  feedbackForm.problem = ''
  feedbackForm.causeAnalysis = ''
  feedbackForm.nextAction = ''
  formError.value = ''
  for (const key of Object.keys(fieldErrors)) delete fieldErrors[key]
}

watch(
  () => [props.open, props.record?.id],
  ([open]) => {
    if (open) resetForm()
  },
)

watch(
  () => form.result,
  (value) => {
    delete fieldErrors.result
    if (value === 'NOT_EXECUTED') {
      form.actualDate = ''
      form.actualContent = ''
      form.blocker = ''
    } else if (value) {
      if (!form.actualDate) form.actualDate = app.today
      delete fieldErrors.actualDate
    }
    if (value !== '0') {
      form.blocker = ''
      delete fieldErrors.blocker
    }
  },
)

function validate(): boolean {
  formError.value = ''
  for (const key of Object.keys(fieldErrors)) delete fieldErrors[key]
  if (!form.result) fieldErrors.result = '请选择一个执行结果。'
  if (isActual.value && !form.actualDate) fieldErrors.actualDate = '实际执行记录必须填写实际执行日期。'
  if (isZero.value && !form.blocker.trim()) fieldErrors.blocker = '0% 必须填写 blocker，记录受阻情况。'
  return Object.keys(fieldErrors).length === 0
}

async function submit() {
  if (!props.record || saving.value || !validate()) return
  saving.value = true
  formError.value = ''
  try {
    const payload = {
      result: form.result === 'NOT_EXECUTED' ? 'NOT_EXECUTED' : Number(form.result),
      actualDate: isActual.value ? form.actualDate : null,
      actualContent: isActual.value && form.actualContent.trim() ? form.actualContent.trim() : null,
      blocker: isZero.value ? form.blocker.trim() : null,
      note: form.note.trim() || null,
    }
    const result = await api.post<ExecutionRecordItem>(`/execution-records/${props.record.id}/confirm`, payload)
    let feedbackError = ''
    if (hasFeedbackContent.value) {
      try {
        await api.post('/feedback', {
          executionRecordId: props.record.id,
          originalPlan: feedbackForm.originalPlan.trim(),
          actualResult: feedbackForm.actualResult.trim(),
          deviation: feedbackForm.deviation.trim(),
          problem: feedbackForm.problem.trim(),
          causeAnalysis: feedbackForm.causeAnalysis.trim(),
          nextAction: feedbackForm.nextAction.trim(),
        })
      } catch (error) {
        feedbackError = errorMessage(error)
      }
    }
    if (feedbackError) {
      app.notify(`执行结果已确认并保存为事实，但关联反馈保存失败：${feedbackError}`, 'error', true)
    } else if (hasFeedbackContent.value) {
      app.notify('执行结果已确认并作为事实保存；关联反馈已独立保存。', 'success')
    } else {
      app.notify('执行结果已确认并作为事实保存。', 'success')
    }
    emit('confirmed', result.data)
    emit('close')
  } catch (error) {
    formError.value = errorMessage(error)
    app.notify(formError.value, 'error')
    if (error instanceof ApiError && (error.status === 409 || error.code === 'RECORD_ALREADY_CONFIRMED')) {
      emit('conflict')
    }
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <BaseModal
    :open="open"
    :title="`确认「${taskTitle}」的执行结果`"
    :subtitle="record ? `原计划 ${formatDate(record.plannedDate)} · 这一步会保存为不能通过普通编辑覆盖的执行事实` : ''"
    size="lg"
    @close="emit('close')"
  >
    <form class="confirm-form" novalidate @submit.prevent="submit">
      <div v-if="formError" class="alert alert-danger" role="alert">{{ formError }}</div>

      <fieldset class="result-fieldset">
        <legend class="label">这次执行的结果<span class="required-mark">必填</span></legend>
        <p class="help">30%、60%、100% 的判断标准来自这个任务自己的正式定义。</p>
        <div class="result-options">
          <label
            v-for="option in options"
            :key="option.value"
            class="result-option"
            :class="{ selected: form.result === option.value }"
          >
            <input v-model="form.result" type="radio" name="execution-result" :value="option.value" />
            <span class="result-mark" aria-hidden="true" />
            <span class="grow">
              <span class="result-title">{{ option.title }}</span>
              <span class="result-hint">{{ option.hint }}</span>
            </span>
          </label>
        </div>
        <p v-if="fieldErrors.result" class="error-text" role="alert">{{ fieldErrors.result }}</p>
      </fieldset>

      <div v-if="form.result === '100'" class="alert alert-info result-note">
        <Info :size="17" aria-hidden="true" />
        <span>本次达到 100% 只表示达到这次执行标准，不会自动把任务生命周期状态改为「已完成」。</span>
      </div>

      <div class="form-grid">
        <div v-if="isActual" class="field">
          <label class="label" for="confirm-actual-date">实际执行日期<span class="required-mark">必填</span></label>
          <input
            id="confirm-actual-date"
            v-model="form.actualDate"
            class="input"
            type="date"
            :aria-invalid="Boolean(fieldErrors.actualDate)"
            aria-describedby="confirm-actual-date-help"
          />
          <p id="confirm-actual-date-help" class="help">可以和原计划日期不同；原计划日期仍会保留。</p>
          <p v-if="fieldErrors.actualDate" class="error-text" role="alert">{{ fieldErrors.actualDate }}</p>
        </div>
        <div v-else-if="form.result === 'NOT_EXECUTED'" class="card-soft small muted">
          <CheckCircle2 :size="17" aria-hidden="true" style="vertical-align: -3px; margin-right: 4px" />
          未执行按原计划日期归档，不需要实际执行日期。
        </div>

        <div v-if="isActual" class="field span-2">
          <label class="label" for="confirm-content">实际成果描述<span class="required-mark">选填</span></label>
          <textarea
            id="confirm-content"
            v-model="form.actualContent"
            class="textarea textarea-sm"
            maxlength="10000"
            placeholder="记录实际发生了什么、完成了哪些成果。"
          />
        </div>

        <div v-if="isZero" class="field span-2">
          <label class="label" for="confirm-blocker">Blocker · 受阻原因<span class="required-mark">必填</span></label>
          <textarea
            id="confirm-blocker"
            v-model="form.blocker"
            class="textarea textarea-sm"
            maxlength="2000"
            :aria-invalid="Boolean(fieldErrors.blocker)"
            placeholder="是什么让你尝试了却没有取得有效成果？"
            aria-describedby="confirm-blocker-help"
          />
          <p id="confirm-blocker-help" class="help">0% 表示已经尝试但没有有效成果，不是「未执行」。</p>
          <p v-if="fieldErrors.blocker" class="error-text" role="alert">{{ fieldErrors.blocker }}</p>
        </div>

        <div class="field span-2">
          <label class="label" for="confirm-note">备注<span class="required-mark">选填</span></label>
          <textarea
            id="confirm-note"
            v-model="form.note"
            class="textarea textarea-sm"
            maxlength="2000"
            placeholder="其他需要随这条执行记录说明的情况。"
          />
        </div>
      </div>

      <section class="feedback-section card-soft" aria-labelledby="confirm-feedback-title">
        <div>
          <h3 id="confirm-feedback-title" class="feedback-title">关联反馈内容<span class="required-mark">选填</span></h3>
          <p class="help">
            Feedback 是独立业务对象：确认成功后它会以 executionRecordId 关联保存，不会改写执行记录事实，也不会自动修改正式计划。
          </p>
        </div>
        <div class="form-grid">
          <div class="field span-2">
            <label class="label" for="confirm-feedback-original">原计划</label>
            <textarea
              id="confirm-feedback-original"
              v-model="feedbackForm.originalPlan"
              class="textarea textarea-sm"
              maxlength="8000"
              placeholder="当时原本打算做什么？"
            />
          </div>
          <div class="field span-2">
            <label class="label" for="confirm-feedback-actual">实际结果 · 事实</label>
            <textarea
              id="confirm-feedback-actual"
              v-model="feedbackForm.actualResult"
              class="textarea textarea-sm"
              maxlength="8000"
              placeholder="实际观察到了什么？只写已经发生的事实。"
            />
          </div>
          <div class="field">
            <label class="label" for="confirm-feedback-deviation">偏差</label>
            <textarea
              id="confirm-feedback-deviation"
              v-model="feedbackForm.deviation"
              class="textarea textarea-sm"
              maxlength="8000"
              placeholder="实际结果与计划有哪些差异？"
            />
          </div>
          <div class="field">
            <label class="label" for="confirm-feedback-problem">问题</label>
            <textarea
              id="confirm-feedback-problem"
              v-model="feedbackForm.problem"
              class="textarea textarea-sm"
              maxlength="8000"
              placeholder="遇到了什么问题？"
            />
          </div>
          <div class="field span-2">
            <label class="label" for="confirm-feedback-cause">原因分析 · 解释与假设</label>
            <textarea
              id="confirm-feedback-cause"
              v-model="feedbackForm.causeAnalysis"
              class="textarea textarea-sm"
              maxlength="8000"
              placeholder="哪些是已确认的解释，哪些只是尚未验证的假设？"
            />
          </div>
          <div class="field span-2">
            <label class="label" for="confirm-feedback-next">下一步建议</label>
            <textarea
              id="confirm-feedback-next"
              v-model="feedbackForm.nextAction"
              class="textarea textarea-sm"
              maxlength="8000"
              placeholder="接下来可以采取什么行动？如要修改正式计划，请另经 Working Plan 提交。"
            />
          </div>
        </div>
      </section>

      <div v-if="form.result" class="confirm-summary card-soft small">
        <strong>即将确认：</strong>{{ form.result === 'NOT_EXECUTED' ? '未执行' : resultLabel(selectedResult) }}
        <span v-if="isActual"> · 实际日期 {{ formatDate(form.actualDate) }}</span>
        <span v-if="hasFeedbackContent"> · 同时保存关联反馈</span>
        <span class="muted"> · 确认后不能通过普通编辑修改执行事实。</span>
      </div>
    </form>

    <template #footer>
      <button type="button" class="btn btn-secondary" :disabled="saving" @click="emit('close')">返回</button>
      <button type="button" class="btn btn-primary" :disabled="saving" :aria-busy="saving" @click="submit">
        <LoaderCircle v-if="saving" :size="17" class="spin" aria-hidden="true" />
        确认执行结果
      </button>
    </template>
  </BaseModal>
</template>

<style scoped>
.confirm-form {
  display: flex;
  flex-direction: column;
  gap: 1rem;
}

.result-fieldset {
  border: 0;
  padding: 0;
  margin: 0;
  min-width: 0;
}

.result-options {
  display: grid;
  gap: 0.5rem;
  margin-top: 0.6rem;
}

.result-option {
  display: flex;
  align-items: flex-start;
  gap: 0.65rem;
  padding: 0.7rem 0.75rem;
  border: 1px solid var(--color-border);
  border-radius: 11px;
  cursor: pointer;
  transition: border-color var(--transition), background var(--transition);
}

.result-option:hover {
  border-color: var(--color-primary);
  background: var(--color-surface-soft);
}

.result-option.selected {
  border-color: var(--color-primary);
  background: var(--color-primary-soft);
}

.result-option input {
  position: absolute;
  opacity: 0;
  pointer-events: none;
}

.result-option:has(input:focus-visible) {
  outline: 3px solid var(--color-ring);
  outline-offset: 2px;
}

.result-mark {
  width: 18px;
  height: 18px;
  margin-top: 2px;
  flex: 0 0 auto;
  border-radius: 50%;
  border: 2px solid var(--color-border-strong);
  background: var(--color-surface);
}

.result-option.selected .result-mark {
  border-color: var(--color-primary-strong);
  box-shadow: inset 0 0 0 4px var(--color-surface), inset 0 0 0 9px var(--color-primary-strong);
}

.result-title {
  display: block;
  font-size: 0.9rem;
  font-weight: 700;
  color: var(--color-primary-dark);
}

.result-hint {
  display: block;
  margin-top: 0.15rem;
  font-size: 0.79rem;
  color: var(--color-muted-foreground);
}

.result-note {
  display: flex;
  align-items: flex-start;
  gap: 0.5rem;
}

.confirm-summary {
  line-height: 1.6;
}

.feedback-section {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
}

.feedback-title {
  margin: 0;
  font-size: 0.92rem;
  color: var(--color-primary-dark);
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
