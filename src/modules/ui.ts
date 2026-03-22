import { createApp } from 'vue';
import type { App } from 'vue';
import ImageDownloaderPanel from '../ui/ImageDownloaderPanel.vue';
import type { DownloadProgressMeta } from './types.ts';

type PanelExposed = {
  toggle: () => void;
  close: () => void;
  render: () => void;
  getAllItems: () => HTMLElement[];
  getSelectedItems: () => HTMLElement[];
  getDownloadRateLimit: () => number;
  getRandomDelayMaxSeconds: () => number;
  getDownloadTimeoutSeconds: () => number;
  updateProgress: (finished: number, total: number, meta?: DownloadProgressMeta) => void;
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

type DownloadHandler = () => Promise<void> | void;

export class ImageDownloaderUI {
  downloadHandler: DownloadHandler | null = null;
  app: App<Element> | null = null;
  vm: PanelExposed | null = null;
  host: HTMLDivElement | null = null;

  setDownloadHandler(handler: DownloadHandler): void {
    this.downloadHandler = handler;
  }

  init(): void {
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
    this.vm = vm as unknown as PanelExposed;
  }

  ensureVm(): PanelExposed {
    if (!this.vm) {
      throw new Error('ImageDownloaderUI has not been initialized.');
    }
    return this.vm;
  }

  toggle(): void {
    this.ensureVm().toggle();
  }

  close(): void {
    this.ensureVm().close();
  }

  getAllItems(): HTMLElement[] {
    return this.ensureVm().getAllItems();
  }

  getSelectedItems(): HTMLElement[] {
    return this.ensureVm().getSelectedItems();
  }

  getDownloadRateLimit(): number {
    return this.ensureVm().getDownloadRateLimit();
  }

  getRandomDelayMaxSeconds(): number {
    return this.ensureVm().getRandomDelayMaxSeconds();
  }

  getDownloadTimeoutSeconds(): number {
    return this.ensureVm().getDownloadTimeoutSeconds();
  }

  updateProgress(finished: number, total: number, meta?: DownloadProgressMeta): void {
    this.ensureVm().updateProgress(finished, total, meta);
  }

  clearDownloadStatusText(): void {
    this.ensureVm().clearDownloadStatusText();
  }

  updateItemProgress(
    item: HTMLElement,
    loaded: number,
    total: number,
    lengthComputable: boolean,
  ): void {
    this.ensureVm().updateItemProgress(item, loaded, total, lengthComputable);
  }

  markItemDownloading(item: HTMLElement): void {
    this.ensureVm().markItemDownloading(item);
  }

  markItemSuccess(item: HTMLElement): void {
    this.ensureVm().markItemSuccess(item);
  }

  markItemFailed(item: HTMLElement, isFinal = false): void {
    this.ensureVm().markItemFailed(item, isFinal);
  }

  resetItemForDownload(item: HTMLElement): void {
    this.ensureVm().resetItemForDownload(item);
  }
}
