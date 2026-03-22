<template>
  <UiTray
    :has-rendered="hasRendered"
    :panel-visible="panelVisible"
    :status-text="statusText"
    :progress-tiles="progressTiles"
    @toggle="ui.toggle"
  />

  <div
    id="img-panel"
    :style="{ display: panelVisible ? 'block' : 'none' }"
    @mousedown.self="ui.close"
  >
    <div id="img-shell" :style="shellStyle">
      <button id="img-shell-close" type="button" @click="ui.close">收缩</button>

      <UiFilterPanel
        :filter="filter"
        :thumbnail-scale="thumbnailScale"
        :filter-summary="filterSummary"
        :filter-interactive="filterInteractive"
        @range-input="onRangeInput"
        @thumbnail-scale-change="onThumbnailScaleChange"
        @select-visible="ui.selectVisibleItems(true)"
        @invert-visible="ui.invertVisibleItems()"
      />

      <UiImageGrid
        :visible-items="visibleItems"
        :set-item-ref="ui.setItemRef"
        :on-thumb-load="ui.onThumbLoad"
        :on-thumb-error="ui.onThumbError"
        :format-file-size-text="ui.formatFileSizeText"
        :format-size-text="ui.formatSizeText"
        @toggle-item="toggleItemSelection"
      />

      <UiFooterControls
        :status-text="statusText"
        :progress-tiles="progressTiles"
        :download-rate-limit="downloadRateLimit"
        :random-delay-max-seconds="randomDelayMaxSeconds"
        :download-timeout-seconds="downloadTimeoutSeconds"
        :preload-done-all="preloadDoneAll"
        @download="onDownload"
        @download-rate-limit-change="onDownloadRateLimitChange"
        @random-delay-max-seconds-change="onRandomDelayMaxSecondsChange"
        @download-timeout-seconds-change="onDownloadTimeoutSecondsChange"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
import { onMounted } from 'vue';
import { useImageDownloaderUi } from './useImageDownloaderUi.ts';
import UiFilterPanel from './components/UiFilterPanel.vue';
import UiFooterControls from './components/UiFooterControls.vue';
import UiImageGrid from './components/UiImageGrid.vue';
import UiTray from './components/UiTray.vue';

const props = defineProps<{
  onDownload: () => Promise<void> | void;
}>();

type UseImageDownloaderUi = ReturnType<typeof useImageDownloaderUi>;

const ui: UseImageDownloaderUi = useImageDownloaderUi();
const panelVisible = ui.panelVisible;
const hasRendered = ui.hasRendered;
const shellStyle = ui.shellStyle;
const filter = ui.filter;
const visibleItems = ui.visibleItems;
const progressTiles = ui.progressTiles;
const statusText = ui.statusText;
const filterSummary = ui.filterSummary;
const filterInteractive = ui.filterInteractive;
const thumbnailScale = ui.thumbnailScale;
const downloadRateLimit = ui.downloadRateLimit;
const randomDelayMaxSeconds = ui.randomDelayMaxSeconds;
const downloadTimeoutSeconds = ui.downloadTimeoutSeconds;
const preloadDoneAll = ui.preloadDoneAll;

function onDownload(): void {
  void props.onDownload?.();
}

function onRangeInput(dim: 'width' | 'height', kind: 'low' | 'high', value: number): void {
  ui.normalizeSliderInput(dim, kind, value);
}

function onThumbnailScaleChange(value: number): void {
  thumbnailScale.value = value;
}

function onDownloadRateLimitChange(value: number): void {
  downloadRateLimit.value = value;
}

function onRandomDelayMaxSecondsChange(value: number): void {
  randomDelayMaxSeconds.value = value;
}

function onDownloadTimeoutSecondsChange(value: number): void {
  downloadTimeoutSeconds.value = value;
}

function toggleItemSelection(item: { selected: boolean }, event: Event): void {
  const target = event.target as HTMLElement;
  if (target.closest('.img-status')) return;
  ui.updateImageSelected(item, !item.selected);
}

onMounted(() => {
  // Keep tray visible immediately after script loads.
  ui.close();
});

defineExpose({
  toggle: ui.toggle,
  close: ui.close,
  render: ui.render,
  getAllItems: ui.getAllItems,
  getSelectedItems: ui.getSelectedItems,
  getDownloadRateLimit: ui.getDownloadRateLimit,
  getRandomDelayMaxSeconds: ui.getRandomDelayMaxSeconds,
  getDownloadTimeoutSeconds: ui.getDownloadTimeoutSeconds,
  updateProgress: ui.updateProgress,
  clearDownloadStatusText: ui.clearDownloadStatusText,
  updateItemProgress: ui.updateItemProgress,
  markItemDownloading: ui.markItemDownloading,
  markItemSuccess: ui.markItemSuccess,
  markItemFailed: ui.markItemFailed,
  resetItemForDownload: ui.resetItemForDownload,
});
</script>

<style src="./image-downloader.css"></style>
