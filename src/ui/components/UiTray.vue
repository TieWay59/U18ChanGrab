<template>
  <div
    id="img-tray"
    :class="{ 'with-data': hasRendered }"
    :style="{ display: panelVisible ? 'none' : 'flex' }"
  >
    <button id="img-tray-toggle" type="button" @click="$emit('toggle')">原图下载</button>
    <div id="img-tray-status">{{ statusText }}</div>
    <div id="img-tray-grid" class="img-progress-grid">
      <div
        v-for="tile in progressTiles"
        :key="tile.id"
        class="img-progress-tile"
        :data-state="tile.state"
      >
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
interface ProgressTile {
  id: string;
  state: string;
}

defineProps<{
  hasRendered: boolean;
  panelVisible: boolean;
  statusText: string;
  progressTiles: ProgressTile[];
}>();

defineEmits<{
  toggle: [];
}>();
</script>
