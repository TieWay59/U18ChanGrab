<template>
  <div id="img-list-container">
    <div id="img-flow">
      <div
        v-for="item in visibleItems"
        :key="item.id"
        class="img-item"
        :data-item-id="item.id"
        :data-selected="String(item.selected)"
        :data-status="item.status"
        :data-thumb-ready="String(item.thumbReady)"
        :data-original="item.original"
        :style="itemStyle(item)"
        :ref="(el) => setItemRef(item.id, el as HTMLDivElement | null)"
        @click="onItemClick(item, $event)"
      >
        <div class="img-progress-fill" :style="{ transform: `scaleY(${item.progress})` }"></div>
        <div class="img-thumb" :style="thumbStyle(item)">
          <img
            v-if="item.thumbSrc"
            :src="item.thumbSrc"
            alt="thumb"
            @load="onThumbLoad(item, $event)"
            @error="onThumbError(item)"
          />
        </div>
        <div class="img-progress-text">{{ Math.round(item.progress * 100) }}%</div>
        <div class="img-format">{{ (item.format || 'unknown').toUpperCase() }}</div>
        <div class="img-file-size">
          {{ formatFileSizeText(item.fileSizeText, item.fileSizeBytes) }}
        </div>
        <div class="img-meta">{{ formatSizeText(item.width || 0, item.height || 0) }}</div>
        <div class="img-status">{{ item.errorText }}</div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
interface UiImageItem {
  thumb: string;
  original: string;
  width: number;
  height: number;
  fileSizeText: string;
  fileSizeBytes: number;
  format: string;
  id: string;
  selected: boolean;
  status: 'pending' | 'downloading' | 'success' | 'failed';
  thumbReady: boolean;
  progress: number;
  indeterminateStep: number;
  thumbSrc: string;
  thumbCandidates: string[];
  thumbIndex: number;
  errorText: string;
  visible: boolean;
  objectUrl?: string;
}

const props = defineProps<{
  visibleItems: UiImageItem[];
  setItemRef: (id: string, el: HTMLDivElement | null) => void;
  onThumbLoad: (item: UiImageItem, event: Event) => void;
  onThumbError: (item: UiImageItem) => void;
  formatFileSizeText: (text: string, bytes: number) => string;
  formatSizeText: (w: number, h: number) => string;
}>();

const emit = defineEmits<{
  toggleItem: [item: UiImageItem, event: Event];
}>();

function onItemClick(item: UiImageItem, event: Event): void {
  emit('toggleItem', item, event);
}

const THUMB_BASE_LONG_EDGE = 220;

function thumbStyle(item: UiImageItem) {
  if (item.width > 0 && item.height > 0) {
    const scale = THUMB_BASE_LONG_EDGE / Math.max(item.width, item.height);
    const baseWidth = Math.max(24, Math.round(item.width * scale));
    const baseHeight = Math.max(24, Math.round(item.height * scale));
    return {
      aspectRatio: `${item.width} / ${item.height}`,
      width: `min(calc(${baseWidth}px * var(--thumb-scale)), 92vw)`,
      height: `min(calc(${baseHeight}px * var(--thumb-scale)), 72vh)`,
    };
  }
  return {
    aspectRatio: '1 / 1',
    width: 'clamp(120px, calc(220px * var(--thumb-scale)), 92vw)',
  };
}

function itemStyle(item: UiImageItem) {
  if (item.status === 'success') {
    return { borderColor: '#8dbf99' };
  }
  return {};
}
</script>
