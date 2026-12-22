<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import {
  ArchiveRestore,
  CheckCircle2,
  Clock3,
  Database,
  Download,
  FolderOpen,
  HardDrive,
  Info,
  LoaderCircle,
  RefreshCw,
  ShieldCheck,
  Upload,
} from 'lucide-vue-next'
import { api, errorMessage } from '../../shared/api/client'
import type { Backup, Settings } from '../../shared/api/types'
import ConfirmDialog from '../../shared/components/ConfirmDialog.vue'
import EmptyState from '../../shared/components/EmptyState.vue'
import ErrorBlock from '../../shared/components/ErrorBlock.vue'
import LoadingBlock from '../../shared/components/LoadingBlock.vue'
import PageHeader from '../../shared/components/PageHeader.vue'
import { useAppStore } from '../../stores/app'
import { formatBytes, formatDateTime } from '../../shared/utils/format'

const app = useAppStore()
const settings = ref<Settings | null>(null)
const backups = ref<Backup[]>([])
const loading = ref(true)
const error = ref('')
const timezoneDraft = ref('')
const timezoneSaving = ref(false)
const timezoneError = ref('')
const timezoneMessage = ref('')
const dataDirDraft = ref('')
const dataDirSaving = ref(false)
const dataDirError = ref('')
const dataDirMessage = ref('')
const dataDirConfirmOpen = ref(false)
const pendingDataDir = ref('')
const backupBusy = ref('')
const backupError = ref('')
const uploadedBackup = ref<Backup | null>(null)
const uploadError = ref('')
const uploadName = ref('')
const fileInput = ref<HTMLInputElement | null>(null)
const validationResult = ref<{ backup: Backup; checks: { integrityCheck: string; foreignKeyCheck: string; schemaVersion: number; hashMatches: boolean } } | null>(null)
const restoreTarget = ref<Backup | null>(null)
const restoreError = ref('')
const restoreOpen = ref(false)
const restoreConfirmed = ref(false)
const commonTimeZones = [
  'Asia/Shanghai',
  'Asia/Hong_Kong',
  'Asia/Tokyo',
  'Asia/Singapore',
  'UTC',
  'Europe/London',
  'Europe/Berlin',
  'America/New_York',
  'America/Los_Angeles',
  'Australia/Sydney',
]

const dataDirEditable = computed(() => settings.value?.dataDirectorySource !== 'env')

const backupStats = computed(() => ({
  total: backups.value.length,
  valid: backups.value.filter((backup) => backup.valid).length,
  manual: backups.value.filter((backup) => backup.source === 'manual').length,
}))

async function loadSettings() {
  try {
    const result = await api.get<Settings>('/settings')
    settings.value = result.data
    timezoneDraft.value = result.data.timeZone
    dataDirDraft.value = result.data.dataDirectory
    await app.loadSettings()
  } catch (e) {
    error.value = errorMessage(e)
  }
}

async function loadBackups() {
  try {
    const result = await api.get<Backup[]>('/backups')
    backups.value = result.data
  } catch (e) {
    backupError.value = errorMessage(e)
  }
}

async function load() {
  loading.value = true
  error.value = ''
  backupError.value = ''
  try {
    await Promise.all([loadSettings(), loadBackups()])
  } finally {
    loading.value = false
  }
}

async function saveTimeZone() {
  if (timezoneSaving.value) return
  timezoneError.value = ''
  timezoneMessage.value = ''
  if (!timezoneDraft.value.trim()) {
    timezoneError.value = '请填写有效的 IANA 时区标识，例如 Asia/Shanghai。'
    return
  }
  timezoneSaving.value = true
  try {
    await api.put('/settings/time-zone', { timeZone: timezoneDraft.value.trim() })
    timezoneMessage.value = '业务时区已保存。它只影响之后的日期解释与排程；历史业务日期、已保存的实际执行日期和历史正式版本不会被重写。'
    app.notify('业务时区已更新，不会回写历史业务日期或已确认执行事实。', 'success')
    await loadSettings()
  } catch (e) {
    timezoneError.value = errorMessage(e)
  } finally {
    timezoneSaving.value = false
  }
}

function askChangeDataDir() {
  if (!settings.value || dataDirSaving.value) return
  dataDirError.value = ''
  dataDirMessage.value = ''
  const next = dataDirDraft.value.trim()
  if (!next) {
    dataDirError.value = '请填写新的本地数据目录绝对路径。'
    return
  }
  if (next === settings.value.dataDirectory) {
    dataDirError.value = '新数据目录与当前数据目录相同，无需修改。'
    return
  }
  pendingDataDir.value = next
  dataDirConfirmOpen.value = true
}

function cancelChangeDataDir() {
  if (dataDirSaving.value) return
  dataDirConfirmOpen.value = false
  pendingDataDir.value = ''
}

async function confirmChangeDataDir() {
  if (!pendingDataDir.value || dataDirSaving.value) return
  dataDirSaving.value = true
  dataDirError.value = ''
  dataDirMessage.value = ''
  try {
    const result = await api.put<Settings>('/settings/data-directory', { dataDirectory: pendingDataDir.value })
    settings.value = result.data
    dataDirDraft.value = result.data.dataDirectory
    dataDirConfirmOpen.value = false
    pendingDataDir.value = ''
    dataDirMessage.value = `本地数据目录已迁移到 ${result.data.dataDirectory}，并已通过完整性与 Schema 校验。原目录数据已保留作为回退副本。`
    app.notify('本地数据目录已更新并立即生效。', 'success')
    await app.loadSettings()
    await loadBackups()
  } catch (e) {
    dataDirError.value = errorMessage(e)
    app.notify(dataDirError.value, 'error')
  } finally {
    dataDirSaving.value = false
  }
}

async function createBackup() {
  if (backupBusy.value) return
  backupBusy.value = 'create'
  backupError.value = ''
  try {
    const result = await api.post<Backup>('/backups', { reason: '用户手动创建备份' })
    app.notify(`备份已创建并通过完整性校验：${result.data.fileName}`, 'success')
    await loadBackups()
  } catch (e) {
    backupError.value = errorMessage(e)
    app.notify(backupError.value, 'error')
  } finally {
    backupBusy.value = ''
  }
}

async function validateBackup(backup: Backup) {
  if (backupBusy.value) return
  backupBusy.value = `validate:${backup.id}`
  backupError.value = ''
  validationResult.value = null
  try {
    const result = await api.post<any>('/backups/validate', { backupId: backup.id })
    validationResult.value = { backup: result.data.backup, checks: result.data.checks }
    app.notify('备份文件校验通过：格式、SHA-256、SQLite 完整性、外键与 Schema 版本均有效。', 'success')
    await loadBackups()
  } catch (e) {
    backupError.value = errorMessage(e)
    app.notify(backupError.value, 'error')
  } finally {
    backupBusy.value = ''
  }
}

async function onFileChange(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  uploadedBackup.value = null
  uploadError.value = ''
  uploadName.value = ''
  if (!file) return
  uploadName.value = file.name
  backupBusy.value = 'upload'
  try {
    const result = await api.uploadBackup<{ backup: Backup; valid: boolean; checks: any }>(file)
    uploadedBackup.value = result.data.backup
    validationResult.value = { backup: result.data.backup, checks: result.data.checks }
    app.notify('上传的备份文件校验通过，已作为可用备份保存。恢复前仍需要你明确确认。', 'success')
    await loadBackups()
  } catch (e) {
    uploadError.value = errorMessage(e)
    app.notify(uploadError.value, 'error')
  } finally {
    backupBusy.value = ''
    if (input) input.value = ''
  }
}

function askRestore(backup: Backup) {
  restoreError.value = ''
  restoreTarget.value = backup
  restoreConfirmed.value = false
  restoreOpen.value = true
}

async function restoreBackup() {
  if (!restoreTarget.value || backupBusy.value) return
  if (!restoreConfirmed.value) {
    restoreError.value = '请先勾选确认：你理解恢复会整体替换当前本地数据，且不是业务数据合并。'
    return
  }
  backupBusy.value = 'restore'
  restoreError.value = ''
  try {
    await api.post<any>('/backups/restore', {
      backupId: restoreTarget.value.id,
      confirm: true,
    })
    app.notify('备份已整体恢复并通过完整性检查。恢复前的数据已自动保存为安全备份。', 'success')
    restoreOpen.value = false
    uploadedBackup.value = null
    validationResult.value = null
    restoreTarget.value = null
    restoreConfirmed.value = false
    await Promise.all([loadSettings(), loadBackups()])
    await app.checkHealth()
  } catch (e) {
    restoreError.value = errorMessage(e)
    app.notify(restoreError.value, 'error')
  } finally {
    backupBusy.value = ''
  }
}

function openFilePicker() {
  fileInput.value?.click()
}

function sourceLabel(source: Backup['source']): string {
  if (source === 'safety') return '自动安全备份'
  if (source === 'uploaded') return '上传的备份'
  return '手动备份'
}

onMounted(() => void load())
</script>

<template>
  <div class="page settings-page">
    <PageHeader
      eyebrow="Settings / 本地设置"
      title="你的数据，只保存在这台设备。"
      description="Action OS 采用本地优先架构：业务数据保存在本机 SQLite 中，核心功能不依赖账号、云端同步或 AI 服务。业务时区、备份与恢复都在这里管理。"
    >
      <template #actions>
        <span class="local-pill"><ShieldCheck :size="17" aria-hidden="true" />仅本机回环访问</span>
      </template>
    </PageHeader>

    <ErrorBlock v-if="error" :message="error" @retry="load" />
    <section v-if="loading && !settings" class="card card-pad"><LoadingBlock :rows="5" label="正在读取本地设置" /></section>
    <template v-else-if="settings">
      <div class="settings-grid">
        <section class="card card-pad timezone-card">
          <div class="section-heading">
            <div>
              <p class="eyebrow" style="margin-bottom: 0.25rem">01 / Time zone</p>
              <h2 class="section-title">业务时区</h2>
              <p class="section-kicker">保存固定的 IANA 时区标识，用于解释业务日期与之后生成的新安排。</p>
            </div>
            <span class="icon-tile" aria-hidden="true"><Clock3 :size="21" /></span>
          </div>
          <form class="stack" @submit.prevent="saveTimeZone">
            <div class="field">
              <label class="label" for="timezone-input">IANA 业务时区<span class="required-mark">必填</span></label>
              <input id="timezone-input" v-model="timezoneDraft" class="input" list="timezone-options" autocomplete="off" placeholder="例如 Asia/Shanghai" :aria-invalid="Boolean(timezoneError)" />
              <datalist id="timezone-options"><option v-for="zone in commonTimeZones" :key="zone" :value="zone" /></datalist>
              <p class="help">当前生效：<strong>{{ settings.timeZone }}</strong>。必须来自 IANA 时区数据库，不接受模糊的本地时区缩写。</p>
              <p v-if="timezoneError" class="error-text" role="alert">{{ timezoneError }}</p>
            </div>
            <div class="alert alert-info">
              修改业务时区不会静默重写历史业务日期、已保存的实际执行日期或历史正式版本；它只影响之后的日期解释、今日默认日期和排程行为。时间戳始终以 UTC 保存。
            </div>
            <div v-if="timezoneMessage" class="alert alert-success" role="status">{{ timezoneMessage }}</div>
            <button type="submit" class="btn btn-primary" :disabled="timezoneSaving || timezoneDraft === settings.timeZone">
              <LoaderCircle v-if="timezoneSaving" :size="16" class="spin" aria-hidden="true" /><RefreshCw v-else :size="16" aria-hidden="true" />保存业务时区
            </button>
          </form>
        </section>

        <section class="card card-pad">
          <div class="section-heading">
            <div>
              <p class="eyebrow" style="margin-bottom: 0.25rem">02 / Application</p>
              <h2 class="section-title">应用信息与数据目录</h2>
              <p class="section-kicker">程序文件、构建产物与业务数据分开保存；本地数据目录可按需迁移。</p>
            </div>
            <span class="icon-tile" aria-hidden="true"><Info :size="21" /></span>
          </div>
          <dl class="app-info">
            <div><dt>应用版本</dt><dd>{{ settings.appVersion }}</dd></div>
            <div><dt>数据库 Schema 版本</dt><dd>{{ settings.schemaVersion }}</dd></div>
            <div><dt>本地数据目录</dt><dd class="mono small">{{ settings.dataDirectory }}</dd></div>
            <div><dt>目录来源</dt><dd>{{ settings.dataDirectorySource === 'env' ? '环境变量 ACTIONOS_DATA_DIR' : settings.dataDirectorySource === 'saved' ? '设置页保存' : '系统默认位置' }}</dd></div>
            <div><dt>本地服务状态</dt><dd><span class="badge" :class="app.health === 'ok' ? 'badge-success' : app.health === 'checking' ? 'badge-pending' : 'badge-danger'">{{ app.health === 'ok' ? '正常' : app.health === 'checking' ? '检查中' : '不可用' }}</span></dd></div>
            <div><dt>架构</dt><dd>本地优先 Web MVP · 模块化单体</dd></div>
          </dl>

          <form class="stack data-dir-form" @submit.prevent="askChangeDataDir">
            <div class="field">
              <label class="label" for="data-dir-input">修改本地数据目录</label>
              <input
                id="data-dir-input"
                v-model="dataDirDraft"
                class="input mono"
                autocomplete="off"
                spellcheck="false"
                placeholder="例如 D:\ActionOS\data 或 /Users/you/ActionOS/data"
                :disabled="!dataDirEditable || dataDirSaving"
                :aria-invalid="Boolean(dataDirError)"
              />
              <p v-if="dataDirEditable" class="help">填写本机绝对路径，目标目录需为空文件夹或尚不存在。修改后数据库与 backups / exports / imports / logs 会迁移到新目录并立即生效，之后启动也会继续使用新目录。</p>
              <p v-else class="help">当前数据目录由环境变量 <strong>ACTIONOS_DATA_DIR</strong> 指定，页面内不可修改；请修改启动环境后重启服务。</p>
              <p v-if="dataDirError" class="error-text" role="alert">{{ dataDirError }}</p>
            </div>
            <div v-if="dataDirEditable" class="alert alert-info">
              迁移会使用 SQLite 在线备份 API 复制当前数据库（包含尚未合并的 WAL 内容），校验完整性与 Schema 后切换；原目录数据会保留作为回退副本，可稍后手动清理。迁移期间其他业务操作会暂停。
            </div>
            <div v-if="dataDirMessage" class="alert alert-success" role="status">{{ dataDirMessage }}</div>
            <button
              v-if="dataDirEditable"
              type="submit"
              class="btn btn-primary"
              :disabled="dataDirSaving || !dataDirDraft.trim() || dataDirDraft.trim() === settings.dataDirectory"
            >
              <LoaderCircle v-if="dataDirSaving" :size="16" class="spin" aria-hidden="true" /><FolderOpen v-else :size="16" aria-hidden="true" />保存并迁移数据目录
            </button>
          </form>

          <p class="help" style="margin-top: 0.8rem">核心业务不需要 AI API Key，也不依赖外部网络。应用不会自动向外部 AI 服务上传业务数据。</p>
        </section>
      </div>

      <section class="card card-pad backups-card">
        <div class="section-heading">
          <div>
            <p class="eyebrow" style="margin-bottom: 0.25rem">03 / Backup & Restore</p>
            <h2 class="section-title">数据备份与恢复</h2>
            <p class="section-kicker">备份是完整的本地 SQLite 数据库，包含尚未合并的 WAL 内容。恢复是整库替换，不是业务数据合并。</p>
          </div>
          <div class="cluster">
            <input ref="fileInput" class="sr-only" type="file" accept=".sqlite,.sqlite3,.db,application/vnd.sqlite3" aria-label="选择要校验的备份文件" @change="onFileChange" />
            <button type="button" class="btn btn-secondary" :disabled="Boolean(backupBusy)" @click="openFilePicker"><Upload :size="16" aria-hidden="true" />选择备份文件校验</button>
            <button type="button" class="btn btn-accent" :disabled="Boolean(backupBusy)" @click="createBackup"><LoaderCircle v-if="backupBusy === 'create'" :size="16" class="spin" aria-hidden="true" /><Database v-else :size="16" aria-hidden="true" />创建新备份</button>
          </div>
        </div>

        <div class="backup-stats">
          <div><strong>{{ backupStats.total }}</strong><span>本地备份总数</span></div>
          <div><strong>{{ backupStats.valid }}</strong><span>校验有效</span></div>
          <div><strong>{{ backupStats.manual }}</strong><span>手动备份</span></div>
          <div><strong>SQLite WAL</strong><span>一致性备份方式</span></div>
        </div>

        <div v-if="backupError" class="alert alert-danger" role="alert">{{ backupError }}</div>
        <div v-if="uploadName && backupBusy === 'upload'" class="alert alert-info">正在上传并校验 {{ uploadName }}…</div>
        <div v-if="uploadError" class="alert alert-danger" role="alert">上传校验失败：{{ uploadError }}</div>

        <div v-if="uploadedBackup" class="upload-result">
          <div class="row align-start">
            <CheckCircle2 :size="22" aria-hidden="true" style="color: var(--color-success); flex: 0 0 auto; margin-top: 2px" />
            <div class="grow">
              <strong>上传的备份文件已通过校验，尚未恢复。</strong>
              <p class="small muted" style="margin: 0.25rem 0 0">{{ uploadedBackup.fileName }} · {{ formatBytes(uploadedBackup.size) }} · Schema v{{ uploadedBackup.schemaVersion }} · SHA-256 匹配</p>
            </div>
            <button type="button" class="btn btn-secondary btn-sm" @click="askRestore(uploadedBackup)"><ArchiveRestore :size="15" aria-hidden="true" />审阅并确认恢复</button>
          </div>
        </div>

        <div v-if="validationResult" class="validation-result">
          <div class="row" style="margin-bottom: 0.4rem"><CheckCircle2 :size="18" aria-hidden="true" style="color: var(--color-success)" /><strong>最近校验通过：{{ validationResult.backup.fileName }}</strong></div>
          <div class="check-pills">
            <span><CheckCircle2 :size="13" aria-hidden="true" />文件格式有效</span>
            <span><CheckCircle2 :size="13" aria-hidden="true" />SHA-256 匹配</span>
            <span><CheckCircle2 :size="13" aria-hidden="true" />SQLite 完整性 {{ validationResult.checks.integrityCheck }}</span>
            <span><CheckCircle2 :size="13" aria-hidden="true" />外键完整性 {{ validationResult.checks.foreignKeyCheck }}</span>
            <span><CheckCircle2 :size="13" aria-hidden="true" />Schema v{{ validationResult.checks.schemaVersion }}</span>
          </div>
        </div>

        <div v-if="backups.length === 0" class="empty-backup">
          <EmptyState title="还没有本地备份" description="先创建第一个备份。备份文件保存在应用数据目录的 backups 子目录中，与业务数据分开。">
            <button type="button" class="btn btn-accent" :disabled="Boolean(backupBusy)" @click="createBackup"><Database :size="16" aria-hidden="true" />创建第一个备份</button>
          </EmptyState>
        </div>
        <div v-else class="data-table-wrap">
          <table class="data-table backups-table">
            <thead><tr><th>备份文件</th><th>创建时间</th><th>大小</th><th>Schema</th><th>完整性</th><th>操作</th></tr></thead>
            <tbody>
              <tr v-for="backup in backups" :key="backup.id">
                <td>
                  <div class="row align-start" style="flex-wrap: nowrap">
                    <span class="backup-file-icon" aria-hidden="true"><HardDrive :size="18" /></span>
                    <div class="grow">
                      <strong class="backup-name">{{ backup.fileName }}</strong>
                      <div class="meta-line"><span>{{ sourceLabel(backup.source) }}</span><span>{{ backup.reason }}</span></div>
                    </div>
                  </div>
                </td>
                <td class="small nowrap">{{ formatDateTime(backup.createdAt) }}</td>
                <td class="small nowrap">{{ formatBytes(backup.size) }}</td>
                <td class="small">v{{ backup.schemaVersion }}</td>
                <td><span class="badge" :class="backup.valid ? 'badge-success' : 'badge-danger'">{{ backup.valid ? '有效 · 完整' : '文件无效' }}</span></td>
                <td>
                  <div class="backup-actions">
                    <button type="button" class="btn btn-secondary btn-sm" :disabled="Boolean(backupBusy) || !backup.valid" @click="validateBackup(backup)"><LoaderCircle v-if="backupBusy === `validate:${backup.id}`" :size="14" class="spin" aria-hidden="true" /><ShieldCheck v-else :size="14" aria-hidden="true" />校验</button>
                    <a v-if="backup.valid" :href="`/api/v1/backups/${backup.id}/download`" class="btn btn-secondary btn-sm" :download="backup.fileName"><Download :size="14" aria-hidden="true" />下载</a>
                    <button type="button" class="btn btn-ghost btn-sm" :disabled="Boolean(backupBusy) || !backup.valid" @click="askRestore(backup)"><ArchiveRestore :size="14" aria-hidden="true" />恢复</button>
                  </div>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <section class="card card-pad safety-note">
        <div class="row align-start">
          <span class="icon-tile" aria-hidden="true"><ShieldCheck :size="21" /></span>
          <div>
            <h2 class="section-title">数据安全边界</h2>
            <p class="small muted">恢复备份前，后端会先为当前数据创建一个自动安全备份，再校验待恢复文件并受控替换 SQLite 数据库。恢复失败时会尝试回滚到原数据库，恢复成功后也会重新检查完整性与核心数据表。备份与恢复只能由服务端执行，前端不能直接访问或替换 SQLite 文件。</p>
          </div>
        </div>
      </section>
    </template>

    <ConfirmDialog
      :open="dataDirConfirmOpen"
      title="迁移本地数据目录"
      :message="settings ? `即将把本地数据目录从：\n${settings.dataDirectory}\n\n迁移到：\n${pendingDataDir}\n\n系统会复制当前 SQLite 数据库（含 WAL 内容）以及 backups、exports、imports、logs 到新目录，校验通过后立即切换，并在下次启动时继续使用新目录。原目录数据会保留作为回退副本。迁移期间请勿关闭服务或断电。` : ''"
      confirm-label="确认迁移数据目录"
      cancel-label="取消"
      tone="danger"
      :loading="dataDirSaving"
      @cancel="cancelChangeDataDir"
      @confirm="confirmChangeDataDir"
    >
      <div v-if="dataDirError" class="alert alert-danger" role="alert">{{ dataDirError }}</div>
    </ConfirmDialog>

    <ConfirmDialog
      :open="restoreOpen"
      title="恢复备份会整体替换当前数据"
      :message="restoreTarget ? `即将恢复：${restoreTarget.fileName}（${formatDateTime(restoreTarget.createdAt)}）。\n\n这会用该备份整体替换当前本地数据库，不是把备份中的部分记录合并到现有数据。当前数据中在该备份之后创建或修改的目标、任务、计划版本、执行记录、反馈和验收记录将不再出现在恢复后的数据库中。\n\n系统会先自动为当前数据创建安全备份。恢复前还会再次验证待恢复文件；恢复失败会尝试保留或回滚当前数据。` : ''"
      confirm-label="确认整体恢复备份"
      cancel-label="取消"
      tone="danger"
      :loading="backupBusy === 'restore'"
      @cancel="restoreOpen = false"
      @confirm="restoreBackup"
    >
      <div v-if="restoreError" class="alert alert-danger" role="alert">{{ restoreError }}</div>
      <label class="checkbox restore-confirm-check">
        <input v-model="restoreConfirmed" type="checkbox" />
        <span>我理解这会整体替换当前本地数据，而不是合并；我也理解恢复前会自动保存当前数据的安全备份。</span>
      </label>
    </ConfirmDialog>
  </div>
</template>

<style scoped>
.local-pill {
  display: inline-flex;
  align-items: center;
  gap: 0.4rem;
  padding: 0.5rem 0.8rem;
  border: 1px solid var(--color-border-strong);
  border-radius: 999px;
  background: var(--color-surface);
  color: var(--color-primary-strong);
  font-size: 0.8rem;
  font-weight: 650;
  white-space: nowrap;
}

.settings-grid {
  display: grid;
  grid-template-columns: minmax(0, 1.15fr) minmax(0, 0.85fr);
  gap: 1rem;
  align-items: start;
}

.icon-tile {
  display: grid;
  place-items: center;
  width: 44px;
  height: 44px;
  flex: 0 0 auto;
  border-radius: 12px;
  background: var(--color-primary-soft);
  color: var(--color-primary-strong);
}

.app-info {
  display: flex;
  flex-direction: column;
  gap: 0.65rem;
  margin: 0;
}

.app-info > div {
  display: grid;
  grid-template-columns: 8.5rem minmax(0, 1fr);
  gap: 0.6rem;
  align-items: start;
}

.app-info dt {
  font-size: 0.78rem;
  color: var(--color-muted-foreground);
}

.app-info dd {
  margin: 0;
  font-size: 0.86rem;
  overflow-wrap: anywhere;
}

.data-dir-form {
  margin-top: 1rem;
  padding-top: 1rem;
  border-top: 1px solid var(--color-border);
}

.backup-stats {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 0.65rem;
  margin-bottom: 1rem;
}

.backup-stats > div {
  display: flex;
  flex-direction: column;
  gap: 0.2rem;
  padding: 0.75rem 0.85rem;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background: var(--color-surface-soft);
}

.backup-stats strong {
  font-size: 1.2rem;
  color: var(--color-primary-dark);
  line-height: 1.2;
}

.backup-stats span {
  font-size: 0.73rem;
  color: var(--color-muted-foreground);
}

.upload-result,
.validation-result {
  margin-bottom: 0.9rem;
  padding: 0.85rem;
  border: 1px solid #b6dfc6;
  border-radius: var(--radius-md);
  background: #f1fbf5;
}

.validation-result {
  border-color: #b7dbe7;
  background: #f1faff;
}

.check-pills {
  display: flex;
  flex-wrap: wrap;
  gap: 0.4rem;
}

.check-pills span {
  display: inline-flex;
  align-items: center;
  gap: 0.25rem;
  padding: 0.25rem 0.55rem;
  border-radius: 999px;
  background: var(--color-surface);
  border: 1px solid var(--color-border);
  font-size: 0.75rem;
  color: var(--color-primary-dark);
}

.check-pills svg {
  color: var(--color-success);
}

.backups-table td {
  vertical-align: middle;
}

.backup-file-icon {
  display: grid;
  place-items: center;
  width: 34px;
  height: 34px;
  flex: 0 0 auto;
  border-radius: 10px;
  background: var(--color-primary-soft);
  color: var(--color-primary-strong);
}

.backup-name {
  display: block;
  font-size: 0.82rem;
  color: var(--color-primary-dark);
  overflow-wrap: anywhere;
}

.backup-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 0.35rem;
  min-width: 14rem;
}

.safety-note p {
  margin: 0.35rem 0 0;
  line-height: 1.65;
}

.restore-confirm-check {
  align-items: flex-start;
  margin-top: 0.8rem;
  font-size: 0.86rem;
}

.restore-confirm-check input {
  margin-top: 3px;
  flex: 0 0 auto;
}

.spin {
  animation: spin 0.8s linear infinite;
}

@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}

@media (max-width: 980px) {
  .settings-grid {
    grid-template-columns: minmax(0, 1fr);
  }
}

@media (max-width: 700px) {
  .backup-stats {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .app-info > div {
    grid-template-columns: minmax(0, 1fr);
    gap: 0.1rem;
  }
}
</style>
