import type { ParsedImageMeta, ParsedSizeToken } from './types';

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
    const base =
      unit === 'g' ? 1024 ** 3 : unit === 'm' ? 1024 ** 2 : unit === 'k' ? 1024 : 1;
    const bytes = Math.round(value * base);
    const unitLabel = unit === 'g' ? 'GB' : unit === 'm' ? 'MB' : unit === 'k' ? 'KB' : 'B';
    const normalized = unitLabel === 'B' ? `${bytes} B` : `${value.toFixed(2)} ${unitLabel}`;
    return { bytes, normalized };
  },
};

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

  for (const raw of candidates) {
    const segment = String(raw).trim();
    const sizeToken = segment.match(/([\d.]+\s*[kmg]?b)\b/i)?.[1] || '';
    const dimMatch = segment.match(/(\d{2,5})\s*[x×]\s*(\d{2,5})/i);
    const filenameToken =
      segment.match(/([^,()\s]+\.(jpg|jpeg|png|webp|gif|bmp|avif|webm))\b/i)?.[1] || '';

    if (!sizeToken && !dimMatch && !filenameToken) continue;

    const size = Utils.parseSizeToken(sizeToken);
    const width = dimMatch ? Utils.toInt(dimMatch[1], 0) : 0;
    const height = dimMatch ? Utils.toInt(dimMatch[2], 0) : 0;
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
