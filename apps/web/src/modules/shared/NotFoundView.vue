<script setup lang="ts">
import { RouterLink } from 'vue-router'
import { ArrowLeft, Compass, Target } from 'lucide-vue-next'
</script>

<template>
  <div class="page not-found-page">
    <section class="card not-found-card">
      <div class="not-found-icon" aria-hidden="true"><Compass :size="32" /></div>
      <p class="eyebrow">404 / 页面不存在</p>
      <h1 class="page-title">这条行动路径没有通向任何页面。</h1>
      <p class="page-subtitle">页面可能已被移动，或者地址输入有误。你可以回到今日行动，或从目标列表重新定位。</p>
      <div class="cluster" style="justify-content: center; margin-top: 1rem">
        <RouterLink to="/today" class="btn btn-primary"><ArrowLeft :size="16" aria-hidden="true" />返回今日</RouterLink>
        <RouterLink to="/goals" class="btn btn-secondary"><Target :size="16" aria-hidden="true" />查看目标</RouterLink>
      </div>
      <p class="tiny muted" style="margin: 1rem 0 0">没有找到的内容不会改变你的任何正式计划或历史事实。</p>
    </section>
  </div>
</template>

<style scoped>
.not-found-less {
  display: block;
}

.not-found-card {
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
  max-width: 42rem;
  margin: 8vh auto 0;
  padding: 2.5rem 1.5rem;
}

.not-found-icon {
  display: grid;
  place-items: center;
  width: 70px;
  height: 70px;
  margin-bottom: 1rem;
  border-radius: 20px;
  background: var(--color-primary-soft);
  color: var(--color-primary-strong);
}
</style>
