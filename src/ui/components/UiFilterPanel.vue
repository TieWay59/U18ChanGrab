<template>
  <div id="img-filter">
    <div class="filter-row">
      <UiDimensionFilter
        title="宽度过滤"
        :min="filter.widthMin"
        :max="filter.widthMax"
        :low="filter.widthLow"
        :high="filter.widthHigh"
        :disabled="!filterInteractive"
        @rangeInput="(kind, value) => onDimensionRangeInput('width', kind, value)"
      />

      <UiDimensionFilter
        title="高度过滤"
        :min="filter.heightMin"
        :max="filter.heightMax"
        :low="filter.heightLow"
        :high="filter.heightHigh"
        :disabled="!filterInteractive"
        @rangeInput="(kind, value) => onDimensionRangeInput('height', kind, value)"
      />
    </div>

    <div class="zoom-row">
      <span class="zoom-hint">缩放 25% - 500%</span>
      <label for="thumb-zoom-range">缩略图缩放</label>
      <input
        id="thumb-zoom-range"
        type="range"
        min="25"
        max="500"
        step="5"
        :value="thumbnailScale"
        @input="onScaleInput"
      />
      <span>{{ thumbnailScale }}%</span>
    </div>

    <div class="filter-summary">{{ filterSummary }}</div>
    <div class="filter-actions">
      <button
        type="button"
        class="filter-btn"
        :disabled="!filterInteractive"
        @click="$emit('selectVisible')"
      >
        全选当前筛选结果
      </button>
      <button
        type="button"
        class="filter-btn"
        :disabled="!filterInteractive"
        @click="$emit('invertVisible')"
      >
        反选当前筛选结果
      </button>
    </div>
  </div>
</template>

<script setup lang="ts">
import UiDimensionFilter from './UiDimensionFilter.vue';

interface FilterState {
  widthMin: number;
  widthMax: number;
  widthLow: number;
  widthHigh: number;
  heightMin: number;
  heightMax: number;
  heightLow: number;
  heightHigh: number;
}

const props = defineProps<{
  filter: FilterState;
  thumbnailScale: number;
  filterSummary: string;
  filterInteractive: boolean;
}>();

const emit = defineEmits<{
  rangeInput: [dim: 'width' | 'height', kind: 'low' | 'high', value: number];
  thumbnailScaleChange: [value: number];
  selectVisible: [];
  invertVisible: [];
}>();

function onDimensionRangeInput(
  dim: 'width' | 'height',
  kind: 'low' | 'high',
  value: number,
): void {
  emit('rangeInput', dim, kind, value);
}

function onScaleInput(event: Event): void {
  const input = event.target as HTMLInputElement;
  emit('thumbnailScaleChange', Number(input.value));
}
</script>
