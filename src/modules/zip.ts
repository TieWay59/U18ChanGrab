import { unsafeWindow } from './gm.ts';
import { ZIP_LOG_TAG, ZIP_MIME } from './constants.ts';
import type { DownloadedFile, ZipEntryProgress, ZipJsApi, ZipOutputTarget } from './types.ts';

const GLOBAL_SCOPE: Record<string, unknown> = typeof globalThis !== 'undefined'
  ? (globalThis as Record<string, unknown>)
  : typeof unsafeWindow !== 'undefined'
  ? (unsafeWindow as unknown as Record<string, unknown>)
  : typeof window !== 'undefined'
  ? (window as unknown as Record<string, unknown>)
  : typeof self !== 'undefined'
  ? (self as unknown as Record<string, unknown>)
  : {};

let LOCAL_ZIP_API: ZipJsApi | null = null;
let zipLoadPromise: Promise<ZipJsApi | null> | null = null;

function resolveZipApi(candidate: unknown): ZipJsApi | null {
  if (!candidate || typeof candidate !== 'object') return null;
  const maybe = candidate as Partial<ZipJsApi>;
  if (
    typeof maybe.ZipWriter === 'function' &&
    typeof maybe.BlobWriter === 'function' &&
    typeof maybe.BlobReader === 'function'
  ) {
    return maybe as ZipJsApi;
  }
  return null;
}

function getZipJs(): ZipJsApi | null {
  if (LOCAL_ZIP_API) return LOCAL_ZIP_API;
  const globalApi = resolveZipApi(GLOBAL_SCOPE.zip);
  if (globalApi) {
    return globalApi;
  }
  return null;
}

function ensureZipJsLoaded(): Promise<ZipJsApi | null> {
  const existing = getZipJs();
  if (existing) return Promise.resolve(existing);

  if (!zipLoadPromise) {
    zipLoadPromise = (async () => {
      try {
        const mod = await import('@zip.js/zip.js');
        const fromModule = resolveZipApi(mod) ||
          resolveZipApi((mod as Record<string, unknown>).default) ||
          resolveZipApi((mod as Record<string, unknown>).zip);
        if (fromModule) {
          LOCAL_ZIP_API = fromModule;
          return fromModule;
        }
      } catch (err) {
        const e = err as Error;
        console.warn(`${ZIP_LOG_TAG} Failed to import local zip.js package: ${e.message}`);
      }

      const fallback = getZipJs();
      if (fallback) {
        return fallback;
      }
      return null;
    })();
  }

  return zipLoadPromise;
}

export async function checkZipJsAvailability(): Promise<boolean> {
  const available = !!(await ensureZipJsLoaded());
  if (available) {
    console.info(`${ZIP_LOG_TAG} zip.js check passed. Streaming backend is ready.`);
  } else {
    console.error(`${ZIP_LOG_TAG} zip.js check failed. Streaming backend unavailable.`);
  }
  return available;
}

function patchZipJsRuntimeCompat(): () => void {
  const originalArrayFrom = Array.from;
  const originalArrayEntries = Array.prototype.entries;
  const originalObjectFromEntries = Object.fromEntries;

  const safeArrayFrom = (
    source: unknown,
    mapFn?: (v: unknown, i: number) => unknown,
    thisArg?: unknown,
  ) => {
    if (source == null) return [];
    const out: unknown[] = [];
    const mapper = typeof mapFn === 'function'
      ? (v: unknown, i: number) => mapFn.call(thisArg, v, i)
      : (v: unknown) => v;

    const iterable = source as { [Symbol.iterator]?: () => IterableIterator<unknown> };
    const iter = iterable[Symbol.iterator];
    if (typeof iter === 'function') {
      let i = 0;
      for (const item of source as Iterable<unknown>) {
        out.push(mapper(item, i++));
      }
      return out;
    }

    const arrayLike = source as { length?: number; [key: number]: unknown };
    const len = Number(arrayLike.length) || 0;
    for (let i = 0; i < len; i++) {
      out.push(mapper(arrayLike[i], i));
    }
    return out;
  };

  const safeEntries = function* safeEntries(this: ArrayLike<unknown>) {
    for (let i = 0; i < this.length; i++) {
      yield [i, this[i]];
    }
  };

  const safeFromEntries = (entries: Iterable<[string, unknown]>) => {
    const obj: Record<string, unknown> = {};
    for (const pair of entries) {
      if (pair && pair.length >= 2) obj[pair[0]] = pair[1];
    }
    return obj;
  };

  let patchedArrayFrom = false;
  let patchedArrayEntries = false;
  let patchedFromEntries = false;

  try {
    const probe = Array.from(new Set([1, 2]));
    if (!probe || typeof probe.entries !== 'function') {
      Array.from = safeArrayFrom as typeof Array.from;
      patchedArrayFrom = true;
    }
  } catch {
    Array.from = safeArrayFrom as typeof Array.from;
    patchedArrayFrom = true;
  }

  try {
    const iterator = [1, 2].entries();
    const validIterator = iterator &&
      typeof iterator.next === 'function' &&
      iterator[Symbol.iterator] &&
      iterator[Symbol.iterator]() === iterator;
    if (!validIterator) {
      const arrayProtoAny = Array.prototype as unknown as Record<string, unknown>;
      arrayProtoAny.entries = safeEntries;
      patchedArrayEntries = true;
    }
  } catch {
    const arrayProtoAny = Array.prototype as unknown as Record<string, unknown>;
    arrayProtoAny.entries = safeEntries;
    patchedArrayEntries = true;
  }

  if (typeof Object.fromEntries !== 'function') {
    Object.fromEntries = safeFromEntries as typeof Object.fromEntries;
    patchedFromEntries = true;
  }

  if (patchedArrayFrom || patchedArrayEntries || patchedFromEntries) {
    console.warn(
      `${ZIP_LOG_TAG} Applied zip.js compatibility patches. arrayFrom=${patchedArrayFrom}, arrayEntries=${patchedArrayEntries}, fromEntries=${patchedFromEntries}`,
    );
  }

  return () => {
    Array.from = originalArrayFrom;
    Array.prototype.entries = originalArrayEntries;
    if (patchedFromEntries) {
      if (typeof originalObjectFromEntries === 'function') {
        Object.fromEntries = originalObjectFromEntries;
      } else {
        delete (Object as unknown as Record<string, unknown>).fromEntries;
      }
    }
  };
}

async function addEntriesToZipWriter(
  zipWriter: InstanceType<ZipJsApi['ZipWriter']>,
  files: DownloadedFile[],
  nameResolver: (name: string, seen: Set<string>) => string,
  onEntry?: (entry: ZipEntryProgress) => void,
): Promise<void> {
  const zipjs = await ensureZipJsLoaded();
  if (!zipjs) throw new Error('zip.js unavailable');
  const seen = new Set<string>();

  for (let i = 0; i < files.length; i++) {
    const f = files[i];
    const name = nameResolver(f.filename, seen);
    await zipWriter.add(name, new zipjs.BlobReader(f.blob), { level: 0 });
    onEntry?.({
      index: i,
      total: files.length,
      name,
      bytes: f.blob.size,
    });
  }
}

async function buildZipWithZipJsBlob(
  files: DownloadedFile[],
  nameResolver: (name: string, seen: Set<string>) => string,
  onEntry?: (entry: ZipEntryProgress) => void,
): Promise<Blob> {
  const zipjs = await ensureZipJsLoaded();
  if (!zipjs) throw new Error('zip.js unavailable');
  const zipWriter = new zipjs.ZipWriter(new zipjs.BlobWriter(ZIP_MIME));
  await addEntriesToZipWriter(zipWriter, files, nameResolver, onEntry);
  const result = await zipWriter.close();
  return result as Blob;
}

async function buildZipWithZipJsFileStream(
  files: DownloadedFile[],
  nameResolver: (name: string, seen: Set<string>) => string,
  fileHandle: FileSystemFileHandle,
  onEntry?: (entry: ZipEntryProgress) => void,
): Promise<void> {
  const zipjs = await ensureZipJsLoaded();
  if (!zipjs) throw new Error('zip.js unavailable');

  const fileWritable = await fileHandle.createWritable();
  const zipStream = new TransformStream();
  const pipePromise = zipStream.readable.pipeTo(fileWritable);
  const zipWriter = new zipjs.ZipWriter(zipStream.writable);

  try {
    await addEntriesToZipWriter(zipWriter, files, nameResolver, onEntry);
    await zipWriter.close();
    await pipePromise;
  } catch (err) {
    try {
      await fileWritable.abort();
    } catch {
      // ignore abort errors
    }
    throw err;
  }
}

function supportsNativeZipStreaming(): boolean {
  return (
    typeof (GLOBAL_SCOPE.showSaveFilePicker as unknown) === 'function' &&
    typeof (GLOBAL_SCOPE.TransformStream as unknown) === 'function'
  );
}

export async function prepareZipOutputTarget(zipName: string): Promise<ZipOutputTarget | null> {
  if (!supportsNativeZipStreaming()) {
    console.info(`${ZIP_LOG_TAG} File streaming unavailable. Fallback to Blob download.`);
    return { mode: 'blob', zipName };
  }

  try {
    console.info(`${ZIP_LOG_TAG} Requesting save location for streaming ZIP output...`);
    const picker = GLOBAL_SCOPE.showSaveFilePicker as (options: {
      suggestedName: string;
      types: Array<{ description: string; accept: Record<string, string[]> }>;
    }) => Promise<FileSystemFileHandle>;
    const handle = await picker({
      suggestedName: zipName,
      types: [
        {
          description: 'ZIP Archive',
          accept: {
            [ZIP_MIME]: ['.zip'],
          },
        },
      ],
    });
    console.info(`${ZIP_LOG_TAG} Save location selected. Native streaming output enabled.`);
    return { mode: 'file-system-stream', zipName, handle };
  } catch (err) {
    const e = err as { name?: string; message?: string };
    if (e && e.name === 'AbortError') {
      console.warn(`${ZIP_LOG_TAG} Save dialog canceled. ZIP generation aborted by user.`);
      return null;
    }
    console.warn(
      `${ZIP_LOG_TAG} Unable to use native streaming output (${
        e?.message || 'unknown'
      }). Fallback to Blob download.`,
    );
    return { mode: 'blob', zipName };
  }
}

export async function generateZipAndDownload(
  files: DownloadedFile[],
  outputTarget: ZipOutputTarget,
  nameResolver: (name: string, seen: Set<string>) => string,
  saveBlob: (blob: Blob, filename: string) => void,
): Promise<boolean> {
  console.info(`${ZIP_LOG_TAG} Starting ZIP generation for ${files.length} files...`);

  try {
    const startTime = performance.now();

    console.info(`${ZIP_LOG_TAG} [1/4] Preparing ZIP metadata...`);
    let totalSize = 0;

    console.info(`${ZIP_LOG_TAG} [2/4] Scanning ${files.length} files...`);
    const addStart = performance.now();
    files.forEach((file) => {
      totalSize += file.blob.size;
    });
    const addTime = performance.now() - addStart;
    console.info(
      `${ZIP_LOG_TAG}     Files added in ${addTime.toFixed(0)}ms, total size: ${
        (totalSize / 1024 / 1024).toFixed(2)
      } MB`,
    );

    console.info(`${ZIP_LOG_TAG} [3/4] Generating ZIP output...`);
    const genStart = performance.now();
    const restoreCompat = patchZipJsRuntimeCompat();
    let zipBlob: Blob | null = null;
    try {
      const onEntry = (entry: ZipEntryProgress) => {
        console.info(
          `${ZIP_LOG_TAG} [3/4] Added ${entry.index + 1}/${entry.total}: ${entry.name} (${
            (entry.bytes / 1024 / 1024).toFixed(2)
          } MB)`,
        );
      };

      if (outputTarget.mode === 'file-system-stream') {
        console.info(`${ZIP_LOG_TAG} [3/4] Using zip.js + File System Access streaming output...`);
        await buildZipWithZipJsFileStream(files, nameResolver, outputTarget.handle, onEntry);
      } else {
        console.info(`${ZIP_LOG_TAG} [3/4] Using zip.js Blob output fallback...`);
        zipBlob = await buildZipWithZipJsBlob(files, nameResolver, onEntry);
      }
    } finally {
      restoreCompat();
    }

    const genTime = performance.now() - genStart;
    if (zipBlob) {
      console.info(
        `${ZIP_LOG_TAG}     ZIP generated in ${(genTime / 1000).toFixed(3)}s, size: ${
          (zipBlob.size / 1024 / 1024).toFixed(2)
        } MB`,
      );
    } else {
      console.info(`${ZIP_LOG_TAG}     ZIP streamed to disk in ${(genTime / 1000).toFixed(3)}s`);
    }

    console.info(`${ZIP_LOG_TAG} [4/4] Finalizing output...`);
    if (zipBlob) {
      saveBlob(zipBlob, outputTarget.zipName || `images_${Date.now()}.zip`);
    } else {
      console.info(`${ZIP_LOG_TAG} [4/4] Streaming file is already written to selected path.`);
    }

    const totalTime = performance.now() - startTime;
    console.info(
      `${ZIP_LOG_TAG} ✓ Complete! Total: ${(totalTime / 1000).toFixed(3)}s Files: ${files.length}`,
    );
    return true;
  } catch (err) {
    const e = err as Error;
    console.error(`${ZIP_LOG_TAG} ✗ ZIP generation failed:`, e.message);
    return false;
  }
}
