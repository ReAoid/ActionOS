<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import { CheckCircle2, LoaderCircle, ShieldCheck, XCircle } from 'lucide-vue-next'
import { api, ApiError, errorMessage } from '../../shared/api/client'
import BaseModal from '../../shared/components/BaseModal.vue'
import { useAppStore } from '../../stores/app'

const props = defineProps<{
  open: boolean
  targetType: 'phase' | 'goal'
  targetId: string
  targetName: string
  criteria: string[]
  requiredEvidence?: string[]
}>()
const emit = defineEmits<{ close: []; accepted: [result: any] }>()
const app = useAppStore()
const saving = ref(false)
const formError = ref('')
const fieldErrors = reactive<Record<string, string>>({})
const form = reactive({
  result: '' as '' | 'PASS' | 'FAIL',
  reason: '',
  evidenceText: '',
})

const label = computed(() => (props.targetType === 'phase' ? '阶段验收' : '目标验收'))
const evidenceItems = computed(() =>
  form.evidenceText
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean),
)
const requiredEvidenceCount = computed(() => props.requiredEvidence?.length ?? 0)

function reset() {
  form.result = ''
  form.reason = ''
  form.evidenceText = ''
  formError.value = ''
  for (const key of Object.keys(fieldErrors)) delete fieldErrors[key]
}

watch(
  () => [props.open, props.targetId],
  ([open]) => {
    if (open) reset()
  },
)

function validate(): boolean {
  for (const key of Object.keys(fieldErrors)) delete fieldErrors[key]
  formError.value = ''
  if (!form.result) fieldErrors.result = '请选择验收结论。'
  if (form.result === 'FAIL' && !form.reason.trim()) fieldErrors.reason = '未通过时必须说明原因或后续调整方向。'
  if (form.result === 'PASS') {
    if (props.targetType === 'phase' && requiredEvidenceCount.value > 0 && evidenceItems.value.length < requiredEvidenceCount.value) {
      fieldErrors.evidence = `通过阶段验收前需要提供至少 ${requiredEvidenceCount.value} 条必需证据。`
    }
    if (props.targetType === 'goal' && props.criteria.length > 0 && evidenceItems.value.length === 0) {
      fieldErrors.evidence = '目标验收通过前需要提供与完成标准对应的可检查证据。'
    }
  }
  return Object.keys(fieldErrors).length === 0
}

async function submit() {
  if (saving.value || !validate()) return
  saving.value = true
  formError.value = ''
  try {
    const path = props.targetType === 'phase' ? `/phases/${props.targetId}/acceptance` : `/goals/${props.targetId}/acceptance`
    const response = await api.post<any>(path, {
      result: form.result,
      reason: form.reason.trim(),
      evidence: evidenceItems.value,
    })
    app.notify(`${label.value}已记录：${form.result === 'PASS' ? '通过' : '未通过'}。历史验收记录会完整保留。`, 'success')
    emit('accepted', response.data)
    emit('close')
  } catch (error) {
    formError.value = errorMessage(error)
    app.notify(formError.value, 'error')
    if (error instanceof ApiError) {
      for (const detail of error.details) {
        const key = detail.path?.split('.').pop()
        if (key) fieldErrors[key] = detail.message
      }
    }
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <BaseModal
    :open="open"
    :title="`${label} · ${targetName}`"
    :subtitle="targetType === 'phase' ? '阶段验收独立于任务完成状态；每次验收都会新增一条不可覆盖的事实。' : '目标验收独立于阶段验收和任务完成；通过后目标才会进入 COMPLETED。'"
    size="lg"
    @close="emit('close')"
  >
    <form class="acceptance-form" novalidate @submit.prevent="submit">
      <div v-if="formError" class="alert alert-danger" role="alert">{{ formError }}</div>

      <div class="card-soft">
        <h3 class="review-title">{{ targetType === 'phase' ? '验收标准' : '目标整体完成标准' }}</h3>
        <ul class="criteria-list">
          <li v-for="(item, index) in criteria" :key="index">{{ item }}</li>
        </ul>
        <template v-if="requiredEvidence && requiredEvidence.length">
          <h3 class="review-title" style="margin-top: 0.8rem">必需证据</h3>
          <ul class="criteria-list evidence-required">
            <li v-for="(item, index) in requiredEvidence" :key="index">{{ item }}</li>
          </ul>
        </template>
      </div>

      <fieldset class="result-fieldset">
        <legend class="label">验收结论<span class="required-mark">必填</span></legend>
        <div class="acceptance-options">
          <label class="acceptance-option pass" :class="{ selected: form.result === 'PASS' }">
            <input v-model="form.result" type="radio" name="acceptance-result" value="PASS" />
            <CheckCircle2 :size="20" aria-hidden="true" />
            <span><strong>PASS · 通过</strong><small>已有证据表明标准已满足。</small></span>
          </label>
          <label class="acceptance-option fail" :class="{ selected: form.result === 'FAIL' }">
            <input v-model="form.result" type="radio" name="acceptance-result" value="FAIL" />
            <XCircle :size="20" aria-hidden="true" />
            <span><strong>FAIL · 未通过</strong><small>仍需继续执行或调整计划。</small></span>
          </label>
        </div>
        <p v-if="fieldErrors.result" class="error-text" role="alert">{{ fieldErrors.result }}</p>
      </fieldset>

      <div class="field">
        <label class="label" for="acceptance-reason">验收说明<span class="required-mark">{{ form.result === 'FAIL' ? '必填' : '选填' }}</span></label>
        <textarea
          id="acceptance-reason"
          v-model="form.reason"
          class="textarea textarea-sm"
          maxlength="5000"
          :aria-invalid="Boolean(fieldErrors.reason)"
          placeholder="记录你作出验收结论的依据、保留意见或下一步方向。"
        />
        <p v-if="fieldErrors.reason" class="error-text" role="alert">{{ fieldErrors.reason }}</p>
      </div>

      <div class="field">
        <label class="label" for="acceptance-evidence">验收证据<span class="required-mark">{{ form.result === 'PASS' ? '通常必填' : '选填' }}</span></label>
        <textarea
          id="acceptance-evidence"
          v-model="form.evidenceText"
          class="textarea textarea-sm"
          maxlength="10000"
          :aria-invalid="Boolean(fieldErrors.evidence)"
          placeholder="每行一条证据，例如：完成全部模拟题并达到 85 分（截图/链接可写在这里）"
        />
        <p class="help">这是你的独立判断，不是 AI 自动验收。必需证据有 {{ requiredEvidenceCount }} 项。</p>
        <p v-if="fieldErrors.evidence" class="error-text" role="alert">{{ fieldErrors.evidence }}</p>
      </div>

      <div class="alert alert-warning">
        <ShieldCheck :size="17" aria-hidden="true" style="vertical-align: -3px; margin-right: 4px" />
        提交后将新增一条 {{ label }} 记录。{{ form.result === 'PASS' ? (targetType === 'phase' ? '阶段进入 ACCEPTED；是否推进下一阶段仍由用户明确开始。' : '目标进入 COMPLETED。') : (targetType === 'phase' ? '阶段返回 ACTIVE，不推进后续阶段。' : '目标返回 ACTIVE，需要继续执行或调整计划。') }}
      </div>
    </form>

    <template #footer>
      <button type="button" class="btn btn-secondary" :disabled="saving" @click="emit('close')">取消</button>
      <button
        type="button"
        class="btn"
        :class="form.result === 'FAIL' ? 'btn-danger-solid' : 'btn-primary'"
        :disabled="saving || !form.result"
        :aria-busy="saving"
        @click="submit"
      >
        <LoaderCircle v-if="saving" :size="17" class="spin" aria-hidden="true" />
        记录验收结论
      </button>
    </template>
  </BaseModal>
</template>

<style scoped>
.acceptance-form {
  display: flex;
  flex-direction: column;
  gap: 1rem;
}

.review-title {
  margin: 0 0 0.4rem;
  font-size: 0.88rem;
  color: var(--color-primary-dark);
}

.criteria-list {
  margin: 0;
  padding-left: 1.25rem;
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
  font-size: 0.87rem;
}

.evidence-required li::marker {
  color: var(--color-accent-strong);
}

.result-fieldset {
  border: 0;
  padding: 0;
  margin: 0;
}

.acceptance-options {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 0.65rem;
  margin-top: 0.5rem;
}

.acceptance-option {
  display: flex;
  align-items: flex-start;
  gap: 0.55rem;
  padding: 0.8rem;
  border: 1px solid var(--color-border);
  border-radius: 12px;
  cursor: pointer;
  transition: border-color var(--transition), background var(--transition);
}

.acceptance-option input {
  position: absolute;
  opacity: 0;
  pointer-events: none;
}

.acceptance-option:has(input:focus-visible) {
  outline: 3px solid var(--color-ring);
  outline-offset: 2px;
}

.acceptance-option.pass.selected {
  border-color: var(--color-primary);
  background: var(--color-primary-soft);
}

.acceptance-option.fail.selected {
  border-color: #d98282;
  background: var(--color-destructive-soft);
}

.acceptance-option svg {
  margin-top: 1px;
  flex: 0 0 auto;
  color: var(--color-muted-foreground);
}

.acceptance-option.pass.selected svg {
  color: var(--color-success);
}

.acceptance-option.fail.selected svg {
  color: var(--color-destructive);
}

.acceptance-option strong,
.acceptance-option small {
  display: block;
}

.acceptance-option strong {
  font-size: 0.86rem;
}

.acceptance-option small {
  margin-top: 0.15rem;
  font-size: 0.75rem;
  color: var(--color-muted-foreground);
}

.spin {
  animation: spin 0.8s linear infinite;
}

@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}

@media (max-width: 520px) {
  .acceptance-options {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
