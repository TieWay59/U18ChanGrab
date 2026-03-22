import {
  DOWNLOAD_MAX_RETRIES_DEFAULT,
  DOWNLOAD_TIMEOUT_DEFAULT_SECONDS,
  P_THROTTLE_MODULE_URL,
  P_THROTTLE_RESOURCE_KEY,
  ZIP_LOG_TAG,
} from './constants.ts';
import { GM_getResourceText } from './gm.ts';
import { createDownloadTask } from './network.ts';
import type { DownloadedFile } from './types.ts';
import type { ImageDownloaderUI } from './ui.ts';
import { Utils } from './utils.ts';
import { checkZipJsAvailability, generateZipAndDownload, prepareZipOutputTarget } from './zip.ts';

type ThrottleOptions = {
  limit: number;
  interval: number;
  strict: boolean;
  onDelay?: () => void;
};

type ThrottleFn = (
  item: HTMLElement,
  filename: string,
  timeoutMs: number,
) => Promise<DownloadedFile>;

type ThrottleFactory = (options: ThrottleOptions) => (fn: ThrottleFn) => ThrottleFn;

type QueueJob = {
  item: HTMLElement;
  filename: string;
  attempts: number;
  done: boolean;
};

type BatchResult = {
  success: number;
  failed: number;
  downloadedFiles: DownloadedFile[];
  totalAttempts: number;
};

export class DownloadManager {
  ui: ImageDownloaderUI;
  throttleFactory: ThrottleFactory | null;
  throttledDownload: ThrottleFn | null;
  throttledDownloadLimit: number;
  throttledRandomDelayMaxSeconds: number;
  maxRetryCount: number;

  constructor(ui: ImageDownloaderUI) {
    this.ui = ui;
    this.throttleFactory = null;
    this.throttledDownload = null;
    this.throttledDownloadLimit = 0;
    this.throttledRandomDelayMaxSeconds = -1;
    this.maxRetryCount = DOWNLOAD_MAX_RETRIES_DEFAULT;
  }

  async loadThrottleFactoryFromResource(): Promise<ThrottleFactory | null> {
    if (typeof GM_getResourceText !== 'function') return null;
    const esmCode = GM_getResourceText(P_THROTTLE_RESOURCE_KEY);
    if (!esmCode || typeof esmCode !== 'string') return null;

    const blob = new Blob([esmCode], { type: 'text/javascript' });
    const blobUrl = URL.createObjectURL(blob);
    try {
      const mod = await import(blobUrl);
      const factory = (mod as Record<string, unknown>).default ?? mod;
      return typeof factory === 'function' ? factory : null;
    } finally {
      URL.revokeObjectURL(blobUrl);
    }
  }

  async loadThrottleFactory(): Promise<ThrottleFactory> {
    if (this.throttleFactory) return this.throttleFactory;

    let factory: unknown = typeof (globalThis as Record<string, unknown>).pThrottle === 'function'
      ? (globalThis as Record<string, unknown>).pThrottle
      : null;

    if (!factory) {
      try {
        const mod = await import('p-throttle');
        const fromLocal = (mod as Record<string, unknown>).default ?? mod;
        if (typeof fromLocal === 'function') {
          factory = fromLocal;
        }
      } catch (err) {
        const e = err as Error;
        console.warn(`${ZIP_LOG_TAG} Failed to import local p-throttle package: ${e.message}`);
      }
    }

    if (!factory) {
      factory = await this.loadThrottleFactoryFromResource();
    }

    if (!factory) {
      const mod = await import(P_THROTTLE_MODULE_URL);
      factory = (mod as Record<string, unknown>).default ?? mod;
    }

    if (typeof factory !== 'function') {
      throw new Error('p-throttle factory is not available');
    }
    this.throttleFactory = factory as ThrottleFactory;
    return this.throttleFactory;
  }

  async ensureThrottledDownload(
    limitPerMinute: number,
    randomDelayMaxSeconds: number,
  ): Promise<ThrottleFn> {
    const limit = Utils.clamp(Utils.toInt(limitPerMinute, 20), 1, 60);
    const randomMax = Utils.clamp(Utils.toInt(randomDelayMaxSeconds, 10), 0, 20);
    if (
      this.throttledDownload &&
      this.throttledDownloadLimit === limit &&
      this.throttledRandomDelayMaxSeconds === randomMax
    ) {
      return this.throttledDownload;
    }
    const factory = await this.loadThrottleFactory();
    const throttle = factory({
      limit,
      interval: 60_000,
      strict: true,
      onDelay: () => {
        console.info(`${ZIP_LOG_TAG} Download request delayed by throttle (limit=${limit}/min).`);
      },
    });
    this.throttledDownload = throttle(async (item, filename, timeoutMs) => {
      try {
        return await this.downloadOne(item, filename, timeoutMs);
      } finally {
        if (randomMax > 0) {
          const waitMs = Math.floor(Math.random() * (randomMax * 1000 + 1));
          await new Promise((resolve) => setTimeout(resolve, waitMs));
        }
      }
    });
    this.throttledDownloadLimit = limit;
    this.throttledRandomDelayMaxSeconds = randomMax;
    return this.throttledDownload;
  }

  async runRateLimitedBatch(items: HTMLElement[], prefix: string): Promise<BatchResult> {
    const limitPerMinute = this.ui.getDownloadRateLimit();
    const randomDelayMaxSeconds = this.ui.getRandomDelayMaxSeconds();
    const timeoutSeconds = this.ui.getDownloadTimeoutSeconds();
    const timeoutMs = timeoutSeconds * 1000;
    const throttledDownload = await this.ensureThrottledDownload(
      limitPerMinute,
      randomDelayMaxSeconds,
    );
    console.info(
      `${ZIP_LOG_TAG} Rate limit enabled: ${limitPerMinute} download starts per minute, random delay=0-${randomDelayMaxSeconds}s, timeout=${timeoutSeconds}s.`,
    );

    let completed = 0;
    let success = 0;
    const total = items.length;
    const downloadedFiles: DownloadedFile[] = [];
    let totalAttempts = 0;

    const queue: QueueJob[] = items.map((item, i) => ({
      item,
      filename: this.resolveFileName(item.dataset.original ?? '', i, prefix),
      attempts: 0,
      done: false,
    }));

    let inFlight = 0;
    const workerCount = Math.max(1, Math.min(3, total));

    this.ui.updateProgress(0, total, {
      queueSize: queue.length,
      rateLimit: limitPerMinute,
    });

    const workers = new Array(workerCount).fill(0).map(async () => {
      while (completed < total) {
        const job = queue.shift();
        if (!job) {
          await new Promise((resolve) => setTimeout(resolve, 120));
          continue;
        }
        if (job.done) continue;

        job.attempts += 1;
        totalAttempts += 1;
        inFlight += 1;

        try {
          const file = await throttledDownload(job.item, job.filename, timeoutMs);
          if (job.done) continue;
          job.done = true;
          downloadedFiles.push(file);
          this.ui.markItemSuccess(job.item);
          completed++;
          success++;
        } catch {
          if (!job.done) {
            if (job.attempts >= this.maxRetryCount) {
              job.done = true;
              completed++;
              this.ui.markItemFailed(job.item, true);
            } else {
              this.ui.markItemFailed(job.item, false);
              queue.push(job);
            }
          }
        } finally {
          inFlight = Math.max(0, inFlight - 1);
          this.ui.updateProgress(completed, total, {
            queueSize: queue.length + inFlight,
            rateLimit: limitPerMinute,
          });
        }
      }
    });

    try {
      await Promise.all(workers);
      return {
        success,
        failed: total - success,
        downloadedFiles,
        totalAttempts,
      };
    } finally {
      this.ui.clearDownloadStatusText();
    }
  }

  saveBlob(blob: Blob, filename: string): void {
    console.info(`${ZIP_LOG_TAG} saveBlob: ${filename} (${Utils.formatMB(blob.size)})`);
    const blobUrl = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = blobUrl;
    a.download = filename;
    document.body.appendChild(a);
    try {
      a.click();
      const delayMs = blob.size > 50 * 1024 * 1024 ? 500 : 100;
      setTimeout(() => {
        URL.revokeObjectURL(blobUrl);
        console.info(`${ZIP_LOG_TAG} Blob URL revoked: ${filename}`);
      }, delayMs);
    } finally {
      a.remove();
    }
    console.info(`${ZIP_LOG_TAG} Download triggered: ${filename}`);
  }

  uniqueName(filename: string, seen: Set<string>): string {
    if (!seen.has(filename)) {
      seen.add(filename);
      return filename;
    }
    const dot = filename.lastIndexOf('.');
    const base = dot > 0 ? filename.slice(0, dot) : filename;
    const ext = dot > 0 ? filename.slice(dot) : '';
    let i = 1;
    let candidate = `${base}(${i})${ext}`;
    while (seen.has(candidate)) {
      i++;
      candidate = `${base}(${i})${ext}`;
    }
    seen.add(candidate);
    return candidate;
  }

  resolveFileName(url: string, index: number, prefix = 'image'): string {
    try {
      const parsed = new URL(url);
      const raw = parsed.pathname.split('/').pop() || '';
      const decoded = decodeURIComponent(raw);
      const sanitized = Utils.sanitizeFileName(decoded);
      if (sanitized) return sanitized;
    } catch {
      // ignore and use fallback below
    }
    return `${prefix}_${index + 1}${this.ext(url)}`;
  }

  async downloadOne(
    item: HTMLElement,
    filename: string,
    timeoutMs = DOWNLOAD_TIMEOUT_DEFAULT_SECONDS * 1000,
  ): Promise<DownloadedFile> {
    const originalUrl = item.dataset.original;
    if (!originalUrl) {
      throw new Error('missing original image url');
    }
    this.ui.markItemDownloading(item);
    const blob = await createDownloadTask(originalUrl, {
      timeoutMs,
      onProgress: ({ loaded, total, lengthComputable }) => {
        this.ui.updateItemProgress(item, loaded, total, lengthComputable);
      },
    })();
    this.ui.updateItemProgress(item, blob.size, blob.size, true);
    console.debug(`${ZIP_LOG_TAG} Downloaded: ${filename}`);
    return { blob, filename };
  }

  async downloadSelected(): Promise<void> {
    console.info(`${ZIP_LOG_TAG} Download started...`);

    if (!(await checkZipJsAvailability())) {
      alert('zip.js 未加载成功，无法打包 ZIP');
      return;
    }

    const allItems = this.ui.getAllItems();
    const preloadDone = allItems.filter((item) => item.dataset.thumbReady === 'true').length;
    if (allItems.length > 0 && preloadDone < allItems.length) {
      alert(`图片仍在预加载中（${preloadDone}/${allItems.length}），请稍后再开始下载`);
      return;
    }

    const items = this.ui.getSelectedItems();

    if (items.length === 0) {
      alert('没有选中图片');
      return;
    }

    let success = 0;
    const downloadedFiles: DownloadedFile[] = [];
    let totalAttempts = 0;

    items.forEach((item) => {
      this.ui.resetItemForDownload(item);
    });

    try {
      const result = await this.runRateLimitedBatch(items, 'image');
      success = result.success;
      totalAttempts = result.totalAttempts || result.success;
      downloadedFiles.push(...result.downloadedFiles);
    } catch (err) {
      console.error(`${ZIP_LOG_TAG} Failed to initialize p-throttle:`, err);
      alert('下载限流组件加载失败，请稍后重试');
      return;
    }

    if (downloadedFiles.length > 0) {
      const zipName = `images_${Date.now()}.zip`;
      const outputTarget = await prepareZipOutputTarget(zipName);
      if (!outputTarget) {
        alert('已取消保存位置选择，本次 ZIP 打包已中止');
        return;
      }
      console.info(`${ZIP_LOG_TAG} Output target mode: ${outputTarget.mode}`);
      await generateZipAndDownload(
        downloadedFiles,
        outputTarget,
        this.uniqueName.bind(this),
        this.saveBlob.bind(this),
      );
    }

    alert(`下载完成：成功 ${success}，总尝试 ${totalAttempts}`);
  }

  ext(url: string): string {
    const m = url.match(/\.(jpg|jpeg|png|webp|gif|bmp|avif|webm)(\?|$)/i);
    return m ? `.${m[1]}` : '.jpg';
  }
}
