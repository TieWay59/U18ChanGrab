// ==UserScript==
// @name         Image Original Downloader Pro
// @namespace    https://tampermonkey.net/
// @version      0.7.0
// @description  Image downloader with zip.js streaming backend
// @match        https://u18chan.com/board/*
// @require      https://cdn.jsdelivr.net/npm/@zip.js/zip.js@2.6.40/dist/zip.min.js
// @grant        GM_addStyle
// @grant        GM_xmlhttpRequest
// @connect      *

// ==/UserScript==

(function () {
  "use strict";

  const ZIP_LOG_TAG = "[IODP-ZIP]";
  const ZIP_MIME = "application/zip";
  const ZIPJS = globalThis.zip;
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
  };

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
      typeof globalThis.showSaveFilePicker === "function" &&
      typeof globalThis.TransformStream === "function"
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
      const handle = await globalThis.showSaveFilePicker({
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
  };

  const ImageCollector = {
    collect() {
      const imgs = Array.from(document.images);
      const results = imgs.map((img) => {
        const original = ImageStrategy.extract(img);
        if (!original) return null;
        return { thumb: img.src, original };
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
          onProgress?.(finished, total);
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
    const { onProgress } = options;
    return () =>
      new Promise((resolve, reject) => {
        GM_xmlhttpRequest({
          url,
          method: "GET",
          responseType: "blob",
          timeout: 15000,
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

  const UI = {
    panel: null,
    init() {
      GM_addStyle(`
        #img-panel{position:fixed;inset:0;background:#fff;z-index:999999;overflow:auto;display:none;}
        #img-flow{display:flex;flex-wrap:wrap;align-items:flex-start;gap:12px;padding:12px;}
        .img-item{position:relative;display:flex;align-items:center;justify-content:center;border:1px solid #ddd;background:#fff;padding:8px;cursor:pointer;overflow:hidden;min-height:140px;min-width:140px;transition:opacity .2s ease,border-color .2s ease;}
        .img-item input{display:none;}
        .img-item[data-selected="false"]{opacity:0.48;}
        .img-progress-fill{position:absolute;inset:0;z-index:0;background:linear-gradient(to top, rgba(154,222,169,0.55), rgba(154,222,169,0.15));transform-origin:bottom;transform:scaleY(0);transition:transform .18s ease, background .18s ease;}
        .img-thumb{position:relative;z-index:2;height:120px;display:flex;align-items:center;justify-content:center;background:#fff;padding:3px;}
        .img-item img{height:120px;width:auto;object-fit:contain;display:block;}
        .img-progress-text{position:absolute;left:8px;bottom:6px;z-index:3;font-size:11px;line-height:1;color:#2a2a2a;background:rgba(255,255,255,0.72);padding:1px 4px;border-radius:4px;}
        .img-status{position:absolute;inset:0;z-index:4;background:rgba(255,255,255,0.62);color:#d34b4b;font-size:16px;font-weight:bold;display:none;align-items:center;justify-content:center;cursor:pointer;text-align:center;padding:8px;}
        .img-item[data-status="failed"] .img-status{display:flex;}
        .img-item[data-status="downloading"]{border-color:#99c5a5;}
        .img-item[data-status="success"]{border-color:#8dbf99;}
        .img-item[data-status="failed"]{border-color:#d6a3a3;}
      `);
      this.panel = document.createElement("div");
      this.panel.id = "img-panel";
      document.body.appendChild(this.panel);
      this.createEntryButton();
    },
    createEntryButton() {
      const btn = document.createElement("button");
      btn.textContent = "原图下载";
      Object.assign(btn.style, {
        position: "fixed",
        right: "20px",
        bottom: "20px",
        zIndex: 999999,
      });
      btn.onclick = () => this.toggle();
      document.body.appendChild(btn);
    },
    toggle() {
      if (this.panel.style.display === "block") {
        this.panel.style.display = "none";
        return;
      }
      this.render();
      this.panel.style.display = "block";
    },
    render() {
      this.panel.innerHTML = "";
      const images = ImageCollector.collect();
      const flow = document.createElement("div");
      flow.id = "img-flow";
      this.panel.appendChild(flow);
      images.forEach((item) => {
        const el = document.createElement("div");
        el.className = "img-item";
        el.dataset.status = "pending";
        el.dataset.selected = "true";
        el.dataset.progress = "0";
        el.dataset.indeterminateStep = "0";
        el.dataset.original = item.original;

        const checkbox = document.createElement("input");
        checkbox.type = "checkbox";
        checkbox.checked = true;

        const fill = document.createElement("div");
        fill.className = "img-progress-fill";

        const thumb = document.createElement("div");
        thumb.className = "img-thumb";

        const img = document.createElement("img");
        img.src = item.thumb;

        const status = document.createElement("div");
        status.className = "img-status";
        status.textContent = "下载失败，点击重试";

        const progressText = document.createElement("div");
        progressText.className = "img-progress-text";
        progressText.textContent = "0%";

        thumb.appendChild(img);
        el.append(checkbox, fill, thumb, progressText, status);
        flow.appendChild(el);
      });
      this.addProgress();
      this.addButtons();
      this.bindRetry();
    },
    addProgress() {
      const wrap = document.createElement("div");
      wrap.style.position = "fixed";
      wrap.style.left = "20px";
      wrap.style.bottom = "90px";
      wrap.style.width = "300px";
      wrap.style.height = "16px";
      wrap.style.border = "1px solid #ccc";
      const bar = document.createElement("div");
      bar.id = "img-progress-bar";
      bar.style.height = "100%";
      bar.style.width = "0%";
      bar.style.background = "#4caf50";
      wrap.appendChild(bar);
      this.panel.appendChild(wrap);
    },
    updateProgress(finished, total) {
      const bar = document.getElementById("img-progress-bar");
      if (bar) bar.style.width = `${Math.round((finished / total) * 100)}%`;
    },
    addButtons() {
      const downloadBtn = document.createElement("button");
      downloadBtn.textContent = "全部下载";
      Object.assign(downloadBtn.style, {
        position: "fixed",
        left: "20px",
        bottom: "20px",
      });
      downloadBtn.onclick = DownloadManager.downloadSelected.bind(
        DownloadManager,
      );
      this.panel.appendChild(downloadBtn);
      const retryBtn = document.createElement("button");
      retryBtn.textContent = "重新下载失败项";
      Object.assign(retryBtn.style, {
        position: "fixed",
        left: "120px",
        bottom: "20px",
      });
      retryBtn.onclick = DownloadManager.retryFailed.bind(DownloadManager);
      this.panel.appendChild(retryBtn);
    },
    bindRetry() {
      this.panel.onclick = async (e) => {
        const status = e.target.closest(".img-status");
        if (!status) return;
        const item = status.closest(".img-item");
        if (!item || item.dataset.status !== "failed") return;
        status.textContent = "重试中...";
        try {
          const index = [...this.panel.querySelectorAll(".img-item")].indexOf(
            item,
          );
          const filename = DownloadManager.resolveFileName(
            item.dataset.original,
            index,
            "retry",
          );
          const file = await withRetry(
            () => DownloadManager.downloadOne(item, filename),
            2,
          )();
          DownloadManager.currentFiles.set(item, file);
          UI.markItemSuccess(item);
          const selected = DownloadManager.getSelectedItems();
          const pendingFailed = selected.filter((x) => x.dataset.status === "failed").length;
          if (pendingFailed === 0) {
            console.info(
              `${ZIP_LOG_TAG} All selected images are ready after retry. You can continue to ZIP.`,
            );
          }
        } catch (err) {
          UI.markItemFailed(item);
          status.textContent = "下载失败，点击重试";
        }
      };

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
      fill.style.background = "linear-gradient(to top, rgba(154,222,169,0.55), rgba(154,222,169,0.15))";
      if (label) label.textContent = `${Math.round(ratio * 100)}%`;
    },
    markItemDownloading(item) {
      item.dataset.status = "downloading";
      const status = item.querySelector(".img-status");
      if (status) status.textContent = "下载中...";
    },
    markItemSuccess(item) {
      item.dataset.status = "success";
      item.dataset.progress = "1";
      const fill = item.querySelector(".img-progress-fill");
      const label = item.querySelector(".img-progress-text");
      const status = item.querySelector(".img-status");
      fill.style.transform = "scaleY(1)";
      fill.style.background = "linear-gradient(to top, rgba(144,210,160,0.72), rgba(144,210,160,0.26))";
      if (label) label.textContent = "100%";
      if (status) status.textContent = "下载失败，点击重试";
    },
    markItemFailed(item) {
      item.dataset.status = "failed";
      item.dataset.progress = "1";
      const fill = item.querySelector(".img-progress-fill");
      const label = item.querySelector(".img-progress-text");
      fill.style.transform = "scaleY(1)";
      fill.style.background = "linear-gradient(to top, rgba(233,166,166,0.72), rgba(233,166,166,0.24))";
      if (label) label.textContent = "失败";
    },
    resetItemForDownload(item) {
      item.dataset.progress = "0";
      item.dataset.indeterminateStep = "0";
      item.dataset.status = "pending";
      const fill = item.querySelector(".img-progress-fill");
      const label = item.querySelector(".img-progress-text");
      const status = item.querySelector(".img-status");
      fill.style.transform = "scaleY(0)";
      fill.style.background = "linear-gradient(to top, rgba(154,222,169,0.55), rgba(154,222,169,0.15))";
      if (label) label.textContent = "0%";
      if (status) status.textContent = "下载失败，点击重试";
    },
  };

  const DownloadManager = {
    currentFiles: new WeakMap(),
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
    async downloadOne(item, filename) {
      UI.markItemDownloading(item);
      const blob = await createDownloadTask(item.dataset.original, {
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

      const items = this.getSelectedItems();

      if (items.length === 0) {
        alert("没有选中图片");
        return;
      }

      let success = 0, failed = 0;
      const downloadedFiles = [];

      items.forEach((item) => UI.resetItemForDownload(item));

      const tasks = items.map((item, i) => {
        const filename = this.resolveFileName(
          item.dataset.original,
          i,
          "image",
        );
        return async () => {
          try {
            const file = await withRetry(
              () => this.downloadOne(item, filename),
              2,
            )();
            this.currentFiles.set(item, file);
            downloadedFiles.push(file);
            UI.markItemSuccess(item);
            success++;
          } catch (err) {
            this.currentFiles.delete(item);
            UI.markItemFailed(item);
            failed++;
          }
        };
      });

      await promisePool(tasks, 3, UI.updateProgress);

      if (failed > 0) {
        console.warn(
          `${ZIP_LOG_TAG} ${failed} selected image(s) failed. ZIP generation blocked.`,
        );
        alert(`有 ${failed} 张图片下载失败，已停止 ZIP 打包。请先重试失败项。`);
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

      alert(`下载完成：成功 ${success}，失败 ${failed}`);
    },
    async retryFailed() {
      const failedItems = [
        ...UI.panel.querySelectorAll('.img-item[data-status="failed"]'),
      ].filter((item) => item.querySelector("input").checked);
      if (failedItems.length === 0) {
        alert("没有失败项");
        return;
      }
      const tasks = failedItems.map((item, i) => {
        const filename = this.resolveFileName(
          item.dataset.original,
          i,
          "retry",
        );
        return withRetry(async () => {
          UI.resetItemForDownload(item);
          const file = await this.downloadOne(item, filename);
          this.currentFiles.set(item, file);
          UI.markItemSuccess(item);
        }, 2);
      });
      await promisePool(tasks, 3, UI.updateProgress);

      const selectedItems = this.getSelectedItems();
      const stillFailed = selectedItems.filter((item) => item.dataset.status === "failed").length;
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
