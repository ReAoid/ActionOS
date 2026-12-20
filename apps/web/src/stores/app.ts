import { defineStore } from 'pinia'
import { api, errorMessage } from '../shared/api/client'
import type { Settings } from '../shared/api/types'
import { businessToday } from '../shared/utils/date'

export type ToastTone = 'success' | 'error' | 'info'

export interface ToastMessage {
  id: number
  message: string
  tone: ToastTone
  persistent: boolean
}

let toastSequence = 0

export const useAppStore = defineStore('app', {
  state: () => ({
    settings: null as Settings | null,
    settingsLoading: false,
    settingsError: '',
    health: 'checking' as 'checking' | 'ok' | 'unavailable',
    toasts: [] as ToastMessage[],
    now: Date.now(),
  }),
  getters: {
    timeZone: (state) => state.settings?.timeZone ?? 'Asia/Shanghai',
    today(): string {
      return businessToday(this.timeZone)
    },
  },
  actions: {
    async loadSettings() {
      this.settingsLoading = true
      this.settingsError = ''
      try {
        const result = await api.get<Settings>('/settings')
        this.settings = result.data
      } catch (error) {
        this.settingsError = errorMessage(error)
      } finally {
        this.settingsLoading = false
      }
    },
    async checkHealth() {
      this.health = 'checking'
      try {
        const result = await api.get<{ status: string }>('/health')
        this.health = result.data.status === 'ok' ? 'ok' : 'unavailable'
      } catch {
        this.health = 'unavailable'
      }
    },
    notify(message: string, tone: ToastTone = 'success', persistent = false) {
      const id = ++toastSequence
      this.toasts.push({ id, message, tone, persistent })
      if (!persistent) {
        window.setTimeout(() => this.dismissToast(id), tone === 'error' ? 7000 : 4500)
      }
      return id
    },
    dismissToast(id: number) {
      this.toasts = this.toasts.filter((toast) => toast.id !== id)
    },
  },
})
