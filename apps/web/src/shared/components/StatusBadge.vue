<script setup lang="ts">
import { computed } from 'vue'
import { statusTone } from '../utils/format'

const props = defineProps<{ status: string; label?: string }>()
const tone = computed(() => statusTone(props.status))
</script>

<template>
  <span class="badge" :class="`badge-${tone}`">{{ label ?? status }}</span>
</template>
