import { computed, nextTick, reactive, ref } from 'vue';
import {
  DOWNLOAD_TIMEOUT_DEFAULT_SECONDS,
  FILTER_DEFAULT_MAX,
  FILTER_DEFAULT_MIN,
  FILTER_RANGE_MIN_GAP,
  THUMB_INNER_GAP_REM,
  ZIP_LOG_TAG,
} from '../modules/constants.ts';
import { ImageCollector, warmupLazyThumbnails } from '../modules/image.ts';
import { fetchImageBlob } from '../modules/network.ts';
import { Utils } from '../modules/utils.ts';
import type { ImageItem } from '../modules/types.ts';

type ItemStatus = 'pending' | 'downloading' | 'success' | 'failed';

interface UiImageItem extends ImageItem {
  id: string;
  selected: boolean;
  status: ItemStatus;
  thumbReady: boolean;
  progress: number;
  indeterminateStep: number;
  errorText: string;
  visible: boolean;
  thumbSrc: string;
  thumbCandidates: string[];
  thumbIndex: number;
  objectUrl?: string;
}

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

export function useImageDownloaderUi() {
  const panelVisible = ref(false);
  const hasRendered = ref(false);

  const thumbnailScale = ref(100);
  const downloadRateLimit = ref(20);
  const randomDelayMaxSeconds = ref(10);
  const downloadTimeoutSeconds = ref(DOWNLOAD_TIMEOUT_DEFAULT_SECONDS);

  const downloadStatusText = ref('');
  const statusText = ref('等待打开');
  const images = reactive<UiImageItem[]>([]);
  const itemElementMap = new Map<string, HTMLDivElement>();
  const itemIdByElement = new WeakMap<Element, string>();

  const filter = reactive<FilterState>({
    widthMin: FILTER_DEFAULT_MIN,
    widthMax: FILTER_DEFAULT_MAX,
    widthLow: FILTER_DEFAULT_MIN,
    widthHigh: FILTER_DEFAULT_MAX,
    heightMin: FILTER_DEFAULT_MIN,
    heightMax: FILTER_DEFAULT_MAX,
    heightLow: FILTER_DEFAULT_MIN,
    heightHigh: FILTER_DEFAULT_MAX,
  });

  const shellStyle = computed(() => ({
    '--thumb-scale': String(thumbnailScale.value / 100),
    '--thumb-inner-gap': `${THUMB_INNER_GAP_REM}rem`,
  }));

  const visibleItems = computed(() => images.filter((item) => item.visible));
  const selectedVisibleCount = computed(() =>
    visibleItems.value.filter((item) => item.selected).length
  );
  const loadedVisibleCount = computed(() =>
    visibleItems.value.filter((item) => item.thumbReady).length
  );
  const preloadDoneAll = computed(() => images.every((item) => item.thumbReady));
  const filterInteractive = computed(() => hasRendered.value && preloadDoneAll.value);

  const filterSummary = computed(() =>
    `显示 ${visibleItems.value.length} / ${images.length}，已选 ${selectedVisibleCount.value}，宽度 ${filter.widthLow}-${filter.widthHigh}px，高度 ${filter.heightLow}-${filter.heightHigh}px`
  );

  const progressTiles = computed(() =>
    visibleItems.value.map((item) => ({
      id: item.id,
      state: !item.selected
        ? 'unselected'
        : !item.thumbReady
        ? 'loading'
        : item.status === 'success'
        ? 'success'
        : item.status === 'failed'
        ? 'failed'
        : 'pending',
    }))
  );

  function formatSizeText(width: number, height: number): string {
    if (width > 0 && height > 0) return `${width} x ${height}`;
    return '尺寸未知';
  }

  function formatFileSizeText(fileSizeText: string, fileSizeBytes: number): string {
    if (fileSizeText) return fileSizeText;
    if (fileSizeBytes > 0) return Utils.formatMB(fileSizeBytes);
    return '大小未知';
  }

  function updateGlobalStatus(text: string): void {
    statusText.value = text;
  }

  function refreshStatusText(): void {
    const preloadText = preloadDoneAll.value
      ? `已加载 ${loadedVisibleCount.value}/${visibleItems.value.length}`
      : `预加载中 ${loadedVisibleCount.value}/${visibleItems.value.length}`;
    const defaultText = `${preloadText} | 已选择 ${selectedVisibleCount.value}`;
    updateGlobalStatus(downloadStatusText.value || defaultText);
  }

  function getDimensionStats(rawItems: ImageItem[]) {
    const widths = rawItems.map((x) => x.width || 0).filter((n) => n > 0);
    const heights = rawItems.map((x) => x.height || 0).filter((n) => n > 0);
    return {
      widthMin: FILTER_DEFAULT_MIN,
      widthMax: widths.length ? Math.max(...widths) : FILTER_DEFAULT_MAX,
      heightMin: FILTER_DEFAULT_MIN,
      heightMax: heights.length ? Math.max(...heights) : FILTER_DEFAULT_MAX,
    };
  }

  function normalizeRangePair(
    low: number,
    high: number,
    min: number,
    max: number,
    gap: number,
  ): { low: number; high: number } {
    if (max - min < gap) {
      return { low: min, high: max };
    }

    const normalizedLow = Utils.clamp(low, min, max - gap);
    const normalizedHigh = Utils.clamp(high, normalizedLow + gap, max);
    return { low: normalizedLow, high: normalizedHigh };
  }

  function syncFilterState(rawItems: ImageItem[], keepSelection = true): void {
    const stats = getDimensionStats(rawItems);
    const prev = {
      widthLow: filter.widthLow,
      widthHigh: filter.widthHigh,
      heightLow: filter.heightLow,
      heightHigh: filter.heightHigh,
    };

    filter.widthMin = stats.widthMin;
    filter.widthMax = stats.widthMax;
    filter.heightMin = stats.heightMin;
    filter.heightMax = stats.heightMax;

    if (!keepSelection) {
      filter.widthLow = stats.widthMin;
      filter.widthHigh = stats.widthMax;
      filter.heightLow = stats.heightMin;
      filter.heightHigh = stats.heightMax;
      return;
    }

    const widthPair = normalizeRangePair(
      prev.widthLow,
      prev.widthHigh,
      filter.widthMin,
      filter.widthMax,
      FILTER_RANGE_MIN_GAP,
    );
    filter.widthLow = widthPair.low;
    filter.widthHigh = widthPair.high;

    const heightPair = normalizeRangePair(
      prev.heightLow,
      prev.heightHigh,
      filter.heightMin,
      filter.heightMax,
      FILTER_RANGE_MIN_GAP,
    );
    filter.heightLow = heightPair.low;
    filter.heightHigh = heightPair.high;
  }

  function resolveVisible(item: UiImageItem): boolean {
    const width = item.width || 0;
    const height = item.height || 0;
    if (width <= 0 || height <= 0) return true;
    return width >= filter.widthLow && width <= filter.widthHigh &&
      height >= filter.heightLow && height <= filter.heightHigh;
  }

  function applyFilters(): void {
    images.forEach((item) => {
      item.visible = resolveVisible(item);
      if (!item.visible && item.selected) {
        item.selected = false;
      }
    });
    refreshStatusText();
  }

  function updateImageSelected(item: { selected: boolean }, selected: boolean): void {
    item.selected = selected;
    refreshStatusText();
  }

  function resetData(): void {
    images.forEach((item) => {
      if (item.objectUrl) {
        URL.revokeObjectURL(item.objectUrl);
        item.objectUrl = undefined;
      }
    });
    images.splice(0, images.length);
    itemElementMap.clear();
    downloadStatusText.value = '';
  }

  function setItemRef(id: string, el: HTMLDivElement | null): void {
    if (!el) {
      itemElementMap.delete(id);
      return;
    }
    itemElementMap.set(id, el);
    itemIdByElement.set(el, id);
  }

  function getItemByElement(el: Element): UiImageItem | null {
    const root = el.closest('.img-item');
    if (!root) return null;
    const id = itemIdByElement.get(root) || (root as HTMLElement).dataset.itemId;
    if (!id) return null;
    return images.find((x) => x.id === id) || null;
  }

  async function tryNextThumb(item: UiImageItem): Promise<void> {
    item.thumbIndex += 1;
    if (item.thumbIndex < item.thumbCandidates.length) {
      item.thumbSrc = item.thumbCandidates[item.thumbIndex];
      console.warn(`${ZIP_LOG_TAG} Thumbnail fallback used: ${item.thumbSrc}`);
      return;
    }

    if (!item.thumb) {
      item.errorText = '预览不可用';
      item.thumbReady = true;
      if (item.objectUrl) {
        URL.revokeObjectURL(item.objectUrl);
        item.objectUrl = undefined;
      }
      refreshStatusText();
      return;
    }

    try {
      const blob = await fetchImageBlob(item.thumb, 10000);
      if (item.objectUrl) URL.revokeObjectURL(item.objectUrl);
      item.objectUrl = URL.createObjectURL(blob);
      item.thumbSrc = item.objectUrl;
      console.warn(`${ZIP_LOG_TAG} Thumbnail blob preview fallback used.`);
    } catch (err) {
      const e = err as Error;
      console.warn(`${ZIP_LOG_TAG} Thumbnail fetch failed for ${item.thumb}: ${e.message}`);
      if (item.objectUrl) {
        URL.revokeObjectURL(item.objectUrl);
        item.objectUrl = undefined;
      }
      item.thumbReady = true;
      refreshStatusText();
    }
  }

  function onThumbLoad(item: UiImageItem, event: Event): void {
    const img = event.target as HTMLImageElement;
    const w = img.naturalWidth || 0;
    const h = img.naturalHeight || 0;
    if (w < 2 || h < 2) {
      void tryNextThumb(item);
      return;
    }

    let dimensionsUpdated = false;
    if ((item.width || 0) <= 0 && w > 0) {
      item.width = w;
      dimensionsUpdated = true;
    }
    if ((item.height || 0) <= 0 && h > 0) {
      item.height = h;
      dimensionsUpdated = true;
    }

    if (!filterInteractive.value && dimensionsUpdated) {
      syncFilterState(images, false);
      applyFilters();
    }

    item.thumbReady = true;
    refreshStatusText();
  }

  function onThumbError(item: UiImageItem): void {
    void tryNextThumb(item);
  }

  function normalizeSliderInput(
    dim: 'width' | 'height',
    kind: 'low' | 'high',
    value: number,
  ): void {
    const min = filter[`${dim}Min` as const];
    const max = filter[`${dim}Max` as const];
    const gap = FILTER_RANGE_MIN_GAP;

    if (max - min < gap) {
      filter[`${dim}Low` as const] = min;
      filter[`${dim}High` as const] = max;
      applyFilters();
      return;
    }

    if (kind === 'low') {
      filter[`${dim}Low` as const] = Utils.clamp(
        value,
        min,
        filter[`${dim}High` as const] - gap,
      );
    } else {
      filter[`${dim}High` as const] = Utils.clamp(
        value,
        filter[`${dim}Low` as const] + gap,
        max,
      );
    }
    applyFilters();
  }

  function selectVisibleItems(selected: boolean): void {
    visibleItems.value.forEach((item) => {
      item.selected = selected;
    });
    refreshStatusText();
  }

  function invertVisibleItems(): void {
    visibleItems.value.forEach((item) => {
      item.selected = !item.selected;
    });
    refreshStatusText();
  }

  function render(): void {
    warmupLazyThumbnails();
    const raw = ImageCollector.collect();
    syncFilterState(raw, false);
    resetData();

    raw.forEach((item, index) => {
      const thumbCandidates = Utils.uniqBy([item.thumb].filter(Boolean), (x) => x);
      images.push({
        ...item,
        id: `${Date.now()}-${index}`,
        selected: true,
        status: 'pending',
        thumbReady: thumbCandidates.length === 0,
        progress: 0,
        indeterminateStep: 0,
        errorText: thumbCandidates.length === 0 ? '预览不可用' : '下载失败，点击重试',
        visible: true,
        thumbSrc: thumbCandidates[0] || '',
        thumbCandidates,
        thumbIndex: 0,
      });
    });

    applyFilters();
    hasRendered.value = true;
    refreshStatusText();
    void nextTick(() => {
      images.forEach((item) => {
        const el = itemElementMap.get(item.id);
        if (el) itemIdByElement.set(el, item.id);
      });
    });
  }

  function toggle(): void {
    if (panelVisible.value) {
      panelVisible.value = false;
      return;
    }
    if (!hasRendered.value) render();
    panelVisible.value = true;
  }

  function close(): void {
    resetData();
    hasRendered.value = false;
    panelVisible.value = false;
  }

  function getAllItems(): HTMLDivElement[] {
    return images.map((item) => itemElementMap.get(item.id)).filter(Boolean) as HTMLDivElement[];
  }

  function getSelectedItems(): HTMLDivElement[] {
    return images
      .filter((item) => item.selected)
      .map((item) => itemElementMap.get(item.id))
      .filter(Boolean) as HTMLDivElement[];
  }

  function getDownloadRateLimit(): number {
    downloadRateLimit.value = Utils.clamp(Utils.toInt(downloadRateLimit.value, 20), 1, 60);
    return downloadRateLimit.value;
  }

  function getRandomDelayMaxSeconds(): number {
    randomDelayMaxSeconds.value = Utils.clamp(Utils.toInt(randomDelayMaxSeconds.value, 10), 0, 20);
    return randomDelayMaxSeconds.value;
  }

  function getDownloadTimeoutSeconds(): number {
    downloadTimeoutSeconds.value = Utils.clamp(
      Utils.toInt(downloadTimeoutSeconds.value, 60),
      10,
      600,
    );
    return downloadTimeoutSeconds.value;
  }

  function updateProgress(
    finished: number,
    total: number,
    meta: { queueSize?: number; rateLimit?: number } = {},
  ): void {
    const queueSize = Utils.toInt(meta?.queueSize, 0);
    const rateLimit = Utils.toInt(meta?.rateLimit, 0);
    const etaSeconds = rateLimit > 0 ? (queueSize / rateLimit) * 60 : 0;
    const sec = Math.max(0, Math.ceil(etaSeconds));
    const min = Math.floor(sec / 60);
    const rest = sec % 60;
    const etaText = min <= 0 ? `${rest}秒` : rest === 0 ? `${min}分` : `${min}分${rest}秒`;
    const queueText = rateLimit > 0 ? ` | 队列 ${queueSize} | 预计等待 ${etaText}` : '';
    downloadStatusText.value = `下载中 ${finished}/${total}${queueText}`;
    refreshStatusText();
  }

  function clearDownloadStatusText(): void {
    downloadStatusText.value = '';
    refreshStatusText();
  }

  function setStatus(itemEl: Element, status: ItemStatus): UiImageItem | null {
    const item = getItemByElement(itemEl);
    if (!item) return null;
    item.status = status;
    return item;
  }

  function updateItemProgress(
    itemEl: Element,
    loaded: number,
    total: number,
    lengthComputable: boolean,
  ): void {
    const item = getItemByElement(itemEl);
    if (!item) return;

    if (lengthComputable && total > 0) {
      item.progress = Math.min(1, loaded / total);
    } else {
      item.indeterminateStep += 1;
      item.progress = Math.min(0.9, Math.max(item.progress, (item.indeterminateStep % 18) / 20));
    }
    refreshStatusText();
  }

  function markItemDownloading(itemEl: Element): void {
    const item = setStatus(itemEl, 'downloading');
    if (!item) return;
    item.errorText = '下载中...';
  }

  function markItemSuccess(itemEl: Element): void {
    const item = setStatus(itemEl, 'success');
    if (!item) return;
    item.progress = 1;
    item.errorText = '下载成功';
  }

  function markItemFailed(itemEl: Element, isFinal = false): void {
    const item = setStatus(itemEl, 'failed');
    if (!item) return;
    item.progress = 1;
    item.errorText = isFinal ? '下载失败，已达最大重试次数' : '下载失败，队列重试中';
  }

  function resetItemForDownload(itemEl: Element): void {
    const item = setStatus(itemEl, 'pending');
    if (!item) return;
    item.progress = 0;
    item.indeterminateStep = 0;
    item.errorText = '等待下载';
  }

  return {
    panelVisible,
    hasRendered,
    shellStyle,
    filter,
    images,
    visibleItems,
    selectedVisibleCount,
    loadedVisibleCount,
    preloadDoneAll,
    filterInteractive,
    filterSummary,
    progressTiles,
    statusText,
    thumbnailScale,
    downloadRateLimit,
    randomDelayMaxSeconds,
    downloadTimeoutSeconds,
    formatSizeText,
    formatFileSizeText,
    setItemRef,
    onThumbLoad,
    onThumbError,
    normalizeSliderInput,
    selectVisibleItems,
    invertVisibleItems,
    updateImageSelected,
    toggle,
    close,
    render,
    applyFilters,
    getAllItems,
    getSelectedItems,
    getDownloadRateLimit,
    getRandomDelayMaxSeconds,
    getDownloadTimeoutSeconds,
    updateProgress,
    clearDownloadStatusText,
    updateItemProgress,
    markItemDownloading,
    markItemSuccess,
    markItemFailed,
    resetItemForDownload,
  };
}
