<script setup lang="ts">
import { RouterLink } from 'vue-router'
import EmptyState from '../../shared/components/EmptyState.vue'
import PageHeader from '../../shared/components/PageHeader.vue'
import { routes } from '../../shared/utils/routes'
</script>

<template>
  <div class="page overview-page">
    <PageHeader
      eyebrow="Overview / 总览"
      title="总览"
      description="查看整个行动系统的当前状态。当前版本先提供总览入口与页面框架，真实目标、阶段与行动摘要将在后续版本接入。"
    />

    <section class="card card-pad" aria-label="总览页面骨架">
      <EmptyState
        title="总览数据尚未接入"
        description="本阶段仅完成基础布局与导航重构，不加载或展示统计数字，也不使用模拟数据填充。请先通过今日、目标或任务页面继续工作。"
      >
        <RouterLink :to="routes.today()" class="btn btn-secondary">前往今日</RouterLink>
        <RouterLink :to="routes.goals()" class="btn btn-primary">查看目标</RouterLink>
      </EmptyState>
    </section>
  </div>
</template>

<style scoped>
.overview-page {
  min-width: 0;
}

:deep(.empty-state-icon) {
  color: var(--color-primary-strong);
}
</style>
