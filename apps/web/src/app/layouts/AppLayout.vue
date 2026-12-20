<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted } from 'vue'
import { RouterLink, RouterView, useRoute } from 'vue-router'
import {
  CalendarCheck2,
  CircleUserRound,
  History,
  ListChecks,
  Plus,
  RefreshCw,
  Settings2,
  ShieldCheck,
  Target,
} from 'lucide-vue-next'
import { useAppStore } from '../../stores/app'
import { weekdayLabel } from '../../shared/utils/date'

const app = useAppStore()
const route = useRoute()
const navItems = [
  { to: '/today', label: '今日', icon: CalendarCheck2 },
  { to: '/goals', label: '目标', icon: Target },
  { to: '/tasks', label: '任务', icon: ListChecks },
  { to: '/records', label: '行动记录', icon: History },
  { to: '/settings', label: '设置', icon: Settings2 },
]
let healthTimer: number | undefined

const todayDisplay = computed(() => {
  const today = app.today
  const year = today.slice(0, 4)
  const month = Number(today.slice(5, 7))
  const day = Number(today.slice(8, 10))
  return `${year}年${month}月${day}日 · ${weekdayLabel(today)}`
})

const healthLabel = computed(() => {
  if (app.health === 'ok') return '本地服务正常'
  if (app.health === 'checking') return '正在检查本地服务'
  return '本地服务不可用'
})

function isActive(path: string): boolean {
  return route.path === path || route.path.startsWith(`${path}/`)
}

onMounted(async () => {
  await Promise.all([app.loadSettings(), app.checkHealth()])
  healthTimer = window.setInterval(() => {
    void app.checkHealth()
  }, 45000)
})

onBeforeUnmount(() => {
  if (healthTimer) window.clearInterval(healthTimer)
})
</script>

<template>
  <div class="app-shell">
    <a class="skip-link" href="#main-content">跳到主要内容</a>
    <aside class="sidebar" aria-label="主导航">
      <RouterLink to="/today" class="brand" aria-label="Action OS 首页">
        <span class="brand-mark" aria-hidden="true"><CalendarCheck2 :size="22" /></span>
        <span>
          <span class="brand-name">Action<span>OS</span></span>
          <span class="brand-tag">目标 · 行动 · 事实</span>
        </span>
      </RouterLink>

      <nav class="nav" aria-label="一级导航">
        <RouterLink
          v-for="item in navItems"
          :key="item.to"
          :to="item.to"
          class="nav-item"
          :class="{ active: isActive(item.to) }"
          :aria-current="isActive(item.to) ? 'page' : undefined"
        >
          <component :is="item.icon" :size="20" aria-hidden="true" />
          <span>{{ item.label }}</span>
        </RouterLink>
      </nav>

      <div class="sidebar-spacer" />

      <div class="sidebar-prompt">
        <span class="dark-label"><Target :size="12" aria-hidden="true" />从方向开始</span>
        <p>把想达成的结果写下来，Action OS 会和你一起拆成今天能做的事。</p>
        <RouterLink to="/goals?new=1" class="btn btn-accent btn-sm sidebar-cta">
          <Plus :size="16" aria-hidden="true" />创建目标
        </RouterLink>
      </div>

      <div class="sidebar-status">
        <div class="status-heading">
          <ShieldCheck :size="17" aria-hidden="true" />
          <span>本地优先</span>
        </div>
        <div class="health-line" role="status">
          <span class="health-dot" :class="app.health" aria-hidden="true" />
          <span>{{ healthLabel }}</span>
        </div>
        <div class="tz-line">业务时区 · {{ app.timeZone }}</div>
      </div>

      <div class="sidebar-user">
        <span class="avatar" aria-hidden="true"><CircleUserRound :size="19" /></span>
        <div>
          <div class="user-name">我的行动空间</div>
          <div class="user-meta">数据只保存在这台设备</div>
        </div>
      </div>
    </aside>

    <div class="mobile-top">
      <RouterLink to="/today" class="brand brand-mobile" aria-label="Action OS 首页">
        <span class="brand-mark" aria-hidden="true"><CalendarCheck2 :size="19" /></span>
        <span class="brand-name">Action<span>OS</span></span>
      </RouterLink>
      <span class="mobile-date">{{ todayDisplay }}</span>
    </div>

    <div class="workspace">
      <div v-if="app.health === 'unavailable'" class="offline-banner" role="alert">
        <div class="row grow">
          <span class="health-dot unavailable" aria-hidden="true" />
          <span>无法连接本地 Action OS 服务。你的输入会保留，服务恢复后可继续。</span>
        </div>
        <button type="button" class="btn btn-sm btn-secondary" @click="app.checkHealth()">
          <RefreshCw :size="15" aria-hidden="true" />重新检查
        </button>
      </div>
      <main id="main-content" class="workspace-main" tabindex="-1">
        <RouterView v-slot="{ Component }">
          <component :is="Component" />
        </RouterView>
      </main>
    </div>

    <nav class="mobile-nav" aria-label="移动端主导航">
      <RouterLink
        v-for="item in navItems"
        :key="item.to"
        :to="item.to"
        class="mobile-nav-item"
        :class="{ active: isActive(item.to) }"
        :aria-current="isActive(item.to) ? 'page' : undefined"
      >
        <component :is="item.icon" :size="21" aria-hidden="true" />
        <span>{{ item.label === '行动记录' ? '记录' : item.label }}</span>
      </RouterLink>
    </nav>
  </div>
</template>

<style scoped>
.app-shell {
  min-height: 100vh;
}

.sidebar {
  position: fixed;
  inset: 0 auto 0 0;
  z-index: 50;
  display: flex;
  flex-direction: column;
  width: var(--sidebar-width);
  padding: 1.6rem 1rem 1.15rem;
  color: #e7f5f1;
  background: var(--color-primary-dark);
  overflow-y: auto;
}

.brand {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  padding: 0.2rem 0.55rem 1.6rem;
  color: #fff;
  text-decoration: none;
}

.brand:hover {
  text-decoration: none;
}

.brand-mark {
  display: grid;
  place-items: center;
  width: 42px;
  height: 42px;
  flex: 0 0 auto;
  border-radius: 13px;
  color: #1e1308;
  background: var(--color-accent);
}

.brand-name {
  display: block;
  font-size: 1.25rem;
  font-weight: 760;
  letter-spacing: -0.04em;
  line-height: 1.1;
}

.brand-name span {
  color: #79d8c9;
  margin-left: 0.15rem;
}

.brand-tag {
  display: block;
  margin-top: 0.25rem;
  color: #9acbc1;
  font-size: 0.68rem;
  letter-spacing: 0.08em;
}

.nav {
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
}

.nav-item {
  position: relative;
  display: flex;
  align-items: center;
  gap: 0.75rem;
  min-height: 46px;
  padding: 0.65rem 0.85rem;
  border-radius: 11px;
  color: #c3dfd8;
  font-size: 0.94rem;
  font-weight: 560;
  text-decoration: none;
  transition: background var(--transition), color var(--transition);
}

.nav-item:hover {
  text-decoration: none;
  background: rgba(255, 255, 255, 0.07);
  color: #fff;
}

.nav-item.active {
  background: rgba(255, 255, 255, 0.12);
  color: #fff;
  font-weight: 700;
}

.nav-item.active::before {
  content: '';
  position: absolute;
  left: 0;
  top: 11px;
  bottom: 11px;
  width: 3px;
  border-radius: 999px;
  background: var(--color-accent);
}

.sidebar-spacer {
  flex: 1 1 2rem;
  min-height: 2rem;
}

.sidebar-prompt {
  margin: 0 0.35rem 1rem;
  padding: 1rem;
  border: 1px solid rgba(255, 255, 255, 0.11);
  border-radius: 15px;
  background: rgba(255, 255, 255, 0.045);
}

.sidebar-prompt p {
  margin: 0.6rem 0 0.8rem;
  font-size: 0.81rem;
  line-height: 1.6;
  color: #b7d8d1;
}

.sidebar-cta {
  width: 100%;
}

.sidebar-status {
  margin: 0 0.55rem 0.85rem;
  font-size: 0.76rem;
  color: #a9cfc7;
}

.status-heading {
  display: flex;
  align-items: center;
  gap: 0.4rem;
  color: #cfe9e3;
  font-weight: 650;
  margin-bottom: 0.35rem;
}

.health-line {
  display: flex;
  align-items: center;
  gap: 0.45rem;
}

.health-dot {
  width: 7px;
  height: 7px;
  flex: 0 0 auto;
  border-radius: 50%;
  background: #f4c15d;
}

.health-dot.ok {
  background: #67e8b5;
}

.health-dot.unavailable {
  background: #f87171;
}

.tz-line {
  margin-top: 0.3rem;
  opacity: 0.8;
}

.sidebar-user {
  display: flex;
  gap: 0.65rem;
  align-items: center;
  padding: 0.8rem 0.55rem 0;
  border-top: 1px solid rgba(255, 255, 255, 0.1);
}

.avatar {
  display: grid;
  place-items: center;
  width: 34px;
  height: 34px;
  border-radius: 50%;
  background: rgba(255, 255, 255, 0.1);
  color: #d9efea;
}

.user-name {
  font-size: 0.8rem;
  color: #e4f3ef;
  font-weight: 650;
}

.user-meta {
  font-size: 0.67rem;
  color: #9ec9c0;
}

.workspace {
  min-height: 100vh;
  margin-left: var(--sidebar-width);
  display: flex;
  flex-direction: column;
}

.workspace-main {
  width: 100%;
  max-width: 1480px;
  margin: 0 auto;
  padding: clamp(1.25rem, 3vw, 2.5rem) clamp(1rem, 3vw, 2.75rem) 2.5rem;
  flex: 1 1 auto;
  min-width: 0;
  outline: none;
}

.offline-banner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 0.7rem;
  padding: 0.6rem clamp(1rem, 3vw, 2.75rem);
  background: #fff1e7;
  border-bottom: 1px solid #f3cbaa;
  color: #66320c;
  font-size: 0.85rem;
}

.mobile-top,
.mobile-nav {
  display: none;
}

@media (max-width: 960px) {
  .sidebar {
    display: none;
  }

  .workspace {
    margin-left: 0;
    padding-top: 58px;
    padding-bottom: calc(70px + env(safe-area-inset-bottom));
  }

  .mobile-top {
    position: fixed;
    inset: 0 0 auto;
    z-index: 60;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 1rem;
    height: 58px;
    padding: 0 1rem;
    background: rgba(15, 61, 58, 0.98);
    color: #fff;
  }

  .brand-mobile {
    padding: 0;
    gap: 0.55rem;
  }

  .brand-mobile .brand-mark {
    width: 32px;
    height: 32px;
    border-radius: 10px;
  }

  .brand-mobile .brand-name {
    font-size: 1.08rem;
  }

  .mobile-date {
    font-size: 0.72rem;
    color: #b6d8d1;
    text-align: right;
  }

  .mobile-nav {
    position: fixed;
    inset: auto 0 0;
    z-index: 60;
    display: grid;
    grid-template-columns: repeat(5, minmax(0, 1fr));
    padding: 0.35rem 0.35rem max(0.3rem, env(safe-area-inset-bottom));
    background: var(--color-surface);
    border-top: 1px solid var(--color-border);
  }

  .mobile-nav-item {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 0.2rem;
    min-height: 54px;
    padding: 0.25rem;
    color: var(--color-muted-foreground);
    font-size: 0.69rem;
    font-weight: 600;
    text-decoration: none;
    border-radius: 10px;
  }

  .mobile-nav-item.active {
    color: var(--color-primary-strong);
    background: var(--color-primary-soft);
  }

  .mobile-nav-item:hover {
    text-decoration: none;
  }

  .workspace-main {
    padding-top: 1.15rem;
    padding-bottom: 1.5rem;
  }
}

@media (max-width: 480px) {
  .mobile-date {
    max-width: 11rem;
  }
}
</style>
