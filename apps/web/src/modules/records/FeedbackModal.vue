<script setup lang="ts">
import { reactive, ref, watch } from 'vue'
import { LoaderCircle } from 'lucide-vue-next'
import { api, errorMessage } from '../../shared/api/client'
import type { Feedback } from '../../shared/api/types'
import BaseModal from '../../shared/components/BaseModal.vue'
import { useAppStore } from '../../stores/app'

const props = defineProps<{
  open: boolean
  goalId?: string | null
  taskId?: string | null
  executionRecordId?: string | null
  feedback?: Feedback | null
}>()
const emit = defineEmits<{ close: []; saved: [feedback: Feedback] }>()
const app = useAppStore()
const saving = ref(false)
const formError = ref('')
const form = reactive({
  originalPlan: '',
  actualResult: '',
  deviation: '',
  problem: '',
  causeAnalysis: '',
  nextAction: '',
})

function reset() {
  const source = props.feedback
  form.originalPlan = source?.originalPlan ?? ''
  form.actualResult = source?.actualResult ?? ''
  form.deviation = source?.deviation ?? ''
  form.problem = source?.problem ?? ''
  form.causeAnalysis = source?.causeAnalysis ?? ''
  form.nextAction = source?.nextAction ?? ''
  formError.value = ''
}

watch(
  () => [props.open, props.feedback?.id],
  ([open]) => {
    if (open) reset()
  },
)

async function submit() {
  if (saving.value) return
  formError.value = ''
  saving.value = true
  try {
    let response
    if (props.feedback) {
      response = await api.patch<Feedback>(`/feedback/${props.feedback.id}`, { ...form })
      app.notify('反馈已更新。它不会修改关联执行记录中的执行事实。', 'success')
    } else {
      response = await api.post<Feedback>('/feedback', {
        ...form,
        goalId: props.goalId ?? null,
        taskId: props.taskId ?? null,
        executionRecordId: props.executionRecordId ?? null,
      })
      app.notify('反馈已独立保存。反馈不是执行记录的普通字段。', 'success')
    }
    emit('saved', response.data)
    emit('close')
  } catch (e) {
    formError.value = errorMessage(e)
    app.notify(formError.value, 'error')
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <BaseModal
    :open="open"
    :title="feedback ? '编辑反馈' : '添加执行反馈'"
    subtitle="反馈是独立业务对象，记录事实、解释与下一步建议；不会改写执行记录，也不会自动修改正式计划。"
    size="lg"
    @close="emit('close')"
  >
    <form class="feedback-form" novalidate @submit.prevent="submit">
      <div v-if="formError" class="alert alert-danger" role="alert">{{ formError }}</div>
      <div class="form-grid">
        <div class="field span-2">
          <label class="label" for="feedback-original">原计划</label>
          <textarea id="feedback-original" v-model="form.originalPlan" class="textarea textarea-sm" maxlength="8000" placeholder="当时原本打算做什么？" />
        </div>
        <div class="field span-2">
          <label class="label" for="feedback-actual">实际结果 · 事实</label>
          <textarea id="feedback-actual" v-model="form.actualResult" class="textarea textarea-sm" maxlength="8000" placeholder="实际观察到了什么？只写已经发生的事实。" />
        </div>
        <div class="field">
          <label class="label" for="feedback-deviation">偏差</label>
          <textarea id="feedback-deviation" v-model="form.deviation" class="textarea textarea-sm" maxlength="8000" placeholder="实际结果与计划有哪些差异？" />
        </div>
        <div class="field">
          <label class="label" for="feedback-problem">问题</label>
          <textarea id="feedback-problem" v-model="form.problem" class="textarea textarea-sm" maxlength="8000" placeholder="遇到了什么问题？" />
        </div>
        <div class="field span-2">
          <label class="label" for="feedback-cause">原因分析 · 解释与假设</label>
          <textarea id="feedback-cause" v-model="form.causeAnalysis" class="textarea textarea-sm" maxlength="8000" placeholder="哪些是已确认的解释，哪些只是尚未验证的假设？" />
        </div>
        <div class="field span-2">
          <label class="label" for="feedback-next">下一步建议</label>
          <textarea id="feedback-next" v-model="form.nextAction" class="textarea textarea-sm" maxlength="8000" placeholder="接下来可以采取什么行动？如要修改正式计划，请另经 Working Plan 提交。" />
        </div>
      </div>
      <p class="help">至少需要关联一个 Goal、Task 或 ExecutionRecord；当前关联由所在页面自动带入，不能在表单中改成无关对象。</p>
    </form>
    <template #footer>
      <button type="button" class="btn btn-secondary" :disabled="saving" @click="emit('close')">取消</button>
      <button type="button" class="btn btn-primary" :disabled="saving" :aria-busy="saving" @click="submit">
        <LoaderCircle v-if="saving" :size="17" class="spin" aria-hidden="true" />
        {{ feedback ? '保存反馈修改' : '保存反馈' }}
      </button>
    </template>
  </BaseModal>
</template>

<style scoped>
.feedback-form {
  display: flex;
  flex-direction: column;
  gap: 0.85rem;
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
