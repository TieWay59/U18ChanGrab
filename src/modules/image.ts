import type { ImageItem, ParsedImageMeta } from './types';
import { parseImageMetaFromText, Utils } from './utils';

export const ImageStrategy = {
  extractThumb(img: HTMLImageElement): string | null {
    const candidates = [
      img.getAttribute('data-original'),
      img.currentSrc,
      img.getAttribute('src'),
      img.dataset?.src,
      img.getAttribute('data-src'),
    ];

    for (const raw of candidates.filter(Boolean) as string[]) {
      const url = Utils.normalizeUrl(raw);
      if (!url) continue;
      if (url.startsWith('about:')) continue;
      if (/^data:image\/gif/i.test(url)) continue;
      if (Utils.isImageUrl(url) || url.startsWith('data:image/')) {
        return url;
      }
    }
    return null;
  },
  extract(img: HTMLImageElement): string | null {
    const a = img.closest('a');
    const candidates = [
      a?.getAttribute('href'),
      a?.dataset?.original,
      img.dataset?.original,
      img.dataset?.src,
      img.getAttribute('data-large'),
      img.getAttribute('data-full'),
    ].filter(Boolean) as string[];
    for (const raw of candidates) {
      const url = Utils.normalizeUrl(raw);
      if (url && Utils.isImageUrl(url)) return url;
    }
    return null;
  },
  extractMeta(img: HTMLImageElement): ParsedImageMeta | null {
    const a = img.closest('a');
    const near = img.closest('li, article, tr, td, p, div');
    const candidates = Utils.uniqBy(
      [
        a?.parentElement?.textContent,
        a?.closest('li, article, tr, td, p, div')?.textContent,
        near?.textContent,
        a?.nextSibling?.textContent,
        a?.previousSibling?.textContent,
      ]
        .filter(Boolean)
        .map((x) => String(x).trim())
        .filter((x) => x.length > 0),
      (x) => x,
    );

    for (const text of candidates) {
      const meta = parseImageMetaFromText(text);
      if (meta) return meta;
    }
    return null;
  },
};

export function warmupLazyThumbnails(): void {
  const lazyImages = document.querySelectorAll<HTMLImageElement>('img.lazy[data-original]');
  lazyImages.forEach((img) => {
    const src = img.getAttribute('src') || '';
    const dataOriginal = img.getAttribute('data-original') || '';
    const looksEmpty =
      !src ||
      src === 'about:blank' ||
      /^data:image\/gif/i.test(src) ||
      /spacer|blank|placeholder|loading/i.test(src);

    if (looksEmpty && dataOriginal) {
      img.setAttribute('src', dataOriginal);
    }

    try {
      img.dispatchEvent(new Event('scrollstop', { bubbles: true }));
      img.dispatchEvent(new Event('appear', { bubbles: true }));
    } catch {
      // ignore dispatch errors
    }
  });
}

export const ImageCollector = {
  collect(): ImageItem[] {
    const imgs = Array.from(document.images);
    const results = imgs
      .map((img) => {
        const original = ImageStrategy.extract(img);
        const thumb = ImageStrategy.extractThumb(img);
        const meta = ImageStrategy.extractMeta(img);
        if (!original) return null;
        return {
          thumb: thumb || '',
          original,
          width: meta?.width || 0,
          height: meta?.height || 0,
          fileSizeText: meta?.fileSizeText || '',
          fileSizeBytes: meta?.fileSizeBytes || 0,
          format:
            meta?.ext ||
            Utils.getImageExtFromUrl(original) ||
            Utils.getImageExtFromUrl(thumb || '') ||
            'unknown',
        };
      })
      .filter(Boolean) as ImageItem[];

    return Utils.uniqBy(results, (x) => x.original);
  },
};
