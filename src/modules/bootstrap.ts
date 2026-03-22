import { DownloadManager } from './download-manager';
import { ImageDownloaderUI } from './ui';
import { checkZipJsAvailability } from './zip';

export function bootstrap(): void {
  void checkZipJsAvailability();

  const ui = new ImageDownloaderUI();
  const manager = new DownloadManager(ui);
  ui.setDownloadHandler(() => manager.downloadSelected());
  ui.init();
}
