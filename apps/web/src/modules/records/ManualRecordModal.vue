<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import { Info, LoaderCircle } from 'lucide-vue-next'
import { api, errorMessage } from '../../shared/api/client'
import type { TaskListItem } from '../../shared/api/types'
import BaseModal from '../../shared/components/BaseModal.vue'
import { useAppStore } from '../../stores/app'
import { taskStatusLabel } from '../../shared/utils/format'

const props = defineProps<{ open: boolean; taskId?: string; taskTitle?: string }>()
const emit = defineEmits<{ close: []; created: [record: any] }>()
const app = useAppStore()
const tasks = ref<TaskListItem[]>([])
const loadingTasks = ref(false)
const saving = ref(false)
const formError = ref('')
const fieldErrors = reactive<Record<string, string>>({})
const form = reactive({
  taskId: '',
  actualDate: '',
  result: '' as '' | '30' | '60' | '100' | '0',
  actualContent: '',
  blocker: '',
  note: '',
})
const options = [
  { value: '30', label: '30% · 最小有效执行' },
  { value: '60', label: '60% · 正常执行' },
  { value: '100', label: '100% · 达到执行标准' },
  { value: '0', label: '0% · 尝试了但没有有效成果（必须填写 blocker）' },
]
const isZero = computed(() => form.result === '0')
const canChooseTask = computed(() => !props.taskId)

async function loadTasks() {
  if (!canChooseTask.value) return
  loadingTasks.value = true
  try {
    const result = await api.get<TaskListItem[]>('/tasks?pageSize=200&includeRemoved=true')
    tasks.value = result.data
  } catch (e) {
    formError.value = errorMessage(e)
  } finally {
    loadingTasks.value = false
  }
}

function reset() {
  form.taskId = props.taskId ?? ''
  form.actualDate = app.today
  form.result = ''
  form.actualContent = ''
  form.blocker = ''
  form.note = ''
  formError.value = ''
  for (const key of Object.keys(fieldErrors)) delete fieldErrors[key]
}

watch(
  () => [props.open, props.taskId],
  ([open]) => {
    if (open) {
      reset()
      void loadTasks()
    }
  },
)

watch(
  () => form.result,
  (value) => {
    delete fieldErrors.result
    if (value !== '0') {
      form.blocker = ''
      delete fieldErrors.blocker
    }
  },
)

function validate(): boolean {
  formError.value = ''
  for (const key of Object.keys(fieldErrors)) delete fieldErrors[key]
  if (!form.taskId) fieldErrors.taskId = '请选择要补录执行事实的任务。'
  if (!form.actualDate) fieldErrors.actualDate = '请选择实际执行日期。'
  else if (form.actualDate > app.today) fieldErrors.actualDate = `实际日期不能晚于当前业务日期 ${app.today}。`
  if (!form.result) fieldErrors.result = '请选择执行结果；手动补录不能选择「未执行」。'
  if (isZero.value && !form.blocker.trim()) fieldErrors.blocker = '0% 必须填写 blocker。'
  return Object.keys(fieldErrors).length === 0
}

async function submit() {
  if (saving.value || !validate()) return
  saving.value = true
  try {
    const response = await api.post<any>(`/tasks/${form.taskId}/execution-records/manual`, {
      actualDate: form.actualDate,
      result: Number(form.result),
      actualContent: form.actualContent.trim() || null,
      blocker: isZero.value ? form.blocker.trim() : null,
      note: form.note.trim() || null,
    })
    app.notify('历史执行已补录为 CONFIRMED 记录；不会改变 Task 的生命周期状态。', 'success')
    emit('created', response.data)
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
    title="手动补录历史执行"
    :subtitle="taskTitle ? `任务：${taskTitle}` : '记录过去真实发生、但当时没有被系统安排的行动。'"
    size="lg"
    @close="emit('close')"
  >
    <form class="manual-form" novalidate @submit.prevent="submit">
      <div v-if="formError" class="alert alert-danger" role="alert">{{ formError }}</div>

      <div v-if="canChooseTask" class="field">
        <label class="label" for="manual-task">关联任务<span class="required-mark">必填</span></label>
        <select id="manual-task" v-model="form.taskId" class="select" :disabled="loadingTasks" :aria-invalid="Boolean(fieldErrors.taskId)">
          <option value="">{{ loadingTasks ? '正在读取任务…' : '请选择任务' }}</option>
          <option v-for="task in tasks" :key="task.id" :value="task.id">
            {{ task.title }} · {{ taskStatusLabel(task.status) }}{{ task.removedFromPlanAt ? ' · 已移出当前计划' : '' }}
          </option>
        </select>
        <p class="help">允许选择当前、已完成、已取消或已从当前计划移出的任务；补录不会重新激活 Task。</p>
        <p v-if="fieldErrors.taskId" class="error-text" role="alert">{{ fieldErrors.taskId }}</p>
      </div>

      <div class="form-grid">
        <div class="field">
          <label class="label" for="manual-date">实际执行日期<span class="required-mark">必填</span></label>
          <input id="manual-date" v-model="form.actualDate" class="input" type="date" :max="app.today" :aria-invalid="Boolean(fieldErrors.actualDate)" />
          <p class="help">补录没有原计划日期，按实际执行日期归档。</p>
          <p v-if="fieldErrors.actualDate" class="error-text" role="alert">{{ fieldErrors.actualDate }}</p>
        </div>
        <div class="field">
          <label class="label" for="manual-result">执行结果<span class="required-mark">必填</span></label>
          <select id="manual-result" v-model="form.result" class="select" :aria-invalid="Boolean(fieldErrors.result)">
            <option value="">请选择执行结果</option>
            <option v-for="option in options" :key="option.value" :value="option.value">{{ option.label }}</option>
          </select>
          <p class="help">手动补录不能使用 NOT_EXECUTED（未执行）。</p>
          <p v-if="fieldErrors.result" class="error-text" role="alert">{{ fieldErrors.result }}</p>
        </div>
        <div class="field span-2">
          <label class="label" for="manual-content">实际成果描述<span class="required-mark">选填</span></label>
          <textarea id="manual-content" v-model="form.actualContent" class="textarea textarea-sm" maxlength="10000" placeholder="实际完成了什么、取得了什么成果。" />
        </div>
        <div v-if="isZero" class="field span-2">
          <label class="label" for="manual-blocker">Blocker · 受阻原因<span class="required-mark">必填</span></label>
          <textarea id="manual-blocker" v-model="form.blocker" class="textarea textarea-sm" maxlength="2000" :aria-invalid="Boolean(fieldErrors.blocker)" />
          <p v-if="fieldErrors.blocker" class="error-text" role="alert">{{ fieldErrors.blocker }}</p>
        </div>
        <div class="field span-2">
          <label class="label" for="manual-note">备注<span class="required-mark">选填</span></label>
          <textarea id="manual-note" v-model="form.note" class="textarea textarea-sm" maxlength="2000" />
        </div>
      </div>

      <div class="alert alert-info">
        <Info :size="17" aria-hidden="true" style="vertical-align: -3px; margin-right: 4px" />
        本记录保存的是补录创建时读取到的任务定义，不代表该任务在实际执行日期时的历史定义。它没有 plannedDate 与 planVersionId，也不会重新激活任务。
      </div>
    </form>
    <template #footer>
      <button type="button" class="btn btn-secondary" :disabled="saving" @click="emit('close')">取消</button>
      <button type="button" class="btn btn-primary" :disabled="saving" :aria-busy="saving" @click="submit">
        <LoaderCircle v-if="saving" :size="17" class="spin" aria-hidden="true" />
        保存补录记录
      </button>
    </template>
  </BaseModal>
</template>

<style scoped>
.manual-form {
  display: flex;
  flex-direction: column;
  gap: 1rem;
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
