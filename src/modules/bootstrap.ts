import { DownloadManager } from './download-manager.ts';
import { ImageDownloaderUI } from './ui.ts';
import { checkZipJsAvailability } from './zip.ts';

export function bootstrap(): void {
  void checkZipJsAvailability();

  const ui = new ImageDownloaderUI();
  const manager = new DownloadManager(ui);
  ui.setDownloadHandler(() => manager.downloadSelected());
  ui.init();
}
