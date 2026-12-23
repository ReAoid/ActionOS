<script setup lang="ts">
import { RouterLink } from 'vue-router'
import {
  ArrowRight,
  BadgeCheck,
  CircleAlert,
  ClipboardList,
  Layers,
  RotateCcw,
  Target,
} from 'lucide-vue-next'
import type { SummaryCard } from '../overviewModel'

defineProps<{ cards: SummaryCard[] }>()
const emit = defineEmits<{ retry: [key: string] }>()

const icons = {
  target: Target,
  layers: Layers,
  records: ClipboardList,
  phases: BadgeCheck,
  blocked: CircleAlert,
} as const
</script>

<template>
  <section class="summary-grid" aria-label="核心统计">
    <article
      v-for="card in cards"
      :key="card.key"
      class="summary-card card"
      :class="{ unavailable: card.unavailable }"
      :data-summary-card="card.key"
    >
      <div class="summary-head">
        <span class="summary-icon" aria-hidden="true">
          <component :is="icons[card.icon]" :size="19" />
        </span>
        <h2 class="summary-label">{{ card.label }}</h2>
      </div>

      <p
        class="summary-value"
        :data-summary-value="card.key"
        :aria-label="card.loading ? `${card.label}正在加载` : `${card.label}：${card.value ?? '数据不可用'}`"
      >
        <template v-if="card.value !== null">{{ card.value }}</template>
        <template v-else-if="card.loading">…</template>
        <template v-else>—</template>
      </p>

      <p class="summary-hint">{{ card.hint }}</p>
      <p v-if="card.unavailable" class="summary-unavailable" role="status">
        数据不可用，未以 0 代替。
      </p>

      <div v-if="card.to || card.unavailable" class="summary-footer">
        <RouterLink v-if="card.to" :to="card.to" class="text-link" :aria-label="`查看${card.label}`">
          查看详情<ArrowRight :size="14" aria-hidden="true" />
        </RouterLink>
        <button
          v-if="card.unavailable"
          type="button"
          class="btn btn-ghost btn-sm summary-retry"
          @click="emit('retry', card.key)"
        >
          <RotateCcw :size="14" aria-hidden="true" />重试
        </button>
      </div>
    </article>
  </section>
</template>

<style scoped>
.summary-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 0.9rem;
}

.summary-card {
  display: flex;
  flex-direction: column;
  gap: 0.35rem;
  min-width: 0;
  padding: 1rem;
  border-top: 3px solid var(--color-primary);
}

.summary-card.unavailable {
  border-top-color: var(--color-warning);
  background: #fffdf7;
}

.summary-head {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  min-width: 0;
}

.summary-icon {
  display: grid;
  place-items: center;
  width: 34px;
  height: 34px;
  flex: 0 0 auto;
  border-radius: 10px;
  color: var(--color-primary-strong);
  background: var(--color-primary-soft);
}

.summary-card.unavailable .summary-icon {
  color: var(--color-warning);
  background: var(--color-warning-soft);
}

.summary-label {
  margin: 0;
  font-size: 0.86rem;
  font-weight: 700;
  color: var(--color-primary-dark);
  overflow-wrap: anywhere;
}

.summary-value {
  margin: 0.15rem 0 0;
  font-size: 2rem;
  font-weight: 750;
  line-height: 1.15;
  letter-spacing: -0.04em;
  color: var(--color-primary-dark);
}

.summary-hint {
  margin: 0;
  min-height: 2.6em;
  font-size: 0.75rem;
  line-height: 1.45;
  color: var(--color-muted-foreground);
  overflow-wrap: anywhere;
}

.summary-unavailable {
  margin: 0;
  font-size: 0.74rem;
  font-weight: 650;
  color: var(--color-warning);
}

.summary-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 0.35rem;
  margin-top: auto;
  padding-top: 0.4rem;
}

.text-link {
  display: inline-flex;
  align-items: center;
  gap: 0.2rem;
  font-size: 0.78rem;
  font-weight: 700;
}

.summary-retry {
  min-height: 44px;
  min-width: 44px;
  justify-content: center;
  padding: 0.25rem 0.45rem;
  font-size: 0.76rem;
}

@media (max-width: 1050px) {
  .summary-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@media (max-width: 460px) {
  .summary-grid {
    grid-template-columns: minmax(0, 1fr);
  }

  .summary-hint {
    min-height: 0;
  }
}
</style>
