import type { ParsedImageMeta, ParsedSizeToken } from './types.ts';

export const Utils = {
  isImageUrl(url: string): boolean {
    return /\.(jpg|jpeg|png|webp|gif|bmp|avif)(\?|$)/i.test(url);
  },
  normalizeUrl(url: string): string | null {
    try {
      return new URL(url, location.href).href;
    } catch {
      return null;
    }
  },
  uniqBy<T>(arr: T[], keyFn: (item: T) => string): T[] {
    const seen = new Set<string>();
    return arr.filter((item) => {
      const key = keyFn(item);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  },
  sanitizeFileName(name: string): string {
    return name.replace(/[\\/:*?"<>|]/g, '_').trim();
  },
  formatMB(bytes: number): string {
    return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
  },
  clamp(value: number, min: number, max: number): number {
    return Math.min(max, Math.max(min, value));
  },
  toInt(value: string | number | undefined, fallback = 0): number {
    const n = Number.parseInt(String(value ?? ''), 10);
    return Number.isFinite(n) ? n : fallback;
  },
  getImageExtFromUrl(url: string): string {
    try {
      const pathname = new URL(url, location.href).pathname;
      const m = pathname.match(/\.([a-z0-9]{2,5})$/i);
      return m ? m[1].toLowerCase() : '';
    } catch {
      return '';
    }
  },
  parseSizeToken(token: string): ParsedSizeToken | null {
    if (!token) return null;
    const m = String(token).trim().match(/([\d.]+)\s*([kmg])?b/i);
    if (!m) return null;
    const value = Number.parseFloat(m[1]);
    if (!Number.isFinite(value) || value < 0) return null;
    const unit = (m[2] || 'b').toLowerCase();
    const base = unit === 'g' ? 1024 ** 3 : unit === 'm' ? 1024 ** 2 : unit === 'k' ? 1024 : 1;
    const bytes = Math.round(value * base);
    const unitLabel = unit === 'g' ? 'GB' : unit === 'm' ? 'MB' : unit === 'k' ? 'KB' : 'B';
    const normalized = unitLabel === 'B' ? `${bytes} B` : `${value.toFixed(2)} ${unitLabel}`;
    return { bytes, normalized };
  },
};

export function patchIterableRuntimeCompat(logTag = '[Compat]'): () => void {
  const originalArrayFrom = Array.from;
  const originalArrayEntries = Array.prototype.entries;
  const originalObjectFromEntries = Object.fromEntries;

  const safeArrayFrom: typeof Array.from = (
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
      yield [i, this[i]] as [number, unknown];
    }
  };

  const safeFromEntries: typeof Object.fromEntries = (entries: Iterable<readonly unknown[]>) => {
    const obj: Record<string, unknown> = {};
    for (const pair of entries) {
      if (Array.isArray(pair) && pair.length >= 2) {
        obj[String(pair[0])] = pair[1];
      }
    }
    return obj;
  };

  let patchedArrayFrom = false;
  let patchedArrayEntries = false;
  let patchedFromEntries = false;

  try {
    const probe = Array.from(new Set([1, 2]));
    if (!probe || typeof probe.entries !== 'function') {
      Array.from = safeArrayFrom;
      patchedArrayFrom = true;
    }
  } catch {
    Array.from = safeArrayFrom;
    patchedArrayFrom = true;
  }

  try {
    const iterator = [1, 2].entries();
    const validIterator = !!iterator &&
      typeof iterator.next === 'function' &&
      typeof iterator[Symbol.iterator] === 'function' &&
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
    Object.fromEntries = safeFromEntries;
    patchedFromEntries = true;
  }

  if (patchedArrayFrom || patchedArrayEntries || patchedFromEntries) {
    console.warn(
      `${logTag} Applied runtime compatibility patches. arrayFrom=${patchedArrayFrom}, arrayEntries=${patchedArrayEntries}, fromEntries=${patchedFromEntries}`,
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

export function parseImageMetaFromText(text: string): ParsedImageMeta | null {
  if (!text) return null;
  const normalized = String(text).replace(/\s+/g, ' ');
  const candidates: string[] = [];
  const bracketRegex = /\(([^()]{5,220})\)/g;
  let match = bracketRegex.exec(normalized);
  while (match) {
    candidates.push(match[1]);
    match = bracketRegex.exec(normalized);
  }
  candidates.push(normalized);

  const parseDimensionNumber = (raw: string): number => {
    const cleaned = String(raw).replace(/[\s,，]/g, '');
    return Utils.toInt(cleaned, 0);
  };

  for (const raw of candidates) {
    const segment = String(raw).trim();
    const sizeToken = segment.match(/([\d.]+\s*[kmg]?b)\b/i)?.[1] || '';
    const dimMatch = segment.match(/([\d,，]{2,9})\s*[x×]\s*([\d,，]{2,9})/i);
    const filenameToken =
      segment.match(/([^,()\s]+\.(jpg|jpeg|png|webp|gif|bmp|avif|webm))\b/i)?.[1] || '';

    if (!sizeToken && !dimMatch && !filenameToken) continue;

    const size = Utils.parseSizeToken(sizeToken);
    const width = dimMatch ? parseDimensionNumber(dimMatch[1]) : 0;
    const height = dimMatch ? parseDimensionNumber(dimMatch[2]) : 0;
    const ext = filenameToken ? (filenameToken.split('.').pop() || '').toLowerCase() : '';

    return {
      width,
      height,
      ext,
      fileSizeText: size?.normalized || '',
      fileSizeBytes: size?.bytes || 0,
    };
  }

  return null;
}
