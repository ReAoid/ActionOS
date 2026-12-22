<script setup lang="ts">
import type { Component } from 'vue'
import { RouterLink, type RouteLocationRaw } from 'vue-router'
import StatusBadge from './StatusBadge.vue'

export interface RelatedObjectLinkItem {
  label: string
  to?: string | RouteLocationRaw
  icon?: Component
  status?: string
  statusLabel?: string
}

withDefaults(
  defineProps<{
    items: RelatedObjectLinkItem[]
    label?: string
    ariaLabel?: string
  }>(),
  { label: '', ariaLabel: '关联对象导航' },
)
</script>

<template>
  <div class="related-object-links" role="group" :aria-label="ariaLabel">
    <span v-if="label" class="related-label">{{ label }}</span>
    <div class="related-items">
      <template v-for="(item, index) in items" :key="`${index}-${item.label}`">
        <RouterLink v-if="item.to" :to="item.to" class="related-item related-link">
          <component :is="item.icon" v-if="item.icon" :size="15" aria-hidden="true" />
          <span>{{ item.label }}</span>
          <StatusBadge v-if="item.status" :status="item.status" :label="item.statusLabel" />
        </RouterLink>
        <span v-else class="related-item related-text">
          <component :is="item.icon" v-if="item.icon" :size="15" aria-hidden="true" />
          <span>{{ item.label }}</span>
          <StatusBadge v-if="item.status" :status="item.status" :label="item.statusLabel" />
        </span>
      </template>
    </div>
  </div>
</template>

<style scoped>
.related-object-links {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.35rem 0.75rem;
  min-width: 0;
  font-size: 0.82rem;
  color: var(--color-muted-foreground);
}

.related-label {
  font-size: 0.76rem;
  font-weight: 650;
  color: var(--color-muted-foreground);
}

.related-items {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.35rem 0.9rem;
  min-width: 0;
}

.related-item {
  display: inline-flex;
  align-items: center;
  gap: 0.3rem;
  min-width: 0;
  overflow-wrap: anywhere;
}

.related-link {
  color: var(--color-primary-strong);
  font-weight: 600;
}

.related-text {
  color: var(--color-foreground);
}

.related-item svg {
  flex: 0 0 auto;
}
</style>
