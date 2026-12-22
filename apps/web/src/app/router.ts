import { createRouter, createWebHistory } from 'vue-router'
import AppLayout from './layouts/AppLayout.vue'

export const router = createRouter({
  history: createWebHistory(),
  scrollBehavior: () => ({ top: 0 }),
  routes: [
    {
      path: '/',
      component: AppLayout,
      children: [
        { path: '', redirect: '/overview' },
        { path: 'overview', name: 'overview', component: () => import('../modules/overview/OverviewView.vue'), meta: { title: '总览' } },
        { path: 'today', name: 'today', component: () => import('../modules/today/TodayView.vue'), meta: { title: '今日' } },
        { path: 'goals', name: 'goals', component: () => import('../modules/goals/GoalsView.vue'), meta: { title: '目标' } },
        { path: 'goals/:goalId', name: 'goal-detail', component: () => import('../modules/goals/GoalDetailView.vue'), meta: { title: '目标详情' } },
        { path: 'goals/:goalId/plan', name: 'goal-plan', component: () => import('../modules/goals/PlanEditorView.vue'), meta: { title: 'Working Plan' } },
        { path: 'goals/:goalId/review', name: 'goal-review', component: () => import('../modules/review/WorkPlanReviewView.vue'), meta: { title: 'WorkPlan 全量审阅' } },
        { path: 'goals/:goalId/ai', name: 'goal-ai', component: () => import('../modules/ai/AiAssistView.vue'), meta: { title: 'AI 计划辅助' } },
        { path: 'goals/:goalId/versions', name: 'goal-versions', component: () => import('../modules/goals/VersionsView.vue'), meta: { title: '版本历史' } },
        { path: 'goals/:goalId/phases/:phaseId', name: 'phase-detail', component: () => import('../modules/phases/PhaseDetailView.vue'), meta: { title: '阶段详情' } },
        { path: 'tasks', name: 'tasks', component: () => import('../modules/tasks/TasksView.vue'), meta: { title: '任务' } },
        { path: 'tasks/:taskId', name: 'task-detail', component: () => import('../modules/tasks/TaskDetailView.vue'), meta: { title: '任务详情' } },
        { path: 'records', name: 'records', component: () => import('../modules/records/RecordsView.vue'), meta: { title: '行动记录' } },
        { path: 'records/:recordId', name: 'record-detail', component: () => import('../modules/records/RecordDetailView.vue'), meta: { title: '记录详情' } },
        { path: 'settings', name: 'settings', component: () => import('../modules/settings/SettingsView.vue'), meta: { title: '设置' } },
        { path: ':pathMatch(.*)*', name: 'not-found', component: () => import('../modules/shared/NotFoundView.vue'), meta: { title: '页面不存在' } },
      ],
    },
  ],
})

router.afterEach((to) => {
  const title = typeof to.meta.title === 'string' ? to.meta.title : ''
  document.title = title ? `${title} · Action OS` : 'Action OS'
})
