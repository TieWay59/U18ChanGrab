<template>
  <div class="filter-group">
    <div class="filter-title">{{ title }}（px）</div>
    <div class="dual-range">
      <div class="range-track"></div>
      <div class="range-active" :style="rangeActiveStyle"></div>
      <input
        type="range"
        :min="min"
        :max="max"
        :value="low"
        :disabled="disabled"
        @input="onRangeInput('low', $event)"
      />
      <input
        type="range"
        :min="min"
        :max="max"
        :value="high"
        :disabled="disabled"
        @input="onRangeInput('high', $event)"
      />
    </div>
    <div class="range-values">
      <input
        type="number"
        :min="min"
        :max="max"
        :value="low"
        :disabled="disabled"
        @input="onRangeInput('low', $event)"
      />
      <span>到</span>
      <input
        type="number"
        :min="min"
        :max="max"
        :value="high"
        :disabled="disabled"
        @input="onRangeInput('high', $event)"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { FILTER_RANGE_MIN_GAP } from '../../modules/constants.ts';

const props = defineProps<{
  title: string;
  min: number;
  max: number;
  low: number;
  high: number;
  disabled?: boolean;
}>();

const emit = defineEmits<{
  rangeInput: [kind: 'low' | 'high', value: number];
}>();

function onRangeInput(kind: 'low' | 'high', event: Event): void {
  const input = event.target as HTMLInputElement;
  const value = Number(input.value);
  if (!Number.isFinite(value)) return;

  const canKeepGap = props.max - props.min >= FILTER_RANGE_MIN_GAP;
  if (!canKeepGap) {
    emit('rangeInput', kind, kind === 'low' ? props.min : props.max);
    return;
  }

  const clamped = kind === 'low'
    ? Math.min(Math.max(value, props.min), props.high - FILTER_RANGE_MIN_GAP)
    : Math.max(Math.min(value, props.max), props.low + FILTER_RANGE_MIN_GAP);

  emit('rangeInput', kind, clamped);
}

const rangeActiveStyle = computed(() => {
  const span = Math.max(1, props.max - props.min);
  const left = ((props.low - props.min) / span) * 100;
  const right = ((props.high - props.min) / span) * 100;
  return {
    left: `${left}%`,
    width: `${Math.max(0, right - left)}%`,
  };
});
</script>
