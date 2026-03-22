import { GM_xmlhttpRequest } from './gm.ts';
import { DOWNLOAD_TIMEOUT_DEFAULT_SECONDS } from './constants.ts';

interface ProgressPayload {
  loaded: number;
  total: number;
  lengthComputable: boolean;
}

interface DownloadTaskOptions {
  onProgress?: (payload: ProgressPayload) => void;
  timeoutMs?: number;
}

export function createDownloadTask(
  url: string,
  options: DownloadTaskOptions = {},
): () => Promise<Blob> {
  const { onProgress, timeoutMs = DOWNLOAD_TIMEOUT_DEFAULT_SECONDS * 1000 } = options;
  return () =>
    new Promise<Blob>((resolve, reject) => {
      GM_xmlhttpRequest({
        url,
        method: 'GET',
        responseType: 'blob',
        timeout: timeoutMs,
        onprogress: (event) => {
          onProgress?.({
            loaded: event?.loaded || 0,
            total: event?.total || 0,
            lengthComputable: !!event?.lengthComputable,
          });
        },
        onload: (res) => {
          if (res.status >= 200 && res.status < 300 && res.response) {
            resolve(res.response as Blob);
          } else {
            reject(new Error(`HTTP ${res.status}`));
          }
        },
        onerror: () => reject(new Error('network error')),
        ontimeout: () => reject(new Error('timeout')),
      });
    });
}

export async function fetchImageBlob(url: string, timeout = 12000): Promise<Blob> {
  return await new Promise<Blob>((resolve, reject) => {
    GM_xmlhttpRequest({
      url,
      method: 'GET',
      responseType: 'blob',
      timeout,
      onload: (res) => {
        if (res.status >= 200 && res.status < 300 && res.response) {
          resolve(res.response as Blob);
        } else {
          reject(new Error(`HTTP ${res.status}`));
        }
      },
      onerror: () => reject(new Error('preview fetch error')),
      ontimeout: () => reject(new Error('preview fetch timeout')),
    });
  });
}
