<script setup lang="ts">
import { computed } from 'vue'
import { RouterLink, type RouteLocationRaw } from 'vue-router'
import { ChevronRight } from 'lucide-vue-next'

export interface ContextBreadcrumbItem {
  label: string
  to?: string | RouteLocationRaw
}

const props = withDefaults(
  defineProps<{
    items: ContextBreadcrumbItem[]
    ariaLabel?: string
  }>(),
  { ariaLabel: '面包屑导航' },
)

const visibleItems = computed(() => props.items.filter((item) => item.label.trim().length > 0))
</script>

<template>
  <nav v-if="visibleItems.length" class="context-breadcrumb" :aria-label="ariaLabel">
    <ol class="breadcrumb-list">
      <li v-for="(item, index) in visibleItems" :key="`${index}-${item.label}`" class="breadcrumb-item">
        <template v-if="index < visibleItems.length - 1">
          <RouterLink v-if="item.to" :to="item.to" class="breadcrumb-link">
            {{ item.label }}
          </RouterLink>
          <span v-else class="breadcrumb-unavailable">{{ item.label }}</span>
        </template>
        <span v-else class="breadcrumb-current" aria-current="page">{{ item.label }}</span>
        <ChevronRight
          v-if="index < visibleItems.length - 1"
          :size="14"
          class="breadcrumb-separator"
          aria-hidden="true"
        />
      </li>
    </ol>
  </nav>
</template>

<style scoped>
.context-breadcrumb {
  min-width: 0;
}

.breadcrumb-list {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.2rem 0.35rem;
  margin: 0;
  padding: 0;
  list-style: none;
  font-size: 0.82rem;
  line-height: 1.5;
  color: var(--color-muted-foreground);
}

.breadcrumb-item {
  display: inline-flex;
  align-items: center;
  gap: 0.2rem;
  min-width: 0;
}

.breadcrumb-link {
  color: var(--color-primary-strong);
  font-weight: 600;
  overflow-wrap: anywhere;
}

.breadcrumb-current {
  color: var(--color-primary-dark);
  font-weight: 650;
  overflow-wrap: anywhere;
}

.breadcrumb-unavailable {
  color: var(--color-muted-foreground);
  font-weight: 500;
  overflow-wrap: anywhere;
}

.breadcrumb-separator {
  flex: 0 0 auto;
  color: var(--color-muted-foreground);
  opacity: 0.7;
}
</style>
