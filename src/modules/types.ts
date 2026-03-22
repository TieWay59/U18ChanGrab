export interface ParsedSizeToken {
  bytes: number;
  normalized: string;
}

export interface ParsedImageMeta {
  width: number;
  height: number;
  ext: string;
  fileSizeText: string;
  fileSizeBytes: number;
}

export interface ImageItem {
  thumb: string;
  original: string;
  width: number;
  height: number;
  fileSizeText: string;
  fileSizeBytes: number;
  format: string;
}

export interface DownloadProgressMeta {
  queueSize?: number;
  rateLimit?: number;
}

export interface DownloadedFile {
  blob: Blob;
  filename: string;
}

export interface ZipEntryProgress {
  index: number;
  total: number;
  name: string;
  bytes: number;
}

export interface ZipOutputBlobTarget {
  mode: 'blob';
  zipName: string;
}

export interface ZipOutputFsTarget {
  mode: 'file-system-stream';
  zipName: string;
  handle: FileSystemFileHandle;
}

export type ZipOutputTarget = ZipOutputBlobTarget | ZipOutputFsTarget;

export interface ZipJsApi {
  ZipWriter: new (writer: unknown) => {
    add: (
      name: string,
      reader: unknown,
      options?: { level?: number },
    ) => Promise<void>;
    close: () => Promise<Blob | void>;
  };
  BlobWriter: new (mimeType: string) => unknown;
  BlobReader: new (blob: Blob) => unknown;
}
