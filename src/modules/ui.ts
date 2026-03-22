// @ts-nocheck: Vue adapter bridges existing download manager API to refactored SFC UI.
import { createApp } from 'vue';
import ImageDownloaderPanel from '../ui/ImageDownloaderPanel.vue';

type PanelExposed = {
  toggle: () => void;
  close: () => void;
  render: () => void;
  getAllItems: () => HTMLElement[];
  getSelectedItems: () => HTMLElement[];
  getDownloadRateLimit: () => number;
  getRandomDelayMaxSeconds: () => number;
  getDownloadTimeoutSeconds: () => number;
  updateProgress: (finished: number, total: number, meta?: unknown) => void;
  clearDownloadStatusText: () => void;
  updateItemProgress: (
    item: HTMLElement,
    loaded: number,
    total: number,
    lengthComputable: boolean,
  ) => void;
  markItemDownloading: (item: HTMLElement) => void;
  markItemSuccess: (item: HTMLElement) => void;
  markItemFailed: (item: HTMLElement, isFinal?: boolean) => void;
  resetItemForDownload: (item: HTMLElement) => void;
};

export class ImageDownloaderUI {
  downloadHandler = null;
  app = null;
  vm = null;
  host = null;

  setDownloadHandler(handler) {
    this.downloadHandler = handler;
  }

  init() {
    if (this.host) return;

    const host = document.createElement('div');
    host.id = 'img-root';
    document.body.appendChild(host);

    const app = createApp(ImageDownloaderPanel, {
      onDownload: async () => {
        if (this.downloadHandler) {
          await this.downloadHandler();
        }
      },
    });

    const vm = app.mount(host);
    this.host = host;
    this.app = app;
    this.vm = vm as PanelExposed;
  }

  ensureVm(): PanelExposed {
    if (!this.vm) {
      throw new Error('ImageDownloaderUI has not been initialized.');
    }
    return this.vm;
  }

  toggle() {
    this.ensureVm().toggle();
  }

  close() {
    this.ensureVm().close();
  }

  getAllItems() {
    return this.ensureVm().getAllItems();
  }

  getSelectedItems() {
    return this.ensureVm().getSelectedItems();
  }

  getDownloadRateLimit() {
    return this.ensureVm().getDownloadRateLimit();
  }

  getRandomDelayMaxSeconds() {
    return this.ensureVm().getRandomDelayMaxSeconds();
  }

  getDownloadTimeoutSeconds() {
    return this.ensureVm().getDownloadTimeoutSeconds();
  }

  updateProgress(finished, total, meta = null) {
    this.ensureVm().updateProgress(finished, total, meta);
  }

  clearDownloadStatusText() {
    this.ensureVm().clearDownloadStatusText();
  }

  updateItemProgress(item, loaded, total, lengthComputable) {
    this.ensureVm().updateItemProgress(item, loaded, total, lengthComputable);
  }

  markItemDownloading(item) {
    this.ensureVm().markItemDownloading(item);
  }

  markItemSuccess(item) {
    this.ensureVm().markItemSuccess(item);
  }

  markItemFailed(item, isFinal = false) {
    this.ensureVm().markItemFailed(item, isFinal);
  }

  resetItemForDownload(item) {
    this.ensureVm().resetItemForDownload(item);
  }
}
