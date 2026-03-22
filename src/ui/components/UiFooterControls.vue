<template>
  <div id="img-footer">
    <div id="img-footer-left">
      <div id="img-preload-status">{{ statusText }}</div>
      <div class="img-progress-grid">
        <div
          v-for="tile in progressTiles"
          :key="`footer-${tile.id}`"
          class="img-progress-tile"
          :data-state="tile.state"
        >
        </div>
      </div>
    </div>

    <div id="img-footer-right">
      <label class="download-rate-wrap">
        每分钟下载次数
        <input
          type="number"
          min="1"
          max="60"
          step="1"
          :value="downloadRateLimit"
          @input="onDownloadRateLimitInput"
        />
      </label>
      <label class="download-rate-wrap">
        每次随机间隔上限 (秒)
        <input
          type="number"
          min="0"
          max="20"
          step="1"
          :value="randomDelayMaxSeconds"
          @input="onRandomDelayMaxSecondsInput"
        />
      </label>
      <label class="download-rate-wrap">
        单图超时 (秒)
        <input
          type="number"
          min="10"
          max="600"
          step="1"
          :value="downloadTimeoutSeconds"
          @input="onDownloadTimeoutSecondsInput"
        />
      </label>
      <button type="button" :disabled="!preloadDoneAll" @click="$emit('download')">全部下载</button>
    </div>
  </div>
</template>

<script setup lang="ts">
interface ProgressTile {
  id: string;
  state: string;
}

const props = defineProps<{
  statusText: string;
  progressTiles: ProgressTile[];
  downloadRateLimit: number;
  randomDelayMaxSeconds: number;
  downloadTimeoutSeconds: number;
  preloadDoneAll: boolean;
}>();

const emit = defineEmits<{
  download: [];
  downloadRateLimitChange: [value: number];
  randomDelayMaxSecondsChange: [value: number];
  downloadTimeoutSecondsChange: [value: number];
}>();

function onDownloadRateLimitInput(event: Event): void {
  const input = event.target as HTMLInputElement;
  emit('downloadRateLimitChange', Number(input.value));
}

function onRandomDelayMaxSecondsInput(event: Event): void {
  const input = event.target as HTMLInputElement;
  emit('randomDelayMaxSecondsChange', Number(input.value));
}

function onDownloadTimeoutSecondsInput(event: Event): void {
  const input = event.target as HTMLInputElement;
  emit('downloadTimeoutSecondsChange', Number(input.value));
}
</script>
