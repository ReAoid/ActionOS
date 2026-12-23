<script setup lang="ts">
import { computed } from 'vue'
import type { ExecutionResult } from '@actionos/shared'
import { resultTone, shortResultLabel } from '../utils/format'

const props = defineProps<{
  result: ExecutionResult | null
  label?: string
}>()

const tone = computed(() => resultTone(props.result))
const text = computed(() => props.label ?? shortResultLabel(props.result))
</script>

<template>
  <span class="badge" :class="`badge-${tone}`">{{ text }}</span>
</template>
