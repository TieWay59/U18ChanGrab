// ==UserScript==
// @name         Image Original Downloader Pro
// @namespace    https://tampermonkey.net/
// @version      0.7.0
// @description  Image downloader with zip.js streaming backend
// @match        https://u18chan.com/board/*
// @require      https://cdn.jsdelivr.net/npm/@zip.js/zip.js@2.6.40/dist/zip.min.js
// @resource     P_THROTTLE_ESM https://cdn.jsdelivr.net/npm/p-throttle@8.1.0/+esm
// @grant        GM_addStyle
// @grant        GM_xmlhttpRequest
// @grant        GM_getResourceText
// @connect      *

// ==/UserScript==

/* eslint-env browser, es2021 */

(function () {
  "use strict";

  const ZIP_LOG_TAG = "[IODP-ZIP]";
  const ZIP_MIME = "application/zip";
  const P_THROTTLE_RESOURCE_KEY = "P_THROTTLE_ESM";
  const P_THROTTLE_MODULE_URL =
    "https://cdn.jsdelivr.net/npm/p-throttle@8.1.0/index.js";
  const DOWNLOAD_TIMEOUT_DEFAULT_SECONDS = 60;
  const FILTER_DEFAULT_MIN = 0;
  const FILTER_DEFAULT_MAX = 3000;
  // 调整这里可改变“图片本体”与“外边框”的距离，单位是百分比。
  const THUMB_INNER_GAP_REM = 0.5;
  const GLOBAL_SCOPE = typeof globalThis !== "undefined"
    ? globalThis
    : typeof unsafeWindow !== "undefined"
    ? unsafeWindow
    : typeof window !== "undefined"
    ? window
    : typeof self !== "undefined"
    ? self
    : {};
  const ZIPJS = GLOBAL_SCOPE.zip;
  const ZIPJS_AVAILABLE = !!(
    ZIPJS &&
    typeof ZIPJS.ZipWriter === "function" &&
    typeof ZIPJS.BlobWriter === "function" &&
    typeof ZIPJS.BlobReader === "function"
  );
  if (ZIPJS_AVAILABLE) {
    console.info(
      `${ZIP_LOG_TAG} zip.js check passed. Streaming backend is ready.`,
    );
  } else {
    console.error(
      `${ZIP_LOG_TAG} zip.js check failed. Streaming backend unavailable.`,
    );
  }

  const Utils = {
    isImageUrl(url) {
      return /\.(jpg|jpeg|png|webp|gif|bmp|avif)(\?|$)/i.test(url);
    },
    normalizeUrl(url) {
      try {
        return new URL(url, location.href).href;
      } catch {
        return null;
      }
    },
    uniqBy(arr, keyFn) {
      const seen = new Set();
      return arr.filter((item) => {
        const key = keyFn(item);
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
    },
    sanitizeFileName(name) {
      return name.replace(/[\\/:*?"<>|]/g, "_").trim();
    },
    formatMB(bytes) {
      return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
    },
    clamp(value, min, max) {
      return Math.min(max, Math.max(min, value));
    },
    toInt(value, fallback = 0) {
      const n = Number.parseInt(String(value), 10);
      return Number.isFinite(n) ? n : fallback;
    },
    getImageExtFromUrl(url) {
      try {
        const pathname = new URL(url, location.href).pathname;
        const m = pathname.match(/\.([a-z0-9]{2,5})$/i);
        return m ? m[1].toLowerCase() : "";
      } catch {
        return "";
      }
    },
    mimeToExt(mime) {
      if (!mime) return "";
      const map = {
        "image/jpeg": "jpg",
        "image/png": "png",
        "image/webp": "webp",
        "image/gif": "gif",
        "image/bmp": "bmp",
        "image/avif": "avif",
      };
      return map[mime.toLowerCase()] || "";
    },
    parseSizeToken(token) {
      if (!token) return null;
      const m = String(token).trim().match(/([\d.]+)\s*([kmg])?b/i);
      if (!m) return null;
      const value = Number.parseFloat(m[1]);
      if (!Number.isFinite(value) || value < 0) return null;
      const unit = (m[2] || "b").toLowerCase();
      const base = unit === "g"
        ? 1024 ** 3
        : unit === "m"
        ? 1024 ** 2
        : unit === "k"
        ? 1024
        : 1;
      const bytes = Math.round(value * base);
      const unitLabel = unit === "g"
        ? "GB"
        : unit === "m"
        ? "MB"
        : unit === "k"
        ? "KB"
        : "B";
      const normalized = unitLabel === "B"
        ? `${bytes} B`
        : `${value.toFixed(2)} ${unitLabel}`;
      return { bytes, normalized };
    },
  };

  function parseImageMetaFromText(text) {
    if (!text) return null;
    const normalized = String(text).replace(/\s+/g, " ");
    const candidates = [];
    const bracketRegex = /\(([^()]{5,220})\)/g;
    let m = null;
    while ((m = bracketRegex.exec(normalized))) {
      candidates.push(m[1]);
    }
    candidates.push(normalized);

    for (const raw of candidates) {
      const segment = String(raw).trim();
      const sizeToken = segment.match(/([\d.]+\s*[kmg]?b)\b/i)?.[1] || "";
      const dimMatch = segment.match(/(\d{2,5})\s*[x×]\s*(\d{2,5})/i);
      const filenameToken =
        segment.match(/([^,()\s]+\.(jpg|jpeg|png|webp|gif|bmp|avif|webm))\b/i)
          ?.[1] || "";

      if (!sizeToken && !dimMatch && !filenameToken) continue;

      const size = Utils.parseSizeToken(sizeToken);
      const width = dimMatch ? Utils.toInt(dimMatch[1], 0) : 0;
      const height = dimMatch ? Utils.toInt(dimMatch[2], 0) : 0;
      const ext = filenameToken
        ? (filenameToken.split(".").pop() || "").toLowerCase()
        : "";

      return {
        width,
        height,
        ext,
        fileSizeText: size?.normalized || "",
        fileSizeBytes: size?.bytes || 0,
      };
    }

    return null;
  }

  function probeImageSize(url, timeoutMs = 12000) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      let settled = false;

      const cleanup = () => {
        img.onload = null;
        img.onerror = null;
      };

      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(new Error("probe timeout"));
      }, timeoutMs);

      img.onload = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        const width = img.naturalWidth || 0;
        const height = img.naturalHeight || 0;
        cleanup();
        if (width > 0 && height > 0) {
          resolve({
            width,
            height,
            mime: null,
            ext: Utils.getImageExtFromUrl(url),
          });
        } else {
          reject(new Error("invalid size"));
        }
      };

      img.onerror = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        cleanup();
        reject(new Error("probe failed"));
      };

      img.src = url;
    });
  }

  function probeImageSizeViaBlob(url, timeoutMs = 18000) {
    return new Promise((resolve, reject) => {
      GM_xmlhttpRequest({
        url,
        method: "GET",
        responseType: "blob",
        timeout: timeoutMs,
        onload: async (res) => {
          try {
            if (!(res.status >= 200 && res.status < 300) || !res.response) {
              reject(new Error(`probe http ${res.status}`));
              return;
            }
            const blob = res.response;
            if (typeof createImageBitmap === "function") {
              const bitmap = await createImageBitmap(blob);
              const width = bitmap.width || 0;
              const height = bitmap.height || 0;
              if (typeof bitmap.close === "function") bitmap.close();
              if (width > 0 && height > 0) {
                resolve({
                  width,
                  height,
                  mime: blob.type || null,
                  ext: Utils.mimeToExt(blob.type) ||
                    Utils.getImageExtFromUrl(url),
                });
                return;
              }
            }

            const blobUrl = URL.createObjectURL(blob);
            try {
              const size = await probeImageSize(blobUrl, timeoutMs);
              resolve({
                width: size.width,
                height: size.height,
                mime: blob.type || size.mime || null,
                ext: Utils.mimeToExt(blob.type) || size.ext ||
                  Utils.getImageExtFromUrl(url),
              });
            } finally {
              URL.revokeObjectURL(blobUrl);
            }
          } catch (err) {
            reject(err);
          }
        },
        onerror: () => reject(new Error("probe blob failed")),
        ontimeout: () => reject(new Error("probe blob timeout")),
      });
    });
  }

  async function probeImageSizeAccurate(url) {
    return await probeImageSizeViaBlob(url, 18000);
  }

  function patchZipJsRuntimeCompat() {
    const originalArrayFrom = Array.from;
    const originalArrayEntries = Array.prototype.entries;
    const originalObjectFromEntries = Object.fromEntries;

    const safeArrayFrom = (source, mapFn, thisArg) => {
      if (source == null) return [];
      const out = [];
      const mapper = typeof mapFn === "function"
        ? (v, i) => mapFn.call(thisArg, v, i)
        : (v) => v;

      const iter = source[Symbol.iterator];
      if (typeof iter === "function") {
        let i = 0;
        for (const item of source) {
          out.push(mapper(item, i++));
        }
        return out;
      }

      const len = Number(source.length) || 0;
      for (let i = 0; i < len; i++) {
        out.push(mapper(source[i], i));
      }
      return out;
    };

    const safeEntries = function* safeEntries() {
      for (let i = 0; i < this.length; i++) {
        yield [i, this[i]];
      }
    };

    const safeFromEntries = (entries) => {
      const obj = {};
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
      if (!probe || typeof probe.entries !== "function") {
        Array.from = safeArrayFrom;
        patchedArrayFrom = true;
      }
    } catch {
      Array.from = safeArrayFrom;
      patchedArrayFrom = true;
    }

    try {
      const iterator = [1, 2].entries();
      const validIterator = iterator &&
        typeof iterator.next === "function" &&
        iterator[Symbol.iterator] &&
        iterator[Symbol.iterator]() === iterator;
      if (!validIterator) {
        Array.prototype.entries = safeEntries;
        patchedArrayEntries = true;
      }
    } catch {
      Array.prototype.entries = safeEntries;
      patchedArrayEntries = true;
    }

    if (typeof Object.fromEntries !== "function") {
      Object.fromEntries = safeFromEntries;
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
        if (typeof originalObjectFromEntries === "function") {
          Object.fromEntries = originalObjectFromEntries;
        } else {
          delete Object.fromEntries;
        }
      }
    };
  }

  async function addEntriesToZipWriter(
    zipWriter,
    files,
    nameResolver,
    onEntry,
  ) {
    const seen = new Set();

    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      const name = nameResolver(f.filename, seen);
      await zipWriter.add(name, new ZIPJS.BlobReader(f.blob), {
        level: 0,
      });
      onEntry?.({
        index: i,
        total: files.length,
        name,
        bytes: f.blob.size,
      });
    }
  }

  async function buildZipWithZipJsBlob(files, nameResolver, onEntry) {
    const zipWriter = new ZIPJS.ZipWriter(new ZIPJS.BlobWriter(ZIP_MIME));
    await addEntriesToZipWriter(zipWriter, files, nameResolver, onEntry);
    return zipWriter.close();
  }

  async function buildZipWithZipJsFileStream(
    files,
    nameResolver,
    fileHandle,
    onEntry,
  ) {
    const fileWritable = await fileHandle.createWritable();
    const zipStream = new TransformStream();
    const pipePromise = zipStream.readable.pipeTo(fileWritable);
    const zipWriter = new ZIPJS.ZipWriter(zipStream.writable);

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

    return null;
  }

  function supportsNativeZipStreaming() {
    return (
      typeof GLOBAL_SCOPE.showSaveFilePicker === "function" &&
      typeof GLOBAL_SCOPE.TransformStream === "function"
    );
  }

  async function prepareZipOutputTarget(zipName) {
    if (!supportsNativeZipStreaming()) {
      console.info(
        `${ZIP_LOG_TAG} File streaming unavailable. Fallback to Blob download.`,
      );
      return { mode: "blob", zipName };
    }

    try {
      console.info(
        `${ZIP_LOG_TAG} Requesting save location for streaming ZIP output...`,
      );
      const handle = await GLOBAL_SCOPE.showSaveFilePicker({
        suggestedName: zipName,
        types: [
          {
            description: "ZIP Archive",
            accept: {
              [ZIP_MIME]: [".zip"],
            },
          },
        ],
      });
      console.info(
        `${ZIP_LOG_TAG} Save location selected. Native streaming output enabled.`,
      );
      return { mode: "file-system-stream", zipName, handle };
    } catch (err) {
      if (err && err.name === "AbortError") {
        console.warn(
          `${ZIP_LOG_TAG} Save dialog canceled. ZIP generation aborted by user.`,
        );
        return null;
      }
      console.warn(
        `${ZIP_LOG_TAG} Unable to use native streaming output (${
          err?.message || "unknown"
        }). Fallback to Blob download.`,
      );
      return { mode: "blob", zipName };
    }
  }

  const ImageStrategy = {
    extractThumb(img) {
      const isLazy = img.classList?.contains("lazy") ||
        img.getAttribute("class")?.includes("lazy");

      // For lazy-loaded images, prioritize data-original to get the actual thumbnail URL
      const candidates = isLazy
        ? [
          img.dataset?.original,
          img.getAttribute("data-original"),
          img.currentSrc,
          img.getAttribute("src"),
          img.dataset?.src,
          img.getAttribute("data-src"),
        ]
        : [
          img.currentSrc,
          img.getAttribute("src"),
          img.dataset?.original,
          img.getAttribute("data-original"),
          img.dataset?.src,
          img.getAttribute("data-src"),
        ];

      for (const raw of candidates.filter(Boolean)) {
        const url = Utils.normalizeUrl(raw);
        if (!url) continue;
        if (url.startsWith("about:")) continue;
        if (/^data:image\/gif/i.test(url)) continue;
        if (Utils.isImageUrl(url) || url.startsWith("data:image/")) {
          return url;
        }
      }
      return null;
    },
    extract(img) {
      const a = img.closest("a");
      const candidates = [
        a?.getAttribute("href"),
        a?.dataset?.original,
        img.dataset?.original,
        img.dataset?.src,
        img.getAttribute("data-large"),
        img.getAttribute("data-full"),
      ].filter(Boolean);
      for (const raw of candidates) {
        const url = Utils.normalizeUrl(raw);
        if (url && Utils.isImageUrl(url)) return url;
      }
      return null;
    },
    extractMeta(img) {
      const a = img.closest("a");
      const near = img.closest("li, article, tr, td, p, div");
      const candidates = Utils.uniqBy(
        [
          a?.parentElement?.textContent,
          a?.closest("li, article, tr, td, p, div")?.textContent,
          near?.textContent,
          a?.nextSibling?.textContent,
          a?.previousSibling?.textContent,
        ].filter(Boolean).map((x) => String(x).trim()).filter((x) =>
          x.length > 0
        ),
        (x) => x,
      );

      for (const text of candidates) {
        const meta = parseImageMetaFromText(text);
        if (meta) return meta;
      }
      return null;
    },
  };

  function warmupLazyThumbnails() {
    const lazyImages = document.querySelectorAll("img.lazy[data-original]");
    lazyImages.forEach((img) => {
      const src = img.getAttribute("src") || "";
      const dataOriginal = img.getAttribute("data-original") || "";
      const looksEmpty = !src ||
        src === "about:blank" ||
        /^data:image\/gif/i.test(src) ||
        /spacer|blank|placeholder|loading/i.test(src);

      if (looksEmpty && dataOriginal) {
        img.setAttribute("src", dataOriginal);
      }

      // 强制触发原站 lazyload 逻辑，避免必须滚动到可视区才加载。
      try {
        img.dispatchEvent(new Event("scrollstop", { bubbles: true }));
        img.dispatchEvent(new Event("appear", { bubbles: true }));
      } catch {
        // ignore dispatch errors
      }
    });
  }

  const ImageCollector = {
    collect() {
      const imgs = Array.from(document.images);
      const results = imgs.map((img) => {
        const original = ImageStrategy.extract(img);
        const thumb = ImageStrategy.extractThumb(img);
        const meta = ImageStrategy.extractMeta(img);
        if (!original) return null;
        return {
          thumb: thumb || "",
          original,
          width: meta?.width || 0,
          height: meta?.height || 0,
          fileSizeText: meta?.fileSizeText || "",
          fileSizeBytes: meta?.fileSizeBytes || 0,
          format: meta?.ext || Utils.getImageExtFromUrl(original) ||
            Utils.getImageExtFromUrl(thumb || "") || "unknown",
        };
      }).filter(Boolean);
      return Utils.uniqBy(results, (x) => x.original);
    },
  };

  async function promisePool(tasks, limit, onProgress) {
    let finished = 0;
    let index = 0;
    const total = tasks.length;
    const workers = new Array(limit).fill(0).map(async () => {
      while (true) {
        if (index >= total) break;
        const cur = index++;
        try {
          await tasks[cur]();
        } finally {
          finished++;
          try {
            onProgress?.(finished, total);
          } catch (err) {
            console.warn(`${ZIP_LOG_TAG} Progress callback failed:`, err);
          }
        }
      }
    });
    await Promise.all(workers);
  }

  function withRetry(task, retries = 2) {
    return async () => {
      let last;
      for (let i = 0; i <= retries; i++) {
        try {
          return await task();
        } catch (e) {
          last = e;
          if (i < retries) await new Promise((r) => setTimeout(r, 500));
        }
      }
      throw last;
    };
  }

  function createDownloadTask(url, options = {}) {
    const {
      onProgress,
      timeoutMs = DOWNLOAD_TIMEOUT_DEFAULT_SECONDS * 1000,
    } = options;
    return () =>
      new Promise((resolve, reject) => {
        GM_xmlhttpRequest({
          url,
          method: "GET",
          responseType: "blob",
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
              resolve(res.response);
            } else {
              reject(new Error(`HTTP ${res.status}`));
            }
          },
          onerror: reject,
          ontimeout: () => reject(new Error("timeout")),
        });
      });
  }

  async function fetchImageBlob(url, timeout = 12000) {
    return await new Promise((resolve, reject) => {
      GM_xmlhttpRequest({
        url,
        method: "GET",
        responseType: "blob",
        timeout,
        onload: (res) => {
          if (res.status >= 200 && res.status < 300 && res.response) {
            resolve(res.response);
          } else {
            reject(new Error(`HTTP ${res.status}`));
          }
        },
        onerror: () => reject(new Error("preview fetch error")),
        ontimeout: () => reject(new Error("preview fetch timeout")),
      });
    });
  }

  const UI = {
    panel: null,
    shell: null,
    tray: null,
    trayToggle: null,
    trayStatus: null,
    trayGrid: null,
    listContainer: null,
    footer: null,
    downloadBtn: null,
    retryBtn: null,
    progressStatus: null,
    progressGrid: null,
    footerRight: null,
    rateInput: null,
    randomDelayInput: null,
    timeoutInput: null,
    filter: null,
    metaProbeStarted: false,
    thumbnailScale: 100,
    downloadRateLimit: 20,
    randomDelayMaxSeconds: 10,
    downloadTimeoutSeconds: DOWNLOAD_TIMEOUT_DEFAULT_SECONDS,
    downloadStatusText: "",
    hasRendered: false,
    init() {
      GM_addStyle(`
        #img-panel{position:fixed;inset:0;z-index:999999;display:none;background:rgba(18, 24, 22, 0.16);}
        #img-shell{position:absolute;inset:5%;background:#fff;border:1px solid #c7d6cc;border-radius:12px;box-shadow:0 18px 50px rgba(0,0,0,0.18);overflow:hidden;--thumb-scale:1;display:flex;flex-direction:column;}
        #img-shell-close{position:absolute;top:10px;right:10px;display:block;z-index:1000000;border:1px solid #c4d4c8;background:#fff;border-radius:8px;padding:4px 10px;cursor:pointer;}
        #img-filter{position:sticky;top:0;z-index:999998;background:#f7faf8;border-bottom:1px solid #d9e6dc;padding:10px 12px;display:grid;gap:10px;}
        .filter-row{display:flex;flex-wrap:wrap;gap:12px;align-items:center;}
        .filter-group{min-width:320px;flex:1;border:1px solid #d8e7dc;background:#fff;border-radius:8px;padding:8px;}
        .filter-title{font-size:12px;color:#2f4f39;margin-bottom:6px;}
        .dual-range{position:relative;height:20px;display:flex;align-items:center;justify-content:center;}
        .dual-range .range-track{position:absolute;left:0;right:0;top:50%;transform:translateY(-50%);height:4px;background:#dbe8df;border-radius:999px;z-index:1;}
        .dual-range .range-active{position:absolute;top:50%;transform:translateY(-50%);height:6px;background:#9fc6ac;border-radius:999px;z-index:2;}
        .dual-range input[type="range"]{position:absolute;left:0;right:0;top:50%;transform:translateY(-50%);width:100%;background:none;-webkit-appearance:none;appearance:none;height:20px;margin:0;padding:0;border:none;pointer-events:none;--thumb-size:8;}
        .dual-range input[type="range"]::-webkit-slider-thumb{appearance:none;width:8px;height:8px;border-radius:50%;border:1px solid #4a7c5e;background:#fff;pointer-events:auto;cursor:grab;box-shadow:0 1px 3px rgba(0,0,0,0.2);}
        .dual-range input[type="range"]::-moz-range-thumb{width:8px;height:8px;border-radius:50%;border:1px solid #4a7c5e;background:#fff;pointer-events:auto;cursor:grab;box-shadow:0 1px 3px rgba(0,0,0,0.2);}
        .dual-range input[type="range"]::-webkit-slider-runnable-track{height:4px;background:transparent;border-radius:999px;}
        .dual-range input[type="range"]::-moz-range-track{background:none;border:none;}
        .dual-range input.range-low{z-index:5;}
        .dual-range input.range-high{z-index:4;}
        .dual-range input.range-low:hover{z-index:7;}
        .dual-range input.range-high:hover{z-index:6;}
        .range-values{display:flex;gap:8px;align-items:center;}
        .range-values input{width:84px;padding:3px 6px;border:1px solid #c8d7cd;border-radius:4px;font-size:12px;}
        .zoom-row{display:flex;align-items:center;gap:10px;}
        .zoom-row input[type="range"]{width:220px;}
        .zoom-hint{font-size:12px;color:#516d5c;min-width:130px;}
        .filter-summary{font-size:12px;color:#496153;}
        .filter-actions{display:flex;gap:8px;align-items:center;flex-wrap:wrap;}
        .filter-btn{border:1px solid #b8ccbe;background:#fff;color:#2f4f39;border-radius:6px;padding:4px 10px;font-size:12px;cursor:pointer;transition:background .2s ease,border-color .2s ease,color .2s ease;}
        .filter-btn:hover{background:#eef6f1;border-color:#9fbaa8;color:#234033;}
        #img-list-container{flex:1;overflow:auto;background:#fff;}
        #img-flow{display:flex;flex-wrap:wrap;align-items:flex-start;gap:12px;padding:12px;}
        #img-footer{min-height:62px;height:auto;display:flex;align-items:flex-start;justify-content:space-between;gap:12px;padding:8px 12px;border-top:1px solid #d9e6dc;background:#f8fbf9;}
        #img-footer-left{display:flex;align-items:center;gap:8px;}
        #img-footer-right{display:flex;align-items:center;gap:8px;flex-wrap:wrap;justify-content:flex-end;}
        .download-rate-wrap{display:flex;align-items:center;gap:6px;font-size:12px;color:#3f5a4b;}
        .download-rate-wrap input{width:64px;padding:3px 6px;border:1px solid #c8d7cd;border-radius:4px;font-size:12px;}
        #img-preload-status{font-size:12px;color:#466050;min-width:180px;}
        .img-progress-grid{display:grid;grid-template-columns:repeat(auto-fill, 10px);grid-auto-rows:10px;gap:2px;max-width:280px;overflow:visible;padding:2px;border:1px solid #c7d6cc;background:#fff;border-radius:4px;}
        .img-progress-tile{width:10px;height:10px;border-radius:2px;background:#d0d0d0;}
        .img-progress-tile[data-state="loading"]{background:#ffffff;border:1px solid #dcdcdc;box-sizing:border-box;}
        .img-progress-tile[data-state="unselected"]{background:#ffffff;border:1px solid #e3e3e3;box-sizing:border-box;}
        .img-progress-tile[data-state="pending"]{background:#b9b9b9;}
        .img-progress-tile[data-state="success"]{background:#5fb26d;}
        .img-progress-tile[data-state="failed"]{background:#dd6464;}
        #img-tray{position:fixed;right:20px;bottom:20px;z-index:1000001;display:flex;flex-direction:column;gap:6px;padding:8px;background:rgba(255,255,255,0.96);border:1px solid #c7d6cc;border-radius:10px;box-shadow:0 10px 24px rgba(0,0,0,0.18);min-width:150px;}
        #img-tray-toggle{border:1px solid #c4d4c8;background:#fff;border-radius:8px;padding:6px 10px;cursor:pointer;}
        #img-tray-status{font-size:11px;color:#466050;line-height:1.2;display:none;}
        #img-tray-grid{display:none;grid-template-columns:repeat(auto-fill, 8px);grid-auto-rows:8px;gap:1px;max-width:120px;overflow:visible;padding:2px;border:1px solid #c7d6cc;background:#fff;border-radius:4px;}
        #img-tray-grid .img-progress-tile{width:8px;height:8px;border-radius:1px;}
        #img-tray.with-data #img-tray-status,#img-tray.with-data #img-tray-grid{display:grid;}
        #img-tray.with-data #img-tray-status{display:block;}
        .img-item{position:relative;display:flex;flex-direction:column;align-items:center;justify-content:flex-start;border:1px solid #ddd;background:#fff;padding:${THUMB_INNER_GAP_REM}rem;cursor:pointer;overflow:hidden;transition:opacity .2s ease,border-color .2s ease,background .2s ease;border-radius:10px;}
        .img-item input{display:none;}
        .img-item[data-selected="false"]{opacity:0.6;}
        .img-item[data-selected="true"]{background:repeating-linear-gradient(45deg, #e8e8e8 0px, #e8e8e8 8px, #d0d0d0 8px, #d0d0d0 16px);background-color:transparent;transition:opacity .2s ease,border-color .2s ease,background-color .3s ease;}
        .img-progress-fill{position:absolute;inset:0;z-index:0;background:linear-gradient(to top, rgba(154,222,169,0.55), rgba(154,222,169,0.15));transform-origin:bottom;transform:scaleY(0);transition:transform .18s ease, background .18s ease;border-radius:10px;}
        .img-thumb{position:relative;z-index:2;display:flex;align-items:center;justify-content:center;background:transparent;padding:1px;border-radius:8px;width:calc(220px * var(--thumb-scale));max-width:92vw;}
        .img-item img{height:100%;width:100%;object-fit:contain;display:block;}
        .img-progress-text{position:absolute;left:8px;bottom:60px;z-index:3;font-size:11px;line-height:1;color:#2a2a2a;background:rgba(255,255,255,0.72);padding:1px 4px;border-radius:4px;}
        .img-format{position:absolute;left:8px;bottom:42px;z-index:3;font-size:11px;line-height:1;color:#234;background:rgba(255,255,255,0.72);padding:1px 4px;border-radius:4px;text-transform:uppercase;}
        .img-file-size{position:absolute;left:8px;bottom:24px;z-index:3;font-size:11px;line-height:1;color:#2f4f39;background:rgba(255,255,255,0.72);padding:1px 4px;border-radius:4px;}
        .img-meta{position:absolute;left:8px;bottom:6px;z-index:3;font-size:11px;line-height:1;color:#334;background:rgba(255,255,255,0.72);padding:1px 4px;border-radius:4px;}
        .img-status{position:absolute;inset:0;z-index:4;background:rgba(255,255,255,0.62);color:#d34b4b;font-size:16px;font-weight:bold;display:none;align-items:center;justify-content:center;cursor:pointer;text-align:center;padding:8px;border-radius:10px;}
        .img-item[data-status="failed"] .img-status{display:flex;}
        .img-item[data-selected="true"][data-status="downloading"],.img-item[data-selected="true"][data-status="success"]{background-color:rgba(129, 199, 132, 0.32);border-color:#8dbf99;}
        .img-item[data-selected="true"][data-status="failed"]{background-color:rgba(239, 83, 80, 0.32);border-color:#d6a3a3;}
      `);
      this.panel = document.createElement("div");
      this.panel.id = "img-panel";
      this.shell = document.createElement("div");
      this.shell.id = "img-shell";
      this.panel.appendChild(this.shell);
      this.panel.addEventListener("mousedown", (e) => {
        if (e.target === this.panel) this.close();
      });
      document.body.appendChild(this.panel);
      this.createTray();
    },
    createTray() {
      const tray = document.createElement("div");
      tray.id = "img-tray";

      const btn = document.createElement("button");
      btn.id = "img-tray-toggle";
      btn.textContent = "原图下载";
      btn.onclick = () => this.toggle();

      const status = document.createElement("div");
      status.id = "img-tray-status";
      status.textContent = "等待打开";

      const grid = document.createElement("div");
      grid.id = "img-tray-grid";
      grid.className = "img-progress-grid";

      tray.append(btn, status, grid);
      this.tray = tray;
      this.trayToggle = btn;
      this.trayStatus = status;
      this.trayGrid = grid;
      document.body.appendChild(tray);
    },
    toggle() {
      if (this.panel.style.display === "block") {
        this.close();
        return;
      }
      if (!this.hasRendered) this.render();
      this.panel.style.display = "block";
      if (this.tray) this.tray.style.display = "none";
    },
    close() {
      this.panel.style.display = "none";
      this.refreshProgressTiles();
      if (this.tray) this.tray.style.display = "flex";
    },
    render() {
      this.shell.innerHTML = "";
      this.listContainer = null;
      this.footer = null;
      this.footerRight = null;
      this.progressStatus = null;
      this.progressGrid = null;
      this.rateInput = null;
      this.randomDelayInput = null;
      this.timeoutInput = null;

      warmupLazyThumbnails();

      const closeBtn = document.createElement("button");
      closeBtn.id = "img-shell-close";
      closeBtn.textContent = "收缩";
      closeBtn.onclick = () => this.close();
      this.shell.appendChild(closeBtn);

      const images = ImageCollector.collect();
      this.metaProbeStarted = false;
      this.createFilter(images);
      const listContainer = document.createElement("div");
      listContainer.id = "img-list-container";
      this.listContainer = listContainer;
      const flow = document.createElement("div");
      flow.id = "img-flow";
      listContainer.appendChild(flow);
      this.shell.appendChild(listContainer);
      images.forEach((item) => {
        const el = document.createElement("div");
        el.className = "img-item";
        el.dataset.status = "pending";
        el.dataset.selected = "true";
        el.dataset.thumbReady = "false";
        el.dataset.progress = "0";
        el.dataset.indeterminateStep = "0";
        el.dataset.original = item.original;
        el.dataset.width = String(item.width || 0);
        el.dataset.height = String(item.height || 0);

        const checkbox = document.createElement("input");
        checkbox.type = "checkbox";
        checkbox.checked = true;

        const fill = document.createElement("div");
        fill.className = "img-progress-fill";

        const thumb = document.createElement("div");
        thumb.className = "img-thumb";

        const img = document.createElement("img");
        const thumbCandidates = Utils.uniqBy(
          [item.thumb].filter(Boolean),
          (x) => x,
        );
        let thumbIndex = 0;
        let objectUrl = "";
        let preloadSettled = false;
        if (thumbCandidates.length > 0) {
          img.src = thumbCandidates[thumbIndex];
        }

        const markThumbReady = () => {
          if (preloadSettled) return;
          preloadSettled = true;
          el.dataset.thumbReady = "true";
          this.refreshProgressTiles();
        };

        const triggerNextFallback = async () => {
          thumbIndex += 1;
          if (thumbIndex < thumbCandidates.length) {
            img.src = thumbCandidates[thumbIndex];
            console.warn(
              `${ZIP_LOG_TAG} Thumbnail fallback used: ${
                thumbCandidates[thumbIndex]
              }`,
            );
            return;
          }

          // 最后兜底：仅尝试缩略图 blob，禁止回退到原图，避免下载前原图流量。
          if (!item.thumb) {
            const status = el.querySelector(".img-status");
            if (status) status.textContent = "预览不可用";
            markThumbReady();
            return;
          }
          try {
            const blob = await fetchImageBlob(item.thumb, 10000);
            if (objectUrl) URL.revokeObjectURL(objectUrl);
            objectUrl = URL.createObjectURL(blob);
            img.src = objectUrl;
            console.warn(
              `${ZIP_LOG_TAG} Thumbnail blob preview fallback used.`,
            );
          } catch {
            // keep broken image icon if all fallbacks fail
            markThumbReady();
          }
        };

        img.onload = () => {
          // Check if the loaded image is actually valid (not a placeholder)
          const w = img.naturalWidth || 0;
          const h = img.naturalHeight || 0;
          if (w < 2 || h < 2) {
            console.warn(
              `${ZIP_LOG_TAG} Placeholder image detected (${w}x${h}), triggering fallback.`,
            );
            triggerNextFallback();
            return;
          }
          markThumbReady();
        };

        img.onerror = triggerNextFallback;

        const status = document.createElement("div");
        status.className = "img-status";
        status.textContent = "下载失败，点击重试";

        if (thumbCandidates.length === 0) {
          img.alt = "预览不可用";
          status.textContent = "预览不可用";
          markThumbReady();
        }

        const progressText = document.createElement("div");
        progressText.className = "img-progress-text";
        progressText.textContent = "0%";

        const format = document.createElement("div");
        format.className = "img-format";
        format.textContent = (item.format || "unknown").toUpperCase();

        const meta = document.createElement("div");
        meta.className = "img-meta";
        meta.textContent = this.formatSizeText(
          item.width || 0,
          item.height || 0,
        );

        const fileSize = document.createElement("div");
        fileSize.className = "img-file-size";
        fileSize.textContent = this.formatFileSizeText(
          item.fileSizeText,
          item.fileSizeBytes,
        );

        this.updateThumbAspect(el, item.width || 0, item.height || 0);
        thumb.appendChild(img);
        el.append(
          checkbox,
          fill,
          thumb,
          progressText,
          format,
          fileSize,
          meta,
          status,
        );
        flow.appendChild(el);
      });

      this.hasRendered = true;

      this.applyFilters();
      this.refreshProgressTiles();
      this.createFooter();
      this.addProgress();
      this.addButtons();
      this.bindRetry();
    },
    createFooter() {
      const footer = document.createElement("div");
      footer.id = "img-footer";
      this.footer = footer;
      this.shell.appendChild(footer);
    },
    createFilter(images) {
      const stats = this.getDimensionStats(images);
      this.filter = {
        widthMin: stats.widthMin,
        widthMax: stats.widthMax,
        widthLow: stats.widthMin,
        widthHigh: stats.widthMax,
        heightMin: stats.heightMin,
        heightMax: stats.heightMax,
        heightLow: stats.heightMin,
        heightHigh: stats.heightMax,
      };

      const wrap = document.createElement("div");
      wrap.id = "img-filter";
      wrap.innerHTML = `
        <div class="filter-row">
          <div class="filter-group" data-dim="width">
            <div class="filter-title">宽度过滤（px）</div>
            <div class="dual-range">
              <div class="range-track"></div>
              <div class="range-active" data-dim="width"></div>
              <input class="range-low" data-dim="width" data-kind="low" type="range" min="${this.filter.widthMin}" max="${this.filter.widthMax}" value="${this.filter.widthLow}">
              <input class="range-high" data-dim="width" data-kind="high" type="range" min="${this.filter.widthMin}" max="${this.filter.widthMax}" value="${this.filter.widthHigh}">
            </div>
            <div class="range-values">
              <input data-dim="width" data-kind="low-input" type="number" min="${this.filter.widthMin}" max="${this.filter.widthMax}" value="${this.filter.widthLow}">
              <span>到</span>
              <input data-dim="width" data-kind="high-input" type="number" min="${this.filter.widthMin}" max="${this.filter.widthMax}" value="${this.filter.widthHigh}">
            </div>
          </div>
          <div class="filter-group" data-dim="height">
            <div class="filter-title">高度过滤（px）</div>
            <div class="dual-range">
              <div class="range-track"></div>
              <div class="range-active" data-dim="height"></div>
              <input class="range-low" data-dim="height" data-kind="low" type="range" min="${this.filter.heightMin}" max="${this.filter.heightMax}" value="${this.filter.heightLow}">
              <input class="range-high" data-dim="height" data-kind="high" type="range" min="${this.filter.heightMin}" max="${this.filter.heightMax}" value="${this.filter.heightHigh}">
            </div>
            <div class="range-values">
              <input data-dim="height" data-kind="low-input" type="number" min="${this.filter.heightMin}" max="${this.filter.heightMax}" value="${this.filter.heightLow}">
              <span>到</span>
              <input data-dim="height" data-kind="high-input" type="number" min="${this.filter.heightMin}" max="${this.filter.heightMax}" value="${this.filter.heightHigh}">
            </div>
          </div>
        </div>
        <div class="zoom-row">
          <span class="zoom-hint">缩放 25% - 500%</span>
          <label for="thumb-zoom-range">缩略图缩放</label>
          <input id="thumb-zoom-range" data-kind="zoom" type="range" min="25" max="500" step="5" value="${this.thumbnailScale}">
          <span id="thumb-zoom-value">${this.thumbnailScale}%</span>
        </div>
        <div class="filter-summary" id="img-filter-summary"></div>
        <div class="filter-actions">
          <button type="button" class="filter-btn" data-kind="select-visible">全选当前筛选结果</button>
          <button type="button" class="filter-btn" data-kind="invert-visible">反选当前筛选结果</button>
        </div>
      `;

      wrap.addEventListener("input", (e) => this.onFilterInput(e));
      wrap.addEventListener("click", (e) => this.onFilterAction(e));
      this.shell.appendChild(wrap);
      this.syncFilterControls("width");
      this.syncFilterControls("height");
      this.applyThumbnailScale();
      this.refreshFilterSummary();
      // 确保初始状态下两个滑块显示在正确位置
      this.updateSliderZIndex(
        "width",
        this.filter.widthLow,
        this.filter.widthHigh,
      );
      this.updateSliderZIndex(
        "height",
        this.filter.heightLow,
        this.filter.heightHigh,
      );
    },
    onFilterInput(e) {
      const target = e.target;
      if (!(target instanceof HTMLInputElement)) return;
      if (target.dataset.kind === "zoom") {
        this.thumbnailScale = Utils.clamp(
          Utils.toInt(target.value, 100),
          25,
          500,
        );
        target.value = String(this.thumbnailScale);
        this.applyThumbnailScale();
        return;
      }
      const dim = target.dataset.dim;
      const kind = target.dataset.kind;
      if (!dim || !kind || !this.filter) return;

      const minKey = `${dim}Min`;
      const maxKey = `${dim}Max`;
      const lowKey = `${dim}Low`;
      const highKey = `${dim}High`;
      const min = this.filter[minKey];
      const max = this.filter[maxKey];

      if (kind === "low") {
        this.filter[lowKey] = Utils.clamp(
          Utils.toInt(target.value, min),
          min,
          this.filter[highKey],
        );
      } else if (kind === "high") {
        const newHigh = Utils.clamp(
          Utils.toInt(target.value, max),
          this.filter[lowKey],
          max,
        );
        this.filter[highKey] = newHigh;
        this.updateSliderZIndex(dim, this.filter[lowKey], newHigh);
      } else if (kind === "low-input") {
        this.filter[lowKey] = Utils.clamp(
          Utils.toInt(target.value, min),
          min,
          this.filter[highKey],
        );
      } else if (kind === "high-input") {
        const newHigh = Utils.clamp(
          Utils.toInt(target.value, max),
          this.filter[lowKey],
          max,
        );
        this.filter[highKey] = newHigh;
        this.updateSliderZIndex(dim, this.filter[lowKey], newHigh);
      } else {
        return;
      }

      this.syncFilterControls(dim);
      this.applyFilters();
      this.refreshFilterSummary();
    },
    onFilterAction(e) {
      const btn = e.target.closest("button.filter-btn");
      if (!btn) return;
      const kind = btn.dataset.kind;
      if (kind === "select-visible") {
        this.selectVisibleItems(true);
      } else if (kind === "invert-visible") {
        this.invertVisibleItems();
      }
    },
    getVisibleItems() {
      if (!this.shell) return [];
      return [...this.shell.querySelectorAll(".img-item")].filter((item) =>
        item.style.display !== "none"
      );
    },
    selectVisibleItems(selected) {
      const visibleItems = this.getVisibleItems();
      visibleItems.forEach((item) => {
        const checkbox = item.querySelector('input[type="checkbox"]');
        if (!checkbox) return;
        checkbox.checked = selected;
        this.setItemSelected(item, selected);
      });
      this.refreshFilterSummary();
    },
    invertVisibleItems() {
      const visibleItems = this.getVisibleItems();
      visibleItems.forEach((item) => {
        const checkbox = item.querySelector('input[type="checkbox"]');
        if (!checkbox) return;
        const next = !checkbox.checked;
        checkbox.checked = next;
        this.setItemSelected(item, next);
      });
      this.refreshFilterSummary();
    },
    updateSliderZIndex(dim, low, high) {
      if (!this.shell) return;
      const highSlider = this.shell.querySelector(
        `input[data-dim="${dim}"][data-kind="high"]`,
      );
      const lowSlider = this.shell.querySelector(
        `input[data-dim="${dim}"][data-kind="low"]`,
      );
      if (!highSlider || !lowSlider) return;

      // 当 high 小于等于 low 时，将 low 放在上面，便于拖动
      if (high <= low) {
        highSlider.style.zIndex = "4";
        lowSlider.style.zIndex = "5";
      } else {
        highSlider.style.zIndex = "";
        lowSlider.style.zIndex = "";
      }
    },
    applyThumbnailScale() {
      if (!this.shell) return;
      this.shell.style.setProperty(
        "--thumb-scale",
        String(this.thumbnailScale / 100),
      );
      const value = this.shell.querySelector("#thumb-zoom-value");
      if (value) value.textContent = `${this.thumbnailScale}%`;
    },
    syncFilterControls(dim) {
      if (!this.filter) return;
      const low = this.filter[`${dim}Low`];
      const high = this.filter[`${dim}High`];
      const realMin = this.filter[`${dim}Min`];
      const realMax = this.filter[`${dim}Max`];
      const locked = realMin === realMax;
      const displayMin = locked ? realMin - 1 : realMin;
      const displayMax = locked ? realMax + 1 : realMax;
      const displayLow = locked ? displayMin : low;
      const displayHigh = locked ? displayMax : high;
      const lowSlider = this.shell.querySelector(
        `input[data-dim="${dim}"][data-kind="low"]`,
      );
      const highSlider = this.shell.querySelector(
        `input[data-dim="${dim}"][data-kind="high"]`,
      );
      const lowInput = this.shell.querySelector(
        `input[data-dim="${dim}"][data-kind="low-input"]`,
      );
      const highInput = this.shell.querySelector(
        `input[data-dim="${dim}"][data-kind="high-input"]`,
      );
      if (lowSlider) {
        lowSlider.min = String(displayMin);
        lowSlider.max = String(displayMax);
        lowSlider.value = String(displayLow);
        lowSlider.disabled = locked;
      }
      if (highSlider) {
        highSlider.min = String(displayMin);
        highSlider.max = String(displayMax);
        highSlider.value = String(displayHigh);
        highSlider.disabled = locked;
      }
      if (lowInput) {
        lowInput.value = String(low);
        lowInput.disabled = locked;
      }
      if (highInput) {
        highInput.value = String(high);
        highInput.disabled = locked;
      }

      const activeBar = this.shell.querySelector(
        `.range-active[data-dim="${dim}"]`,
      );
      if (activeBar) {
        const min = displayMin;
        const max = displayMax;
        const span = Math.max(1, max - min);
        const left = ((displayLow - min) / span) * 100;
        const right = ((displayHigh - min) / span) * 100;
        activeBar.style.left = `${left}%`;
        activeBar.style.width = `${Math.max(0, right - left)}%`;
      }

      // 动态调整 z-index，确保 low 和 high 滑块都能被点击
      this.updateSliderZIndex(dim, low, high);
    },
    applyFilters() {
      if (!this.filter) return;
      const items = [...this.shell.querySelectorAll(".img-item")];
      for (const item of items) {
        const width = Utils.toInt(item.dataset.width, 0);
        const height = Utils.toInt(item.dataset.height, 0);
        if (width <= 0 || height <= 0) {
          item.style.display = "";
          continue;
        }
        const widthPass = width >= this.filter.widthLow &&
          width <= this.filter.widthHigh;
        const heightPass = height >= this.filter.heightLow &&
          height <= this.filter.heightHigh;
        const passed = widthPass && heightPass;
        item.style.display = passed ? "" : "none";
        // 过滤掉时仅取消选中；恢复显示后保持当前状态，不强制改回选中
        if (!passed) {
          const checkbox = item.querySelector('input[type="checkbox"]');
          if (checkbox && checkbox.checked) {
            checkbox.checked = false;
            this.setItemSelected(item, false);
          }
        }
      }
      this.refreshProgressTiles();
    },
    refreshFilterSummary() {
      if (!this.filter) return;
      const summary = this.shell.querySelector("#img-filter-summary");
      if (!summary) return;
      const total = this.shell.querySelectorAll(".img-item").length;
      const visibleItems = this.getVisibleItems();
      const visible = visibleItems.length;
      const selectedVisible = visibleItems.filter((item) => {
        const checkbox = item.querySelector('input[type="checkbox"]');
        return !!checkbox?.checked;
      }).length;
      summary.textContent =
        `显示 ${visible} / ${total}，已选 ${selectedVisible}，宽度 ${this.filter.widthLow}-${this.filter.widthHigh}px，高度 ${this.filter.heightLow}-${this.filter.heightHigh}px`;
    },
    getDimensionStats(images) {
      const widths = images.map((x) => x.width || 0).filter((n) => n > 0);
      const heights = images.map((x) => x.height || 0).filter((n) => n > 0);
      const widthMin = FILTER_DEFAULT_MIN;
      const widthMax = Math.max(
        FILTER_DEFAULT_MAX,
        widths.length ? Math.max(...widths) : FILTER_DEFAULT_MIN,
      );
      const heightMin = FILTER_DEFAULT_MIN;
      const heightMax = Math.max(
        FILTER_DEFAULT_MAX,
        heights.length ? Math.max(...heights) : FILTER_DEFAULT_MIN,
      );
      return { widthMin, widthMax, heightMin, heightMax };
    },
    formatSizeText(width, height) {
      if (width > 0 && height > 0) return `${width} x ${height}`;
      return "尺寸未知";
    },
    formatFileSizeText(fileSizeText, fileSizeBytes) {
      if (fileSizeText) return fileSizeText;
      if (fileSizeBytes > 0) return Utils.formatMB(fileSizeBytes);
      return "大小未知";
    },
    updateItemMeta(item, width, height) {
      item.dataset.width = String(width);
      item.dataset.height = String(height);
      const meta = item.querySelector(".img-meta");
      if (meta) meta.textContent = this.formatSizeText(width, height);
      this.updateThumbAspect(item, width, height);
    },
    updateItemFormat(item, ext) {
      const format = item.querySelector(".img-format");
      if (format) format.textContent = (ext || "unknown").toUpperCase();
    },
    updateThumbAspect(item, width, height) {
      const thumb = item.querySelector(".img-thumb");
      if (!thumb) return;
      if (width > 0 && height > 0) {
        thumb.style.aspectRatio = `${width} / ${height}`;
      } else {
        thumb.style.aspectRatio = "1 / 1";
      }
    },
    updateFilterBoundsFromItems(options = {}) {
      if (!this.filter) return;
      const { forceHighToMax = false } = options;
      const items = [...this.shell.querySelectorAll(".img-item")];
      const widths = items.map((x) => Utils.toInt(x.dataset.width, 0)).filter((
        n,
      ) => n > 0);
      const heights = items.map((x) => Utils.toInt(x.dataset.height, 0)).filter(
        (n) => n > 0,
      );

      const prevWidthMax = this.filter.widthMax;
      const prevHeightMax = this.filter.heightMax;

      const next = {
        widthMin: FILTER_DEFAULT_MIN,
        widthMax: Math.max(
          FILTER_DEFAULT_MAX,
          widths.length ? Math.max(...widths) : FILTER_DEFAULT_MIN,
        ),
        heightMin: FILTER_DEFAULT_MIN,
        heightMax: Math.max(
          FILTER_DEFAULT_MAX,
          heights.length ? Math.max(...heights) : FILTER_DEFAULT_MIN,
        ),
      };

      this.filter.widthMin = next.widthMin;
      this.filter.widthMax = next.widthMax;
      this.filter.heightMin = next.heightMin;
      this.filter.heightMax = next.heightMax;

      this.filter.widthLow = Utils.clamp(
        this.filter.widthLow,
        next.widthMin,
        next.widthMax,
      );
      this.filter.heightLow = Utils.clamp(
        this.filter.heightLow,
        next.heightMin,
        next.heightMax,
      );

      if (forceHighToMax || this.filter.widthHigh >= prevWidthMax) {
        this.filter.widthHigh = next.widthMax;
      } else {
        this.filter.widthHigh = Utils.clamp(
          this.filter.widthHigh,
          this.filter.widthLow,
          next.widthMax,
        );
      }

      if (forceHighToMax || this.filter.heightHigh >= prevHeightMax) {
        this.filter.heightHigh = next.heightMax;
      } else {
        this.filter.heightHigh = Utils.clamp(
          this.filter.heightHigh,
          this.filter.heightLow,
          next.heightMax,
        );
      }

      for (const dim of ["width", "height"]) {
        const min = this.filter[`${dim}Min`];
        const max = this.filter[`${dim}Max`];
        const lowSlider = this.shell.querySelector(
          `input[data-dim="${dim}"][data-kind="low"]`,
        );
        const highSlider = this.shell.querySelector(
          `input[data-dim="${dim}"][data-kind="high"]`,
        );
        const lowInput = this.shell.querySelector(
          `input[data-dim="${dim}"][data-kind="low-input"]`,
        );
        const highInput = this.shell.querySelector(
          `input[data-dim="${dim}"][data-kind="high-input"]`,
        );
        if (lowSlider) {
          lowSlider.min = String(min);
          lowSlider.max = String(max);
        }
        if (highSlider) {
          highSlider.min = String(min);
          highSlider.max = String(max);
        }
        if (lowInput) {
          lowInput.min = String(min);
          lowInput.max = String(max);
        }
        if (highInput) {
          highInput.min = String(min);
          highInput.max = String(max);
        }
        this.syncFilterControls(dim);
      }

      this.applyFilters();
      this.refreshFilterSummary();
    },
    async probeOriginalMeta() {
      if (this.metaProbeStarted) return;
      this.metaProbeStarted = true;
      // 原图探测已停用：尺寸/大小/格式优先从页面上下文文本解析，避免触发原图流量。
      this.updateFilterBoundsFromItems({ forceHighToMax: true });
      this.refreshFilterSummary();
      console.info(`${ZIP_LOG_TAG} Dimension probe is disabled.`);
    },
    addProgress() {
      if (!this.footer) return;
      const left = document.createElement("div");
      left.id = "img-footer-left";
      const status = document.createElement("div");
      status.id = "img-preload-status";
      status.textContent = "预加载中...";
      const grid = document.createElement("div");
      grid.id = "img-footer-progress-grid";
      grid.className = "img-progress-grid";
      left.append(status, grid);
      this.footer.appendChild(left);
      this.progressStatus = status;
      this.progressGrid = grid;
      this.refreshProgressTiles();
    },
    formatEtaSeconds(seconds) {
      const sec = Math.max(0, Math.ceil(seconds));
      const min = Math.floor(sec / 60);
      const rest = sec % 60;
      if (min <= 0) return `${rest}秒`;
      if (rest === 0) return `${min}分`;
      return `${min}分${rest}秒`;
    },
    syncStatusText(text) {
      if (this.progressStatus) this.progressStatus.textContent = text;
      if (this.trayStatus) this.trayStatus.textContent = text;
    },
    updateProgress(finished, total, meta = null) {
      UI.refreshProgressTiles();
      const queueSize = Utils.toInt(meta?.queueSize, 0);
      const rateLimit = Utils.toInt(meta?.rateLimit, 0);
      const etaSeconds = rateLimit > 0 ? (queueSize / rateLimit) * 60 : 0;
      const etaText = this.formatEtaSeconds(etaSeconds);
      const queueText = rateLimit > 0
        ? ` | 队列 ${queueSize} | 预计等待 ${etaText}`
        : "";
      const text = `下载中 ${finished}/${total}${queueText}`;
      this.downloadStatusText = text;
      this.syncStatusText(text);
    },
    clearDownloadStatusText() {
      this.downloadStatusText = "";
      this.refreshProgressTiles();
    },
    addButtons() {
      if (!this.footer) return;
      const right = document.createElement("div");
      right.id = "img-footer-right";

      const rateWrap = document.createElement("label");
      rateWrap.className = "download-rate-wrap";
      rateWrap.textContent = "每分钟下载次数";

      const rateInput = document.createElement("input");
      rateInput.type = "number";
      rateInput.min = "1";
      rateInput.max = "60";
      rateInput.step = "1";
      rateInput.value = String(this.downloadRateLimit);
      rateInput.title = "请输入 1-60 之间的整数";
      rateInput.addEventListener("input", () => {
        const v = Utils.toInt(rateInput.value, this.downloadRateLimit);
        this.downloadRateLimit = Utils.clamp(v, 1, 60);
      });
      rateInput.addEventListener("blur", () => {
        this.downloadRateLimit = this.getDownloadRateLimit();
      });
      rateWrap.appendChild(rateInput);

      const randomWrap = document.createElement("label");
      randomWrap.className = "download-rate-wrap";
      randomWrap.textContent = "每次随机间隔上限 (秒)";

      const randomInput = document.createElement("input");
      randomInput.type = "number";
      randomInput.min = "0";
      randomInput.max = "20";
      randomInput.step = "1";
      randomInput.value = String(this.randomDelayMaxSeconds);
      randomInput.title = "请输入 0-20 之间的整数";
      randomInput.addEventListener("input", () => {
        const v = Utils.toInt(randomInput.value, this.randomDelayMaxSeconds);
        this.randomDelayMaxSeconds = Utils.clamp(v, 0, 20);
      });
      randomInput.addEventListener("blur", () => {
        this.randomDelayMaxSeconds = this.getRandomDelayMaxSeconds();
      });
      randomWrap.appendChild(randomInput);

      const timeoutWrap = document.createElement("label");
      timeoutWrap.className = "download-rate-wrap";
      timeoutWrap.textContent = "单图超时 (秒)";

      const timeoutInput = document.createElement("input");
      timeoutInput.type = "number";
      timeoutInput.min = "10";
      timeoutInput.max = "600";
      timeoutInput.step = "1";
      timeoutInput.value = String(this.downloadTimeoutSeconds);
      timeoutInput.title = "请输入 10-600 之间的整数";
      timeoutInput.addEventListener("input", () => {
        const v = Utils.toInt(timeoutInput.value, this.downloadTimeoutSeconds);
        this.downloadTimeoutSeconds = Utils.clamp(v, 10, 600);
      });
      timeoutInput.addEventListener("blur", () => {
        this.downloadTimeoutSeconds = this.getDownloadTimeoutSeconds();
      });
      timeoutWrap.appendChild(timeoutInput);

      const downloadBtn = document.createElement("button");
      downloadBtn.textContent = "全部下载";
      downloadBtn.onclick = DownloadManager.downloadSelected.bind(
        DownloadManager,
      );
      right.append(rateWrap, randomWrap, timeoutWrap, downloadBtn);
      this.downloadBtn = downloadBtn;
      this.rateInput = rateInput;
      this.randomDelayInput = randomInput;
      this.timeoutInput = timeoutInput;
      this.retryBtn = null;
      this.footerRight = right;
      this.footer.appendChild(right);
      this.refreshProgressTiles();
    },
    getDownloadRateLimit() {
      if (!this.rateInput) return this.downloadRateLimit;
      const value = Utils.toInt(this.rateInput.value, this.downloadRateLimit);
      const clamped = Utils.clamp(value, 1, 60);
      this.rateInput.value = String(clamped);
      this.downloadRateLimit = clamped;
      return clamped;
    },
    getRandomDelayMaxSeconds() {
      if (!this.randomDelayInput) return this.randomDelayMaxSeconds;
      const value = Utils.toInt(
        this.randomDelayInput.value,
        this.randomDelayMaxSeconds,
      );
      const clamped = Utils.clamp(value, 0, 20);
      this.randomDelayInput.value = String(clamped);
      this.randomDelayMaxSeconds = clamped;
      return clamped;
    },
    getDownloadTimeoutSeconds() {
      if (!this.timeoutInput) return this.downloadTimeoutSeconds;
      const value = Utils.toInt(
        this.timeoutInput.value,
        this.downloadTimeoutSeconds,
      );
      const clamped = Utils.clamp(value, 10, 600);
      this.timeoutInput.value = String(clamped);
      this.downloadTimeoutSeconds = clamped;
      return clamped;
    },
    bindRetry() {
      this.panel.onclick = null;

      this.panel.onchange = (e) => {
        const checkbox = e.target.closest('.img-item input[type="checkbox"]');
        if (!checkbox) return;
        const item = checkbox.closest(".img-item");
        if (!item) return;
        this.setItemSelected(item, checkbox.checked);
      };

      this.panel.addEventListener("click", (e) => {
        const item = e.target.closest(".img-item");
        if (!item) return;
        if (e.target.closest(".img-status")) return;
        const checkbox = item.querySelector('input[type="checkbox"]');
        checkbox.checked = !checkbox.checked;
        this.setItemSelected(item, checkbox.checked);
      });
    },
    setItemSelected(item, selected) {
      item.dataset.selected = selected ? "true" : "false";
      this.refreshProgressTiles();
    },
    getTileState(item) {
      const checkbox = item.querySelector('input[type="checkbox"]');
      if (!checkbox?.checked) return "unselected";
      if (item.dataset.thumbReady !== "true") return "loading";
      if (item.dataset.status === "success") return "success";
      if (item.dataset.status === "failed") return "failed";
      return "pending";
    },
    refreshProgressTiles() {
      if (!this.shell) return;
      const allItems = [...this.shell.querySelectorAll(".img-item")];
      const visibleItems = allItems.filter((item) =>
        item.style.display !== "none"
      );
      const selectedVisibleItems = visibleItems.filter((item) => {
        const checkbox = item.querySelector('input[type="checkbox"]');
        return !!checkbox?.checked;
      });
      const totalVisible = visibleItems.length;
      const loadedVisible =
        visibleItems.filter((item) => item.dataset.thumbReady === "true")
          .length;
      const selectedVisibleCount = selectedVisibleItems.length;

      const totalAll = allItems.length;
      const preloadDoneAll =
        allItems.filter((item) => item.dataset.thumbReady === "true").length;
      const preloadReady = totalAll === 0 || preloadDoneAll === totalAll;

      const renderTiles = (container) => {
        if (!container) return;
        container.innerHTML = "";
        visibleItems.forEach((item) => {
          const tile = document.createElement("div");
          tile.className = "img-progress-tile";
          tile.dataset.state = this.getTileState(item);
          container.appendChild(tile);
        });
      };

      renderTiles(this.progressGrid);
      renderTiles(this.trayGrid);

      const preloadText = preloadReady
        ? `已加载 ${loadedVisible}/${totalVisible}`
        : `预加载中 ${loadedVisible}/${totalVisible}`;
      const defaultText = `${preloadText} | 已选择 ${selectedVisibleCount}`;
      this.syncStatusText(this.downloadStatusText || defaultText);
      if (this.downloadBtn) {
        this.downloadBtn.disabled = !preloadReady;
        this.downloadBtn.title = preloadReady
          ? ""
          : "请等待所有图片预加载完成后再开始下载";
      }
      if (this.retryBtn) {
        this.retryBtn.disabled = !preloadReady;
      }
      if (this.tray) {
        this.tray.classList.toggle("with-data", this.hasRendered);
      }
    },
    updateItemProgress(item, loaded, total, lengthComputable) {
      const fill = item.querySelector(".img-progress-fill");
      const label = item.querySelector(".img-progress-text");
      const current = Number(item.dataset.progress || "0");
      let ratio = current;

      if (lengthComputable && total > 0) {
        ratio = Math.min(1, loaded / total);
      } else {
        const step = Number(item.dataset.indeterminateStep || "0") + 1;
        item.dataset.indeterminateStep = String(step);
        ratio = Math.min(0.9, Math.max(current, (step % 18) / 20));
      }

      item.dataset.progress = String(ratio);
      fill.style.transform = `scaleY(${ratio})`;
      fill.style.background =
        "linear-gradient(to top, rgba(154,222,169,0.55), rgba(154,222,169,0.15))";
      if (label) label.textContent = `${Math.round(ratio * 100)}%`;
      this.refreshProgressTiles();
    },
    markItemDownloading(item) {
      item.dataset.status = "downloading";
      const status = item.querySelector(".img-status");
      if (status) status.textContent = "下载中...";
      this.refreshProgressTiles();
    },
    markItemSuccess(item) {
      item.dataset.status = "success";
      item.dataset.progress = "1";
      const fill = item.querySelector(".img-progress-fill");
      const label = item.querySelector(".img-progress-text");
      const status = item.querySelector(".img-status");
      fill.style.transform = "scaleY(1)";
      fill.style.background =
        "linear-gradient(to top, rgba(144,210,160,0.72), rgba(144,210,160,0.26))";
      if (label) label.textContent = "100%";
      if (status) status.textContent = "下载失败，队列重试中";
      this.refreshProgressTiles();
    },
    markItemFailed(item) {
      item.dataset.status = "failed";
      item.dataset.progress = "1";
      const fill = item.querySelector(".img-progress-fill");
      const label = item.querySelector(".img-progress-text");
      fill.style.transform = "scaleY(1)";
      fill.style.background =
        "linear-gradient(to top, rgba(233,166,166,0.72), rgba(233,166,166,0.24))";
      if (label) label.textContent = "重试中";
      const status = item.querySelector(".img-status");
      if (status) status.textContent = "下载失败，队列重试中";
      this.refreshProgressTiles();
    },
    resetItemForDownload(item) {
      item.dataset.progress = "0";
      item.dataset.indeterminateStep = "0";
      item.dataset.status = "pending";
      const fill = item.querySelector(".img-progress-fill");
      const label = item.querySelector(".img-progress-text");
      const status = item.querySelector(".img-status");
      fill.style.transform = "scaleY(0)";
      fill.style.background =
        "linear-gradient(to top, rgba(154,222,169,0.55), rgba(154,222,169,0.15))";
      if (label) label.textContent = "0%";
      if (status) status.textContent = "下载失败，队列重试中";
      this.refreshProgressTiles();
    },
  };

  const DownloadManager = {
    currentFiles: new WeakMap(),
    throttleFactory: null,
    throttledDownload: null,
    throttledDownloadLimit: 0,
    throttledRandomDelayMaxSeconds: -1,
    async loadThrottleFactoryFromResource() {
      if (typeof GM_getResourceText !== "function") return null;
      const esmCode = GM_getResourceText(P_THROTTLE_RESOURCE_KEY);
      if (!esmCode || typeof esmCode !== "string") return null;

      const blob = new Blob([esmCode], { type: "text/javascript" });
      const blobUrl = URL.createObjectURL(blob);
      try {
        const mod = await import(blobUrl);
        const factory = mod?.default || mod;
        return typeof factory === "function" ? factory : null;
      } finally {
        URL.revokeObjectURL(blobUrl);
      }
    },
    async loadThrottleFactory() {
      if (this.throttleFactory) return this.throttleFactory;

      let factory = (typeof GLOBAL_SCOPE.pThrottle === "function" &&
        GLOBAL_SCOPE.pThrottle) ||
        null;

      if (!factory) {
        factory = await this.loadThrottleFactoryFromResource();
      }

      if (!factory) {
        const mod = await import(P_THROTTLE_MODULE_URL);
        factory = mod?.default || mod;
      }

      if (typeof factory !== "function") {
        throw new Error("p-throttle factory is not available");
      }
      this.throttleFactory = factory;
      return factory;
    },
    async ensureThrottledDownload(limitPerMinute, randomDelayMaxSeconds) {
      const limit = Utils.clamp(Utils.toInt(limitPerMinute, 20), 1, 60);
      const randomMax = Utils.clamp(
        Utils.toInt(randomDelayMaxSeconds, 10),
        0,
        20,
      );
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
          console.info(
            `${ZIP_LOG_TAG} Download request delayed by throttle (limit=${limit}/min).`,
          );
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
    },
    async runRateLimitedBatch(items, prefix) {
      const limitPerMinute = UI.getDownloadRateLimit();
      const randomDelayMaxSeconds = UI.getRandomDelayMaxSeconds();
      const timeoutSeconds = UI.getDownloadTimeoutSeconds();
      const timeoutMs = timeoutSeconds * 1000;
      const throttledDownload = await this.ensureThrottledDownload(
        limitPerMinute,
        randomDelayMaxSeconds,
      );
      console.info(
        `${ZIP_LOG_TAG} Rate limit enabled: ${limitPerMinute} download starts per minute, random delay=0-${randomDelayMaxSeconds}s, timeout=${timeoutSeconds}s.`,
      );

      let success = 0;
      const total = items.length;
      const downloadedFiles = [];
      let totalAttempts = 0;

      const queue = items.map((item, i) => ({
        item,
        filename: this.resolveFileName(item.dataset.original, i, prefix),
        attempts: 0,
        done: false,
      }));

      let inFlight = 0;
      const workerCount = Math.max(1, Math.min(3, total));

      UI.updateProgress(0, total, {
        queueSize: queue.length,
        rateLimit: limitPerMinute,
      });

      const workers = new Array(workerCount).fill(0).map(async () => {
        while (success < total) {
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
            const file = await throttledDownload(
              job.item,
              job.filename,
              timeoutMs,
            );
            if (job.done) continue;
            job.done = true;
            this.currentFiles.set(job.item, file);
            downloadedFiles.push(file);
            UI.markItemSuccess(job.item);
            success++;
          } catch {
            if (!job.done) {
              this.currentFiles.delete(job.item);
              UI.markItemFailed(job.item);
              queue.push(job);
            }
          } finally {
            inFlight = Math.max(0, inFlight - 1);
            UI.updateProgress(success, total, {
              queueSize: queue.length + inFlight,
              rateLimit: limitPerMinute,
            });
          }
        }
      });

      try {
        await Promise.all(workers);
        return { success, failed: 0, downloadedFiles, totalAttempts };
      } finally {
        UI.clearDownloadStatusText();
      }
    },
    saveBlob(blob, filename) {
      console.info(
        `${ZIP_LOG_TAG} saveBlob: ${filename} (${Utils.formatMB(blob.size)})`,
      );
      const blobUrl = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = blobUrl;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(blobUrl);
      console.info(`${ZIP_LOG_TAG} Download triggered: ${filename}`);
    },
    uniqueName(filename, seen) {
      if (!seen.has(filename)) {
        seen.add(filename);
        return filename;
      }
      const dot = filename.lastIndexOf(".");
      const base = dot > 0 ? filename.slice(0, dot) : filename;
      const ext = dot > 0 ? filename.slice(dot) : "";
      let i = 1;
      let candidate = `${base}(${i})${ext}`;
      while (seen.has(candidate)) {
        i++;
        candidate = `${base}(${i})${ext}`;
      }
      seen.add(candidate);
      return candidate;
    },
    resolveFileName(url, index, prefix = "image") {
      try {
        const parsed = new URL(url);
        const raw = parsed.pathname.split("/").pop() || "";
        const decoded = decodeURIComponent(raw);
        const sanitized = Utils.sanitizeFileName(decoded);
        if (sanitized) return sanitized;
      } catch {
        // ignore and use fallback below
      }
      return `${prefix}_${index + 1}${this.ext(url)}`;
    },
    getSelectedItems() {
      return [...UI.panel.querySelectorAll(".img-item")].filter((item) =>
        item.querySelector("input").checked
      );
    },
    getSelectedCachedFiles(items) {
      const files = [];
      for (const item of items) {
        const file = this.currentFiles.get(item);
        if (!file) return null;
        files.push(file);
      }
      return files;
    },
    async downloadOne(
      item,
      filename,
      timeoutMs = DOWNLOAD_TIMEOUT_DEFAULT_SECONDS * 1000,
    ) {
      UI.markItemDownloading(item);
      const blob = await createDownloadTask(item.dataset.original, {
        timeoutMs,
        onProgress: ({ loaded, total, lengthComputable }) => {
          UI.updateItemProgress(item, loaded, total, lengthComputable);
        },
      })();
      UI.updateItemProgress(item, blob.size, blob.size, true);
      console.debug(`${ZIP_LOG_TAG} Downloaded: ${filename}`);
      return { blob, filename };
    },
    async downloadSingle(item, filename) {
      const file = await this.downloadOne(item, filename);
      this.saveBlob(file.blob, file.filename);
      await new Promise((r) => setTimeout(r, 100));
    },
    async generateZipAndDownload(files, outputTarget) {
      console.info(
        `${ZIP_LOG_TAG} Starting ZIP generation for ${files.length} files...`,
      );

      try {
        const startTime = performance.now();

        // Stage 1: Prepare metadata only
        console.info(`${ZIP_LOG_TAG} [1/4] Preparing ZIP metadata...`);
        let totalSize = 0;

        // Stage 2: Scan files
        console.info(`${ZIP_LOG_TAG} [2/4] Scanning ${files.length} files...`);
        const addStart = performance.now();
        files.forEach((file) => {
          totalSize += file.blob.size;
        });
        const addTime = performance.now() - addStart;
        console.info(
          `${ZIP_LOG_TAG}     Files added in ${
            addTime.toFixed(0)
          }ms, total size: ${Utils.formatMB(totalSize)}`,
        );

        // Stage 3: Generate ZIP output via zip.js only
        console.info(`${ZIP_LOG_TAG} [3/4] Generating ZIP output...`);
        const genStart = performance.now();
        const restoreCompat = patchZipJsRuntimeCompat();
        let zipBlob = null;
        try {
          const onEntry = (entry) => {
            console.info(
              `${ZIP_LOG_TAG} [3/4] Added ${
                entry.index + 1
              }/${entry.total}: ${entry.name} (${Utils.formatMB(entry.bytes)})`,
            );
          };

          if (outputTarget?.mode === "file-system-stream") {
            console.info(
              `${ZIP_LOG_TAG} [3/4] Using zip.js + File System Access streaming output...`,
            );
            await buildZipWithZipJsFileStream(
              files,
              this.uniqueName.bind(this),
              outputTarget.handle,
              onEntry,
            );
          } else {
            console.info(
              `${ZIP_LOG_TAG} [3/4] Using zip.js Blob output fallback...`,
            );
            zipBlob = await buildZipWithZipJsBlob(
              files,
              this.uniqueName.bind(this),
              onEntry,
            );
          }
        } finally {
          restoreCompat();
        }

        const genTime = performance.now() - genStart;
        if (zipBlob) {
          console.info(
            `${ZIP_LOG_TAG}     ZIP generated in ${
              (genTime / 1000).toFixed(3)
            }s, size: ${Utils.formatMB(zipBlob.size)}`,
          );
        } else {
          console.info(
            `${ZIP_LOG_TAG}     ZIP streamed to disk in ${
              (genTime / 1000).toFixed(3)
            }s`,
          );
        }

        // Stage 4: Download
        console.info(`${ZIP_LOG_TAG} [4/4] Finalizing output...`);
        if (zipBlob) {
          this.saveBlob(
            zipBlob,
            outputTarget?.zipName || `images_${Date.now()}.zip`,
          );
        } else {
          console.info(
            `${ZIP_LOG_TAG} [4/4] Streaming file is already written to selected path.`,
          );
        }

        const totalTime = performance.now() - startTime;
        console.info(
          `${ZIP_LOG_TAG} ✓ Complete! Total: ${
            (totalTime / 1000).toFixed(3)
          }s Files: ${files.length}`,
        );
        return true;
      } catch (err) {
        console.error(`${ZIP_LOG_TAG} ✗ ZIP generation failed:`, err.message);
        return false;
      }
    },
    async downloadSelected() {
      console.info(`${ZIP_LOG_TAG} Download started...`);

      if (!ZIPJS_AVAILABLE) {
        alert("zip.js 未加载成功，无法打包 ZIP");
        return;
      }

      const allItems = [...UI.shell.querySelectorAll(".img-item")];
      const preloadDone =
        allItems.filter((item) => item.dataset.thumbReady === "true").length;
      if (allItems.length > 0 && preloadDone < allItems.length) {
        alert(
          `图片仍在预加载中（${preloadDone}/${allItems.length}），请稍后再开始下载`,
        );
        return;
      }

      const items = this.getSelectedItems();

      if (items.length === 0) {
        alert("没有选中图片");
        return;
      }

      let success = 0, failed = 0;
      const downloadedFiles = [];
      let totalAttempts = 0;

      items.forEach((item) => UI.resetItemForDownload(item));

      try {
        const result = await this.runRateLimitedBatch(items, "image");
        success = result.success;
        failed = result.failed;
        totalAttempts = result.totalAttempts || result.success;
        downloadedFiles.push(...result.downloadedFiles);
      } catch (err) {
        console.error(`${ZIP_LOG_TAG} Failed to initialize p-throttle:`, err);
        alert("下载限流组件加载失败，请稍后重试");
        return;
      }

      if (downloadedFiles.length > 0) {
        const zipName = `images_${Date.now()}.zip`;
        const outputTarget = await prepareZipOutputTarget(zipName);
        if (!outputTarget) {
          alert("已取消保存位置选择，本次 ZIP 打包已中止");
          return;
        }
        console.info(
          `${ZIP_LOG_TAG} Output target mode: ${outputTarget.mode}`,
        );
        await this.generateZipAndDownload(downloadedFiles, outputTarget);
      }

      alert(`下载完成：成功 ${success}，总尝试 ${totalAttempts}`);
    },
    async retryFailed() {
      const allItems = [...UI.shell.querySelectorAll(".img-item")];
      const preloadDone =
        allItems.filter((item) => item.dataset.thumbReady === "true").length;
      if (allItems.length > 0 && preloadDone < allItems.length) {
        alert(
          `图片仍在预加载中（${preloadDone}/${allItems.length}），请稍后再重试`,
        );
        return;
      }
      const failedItems = [
        ...UI.panel.querySelectorAll('.img-item[data-status="failed"]'),
      ].filter((item) => item.querySelector("input").checked);
      if (failedItems.length === 0) {
        alert("没有失败项");
        return;
      }

      failedItems.forEach((item) => UI.resetItemForDownload(item));
      try {
        await this.runRateLimitedBatch(failedItems, "retry");
      } catch (err) {
        console.error(`${ZIP_LOG_TAG} Failed to initialize p-throttle:`, err);
        alert("下载限流组件加载失败，请稍后重试");
        return;
      }

      const selectedItems = this.getSelectedItems();
      const stillFailed =
        selectedItems.filter((item) => item.dataset.status === "failed").length;
      if (stillFailed > 0) {
        alert(`重试完成，但仍有 ${stillFailed} 张失败，暂不打包 ZIP。`);
        return;
      }

      const filesForZip = this.getSelectedCachedFiles(selectedItems);
      if (!filesForZip || filesForZip.length === 0) {
        alert("重试完成，但可打包文件不足，请重新点击全部下载。");
        return;
      }

      const zipName = `images_${Date.now()}.zip`;
      const outputTarget = await prepareZipOutputTarget(zipName);
      if (!outputTarget) {
        alert("已取消保存位置选择，本次 ZIP 打包已中止");
        return;
      }
      console.info(`${ZIP_LOG_TAG} Output target mode: ${outputTarget.mode}`);
      await this.generateZipAndDownload(filesForZip, outputTarget);
      alert("失败项重试完成，已开始 ZIP 打包");
    },
    ext(url) {
      const m = url.match(/\.(jpg|jpeg|png|webp|gif|bmp|avif|webm)(\?|$)/i);
      return m ? "." + m[1] : ".jpg";
    },
  };

  UI.init();
})();
