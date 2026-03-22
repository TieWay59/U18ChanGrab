<template>
  <div id="img-filter">
    <div class="filter-row">
      <div class="filter-group">
        <div class="filter-title">宽度过滤（px）</div>
        <div class="dual-range">
          <div class="range-track"></div>
          <div class="range-active" :style="rangeActiveStyle('width')"></div>
          <input
            type="range"
            :min="filter.widthMin"
            :max="filter.widthMax"
            :value="filter.widthLow"
            @input="onRangeInput('width', 'low', $event)"
          />
          <input
            type="range"
            :min="filter.widthMin"
            :max="filter.widthMax"
            :value="filter.widthHigh"
            @input="onRangeInput('width', 'high', $event)"
          />
        </div>
        <div class="range-values">
          <input
            type="number"
            :value="filter.widthLow"
            @input="onRangeInput('width', 'low', $event)"
          />
          <span>到</span>
          <input
            type="number"
            :value="filter.widthHigh"
            @input="onRangeInput('width', 'high', $event)"
          />
        </div>
      </div>

      <div class="filter-group">
        <div class="filter-title">高度过滤（px）</div>
        <div class="dual-range">
          <div class="range-track"></div>
          <div class="range-active" :style="rangeActiveStyle('height')"></div>
          <input
            type="range"
            :min="filter.heightMin"
            :max="filter.heightMax"
            :value="filter.heightLow"
            @input="onRangeInput('height', 'low', $event)"
          />
          <input
            type="range"
            :min="filter.heightMin"
            :max="filter.heightMax"
            :value="filter.heightHigh"
            @input="onRangeInput('height', 'high', $event)"
          />
        </div>
        <div class="range-values">
          <input
            type="number"
            :value="filter.heightLow"
            @input="onRangeInput('height', 'low', $event)"
          />
          <span>到</span>
          <input
            type="number"
            :value="filter.heightHigh"
            @input="onRangeInput('height', 'high', $event)"
          />
        </div>
      </div>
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
      <button type="button" class="filter-btn" @click="$emit('selectVisible')">
        全选当前筛选结果
      </button>
      <button type="button" class="filter-btn" @click="$emit('invertVisible')">
        反选当前筛选结果
      </button>
    </div>
  </div>
</template>

<script setup lang="ts">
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
}>();

const emit = defineEmits<{
  rangeInput: [dim: 'width' | 'height', kind: 'low' | 'high', value: number];
  thumbnailScaleChange: [value: number];
  selectVisible: [];
  invertVisible: [];
}>();

function onRangeInput(dim: 'width' | 'height', kind: 'low' | 'high', event: Event): void {
  const input = event.target as HTMLInputElement;
  emit('rangeInput', dim, kind, Number(input.value));
}

function onScaleInput(event: Event): void {
  const input = event.target as HTMLInputElement;
  emit('thumbnailScaleChange', Number(input.value));
}

function rangeActiveStyle(dim: 'width' | 'height') {
  const min = dim === 'width' ? props.filter.widthMin : props.filter.heightMin;
  const max = dim === 'width' ? props.filter.widthMax : props.filter.heightMax;
  const low = dim === 'width' ? props.filter.widthLow : props.filter.heightLow;
  const high = dim === 'width' ? props.filter.widthHigh : props.filter.heightHigh;
  const span = Math.max(1, max - min);
  const left = ((low - min) / span) * 100;
  const right = ((high - min) / span) * 100;
  return {
    left: `${left}%`,
    width: `${Math.max(0, right - left)}%`,
  };
}
</script>
