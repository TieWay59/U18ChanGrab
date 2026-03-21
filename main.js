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

    return zipWriter.close();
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

  function createDownloadTask(url) {
    return () =>
      new Promise((resolve, reject) => {
        GM_xmlhttpRequest({
          url,
          method: "GET",
          responseType: "blob",
          timeout: 15000,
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
        .img-item{position:relative;height:140px;display:flex;align-items:center;justify-content:center;border:1px solid #ddd;background:#fafafa;padding:6px;}
        .img-item img{height:120px;width:auto;object-fit:contain;}
        .img-item input{position:absolute;top:6px;left:6px;}
        .img-status{position:absolute;inset:0;background:rgba(255,255,255,0.6);color:red;font-size:28px;font-weight:bold;display:none;align-items:center;justify-content:center;cursor:pointer;}
        .img-item[data-status="failed"] .img-status{display:flex;}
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
        el.dataset.original = item.original;
        const checkbox = document.createElement("input");
        checkbox.type = "checkbox";
        checkbox.checked = true;
        const img = document.createElement("img");
        img.src = item.thumb;
        const status = document.createElement("div");
        status.className = "img-status";
        status.textContent = "FAILED";
        el.append(checkbox, img, status);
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
        status.textContent = "Retrying...";
        try {
          const index = [...this.panel.querySelectorAll(".img-item")].indexOf(
            item,
          );
          const filename = DownloadManager.resolveFileName(
            item.dataset.original,
            index,
            "retry",
          );
          await withRetry(
            () => DownloadManager.downloadSingle(item, filename),
            2,
          )();
          item.dataset.status = "success";
          status.style.display = "none";
        } catch {
          status.textContent = "FAILED";
        }
      };
    },
  };

  const DownloadManager = {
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
    async downloadOne(item, filename) {
      const blob = await createDownloadTask(item.dataset.original)();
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

      const items = [...UI.panel.querySelectorAll(".img-item")].filter((i) =>
        i.querySelector("input").checked
      );

      if (items.length === 0) {
        alert("没有选中图片");
        return;
      }

      const zipName = `images_${Date.now()}.zip`;
      const outputTarget = await prepareZipOutputTarget(zipName);
      if (!outputTarget) {
        alert("已取消保存位置选择，本次下载已中止");
        return;
      }
      console.info(
        `${ZIP_LOG_TAG} Output target mode: ${outputTarget.mode}`,
      );

      let success = 0, failed = 0;
      const downloadedFiles = [];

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
            downloadedFiles.push(file);
            item.dataset.status = "success";
            success++;
          } catch (err) {
            item.dataset.status = "failed";
            item.querySelector(".img-status").textContent = "FAILED";
            failed++;
          }
        };
      });

      await promisePool(tasks, 3, UI.updateProgress);

      if (downloadedFiles.length > 0) {
        await this.generateZipAndDownload(downloadedFiles, outputTarget);
      }

      alert(`下载完成：成功 ${success}，失败 ${failed}`);
    },
    async retryFailed() {
      const failedItems = [
        ...UI.panel.querySelectorAll('.img-item[data-status="failed"]'),
      ];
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
          await this.downloadSingle(item, filename);
          item.dataset.status = "success";
          item.querySelector(".img-status").style.display = "none";
        }, 2);
      });
      await promisePool(tasks, 3, UI.updateProgress);
      alert("失败项重试完成");
    },
    ext(url) {
      const m = url.match(/\.(jpg|jpeg|png|webp|gif|bmp|avif|webm)(\?|$)/i);
      return m ? "." + m[1] : ".jpg";
    },
  };

  UI.init();
})();
