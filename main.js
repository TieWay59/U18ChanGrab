// ==UserScript==
// @name         Image Original Downloader Pro
// @namespace    https://tampermonkey.net/
// @version      0.5.0
// @description  High-performance image downloader with optimized ZIP generation
// @match        https://u18chan.com/board/*
// @require      https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js
// @grant        GM_addStyle
// @grant        GM_xmlhttpRequest
// @connect      *

// ==/UserScript==

(function () {
  "use strict";

  const ZIP_LOG_TAG = "[IODP-ZIP]";
  console.info(`${ZIP_LOG_TAG} ZIP core ready (native STORE writer).`);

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
  };

  const ZipStore = (() => {
    const textEncoder = new TextEncoder();
    const crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) {
        c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
      }
      crcTable[n] = c >>> 0;
    }

    function crc32(bytes) {
      let c = 0xffffffff;
      for (let i = 0; i < bytes.length; i++) {
        c = crcTable[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
      }
      return (c ^ 0xffffffff) >>> 0;
    }

    function dosTimeDate(date = new Date()) {
      const sec = Math.floor(date.getSeconds() / 2);
      const min = date.getMinutes();
      const hour = date.getHours();
      const day = date.getDate();
      const month = date.getMonth() + 1;
      const year = Math.max(1980, date.getFullYear());

      const dosTime = (hour << 11) | (min << 5) | sec;
      const dosDate = ((year - 1980) << 9) | (month << 5) | day;
      return { dosTime, dosDate };
    }

    function writeLocalHeader(nameBytes, meta) {
      const header = new Uint8Array(30 + nameBytes.length);
      const dv = new DataView(header.buffer);
      dv.setUint32(0, 0x04034b50, true);
      dv.setUint16(4, 20, true);
      dv.setUint16(6, 0x0800, true);
      dv.setUint16(8, 0, true);
      dv.setUint16(10, meta.dosTime, true);
      dv.setUint16(12, meta.dosDate, true);
      dv.setUint32(14, meta.crc, true);
      dv.setUint32(18, meta.size, true);
      dv.setUint32(22, meta.size, true);
      dv.setUint16(26, nameBytes.length, true);
      dv.setUint16(28, 0, true);
      header.set(nameBytes, 30);
      return header;
    }

    function writeCentralHeader(nameBytes, meta, localOffset) {
      const header = new Uint8Array(46 + nameBytes.length);
      const dv = new DataView(header.buffer);
      dv.setUint32(0, 0x02014b50, true);
      dv.setUint16(4, 20, true);
      dv.setUint16(6, 20, true);
      dv.setUint16(8, 0x0800, true);
      dv.setUint16(10, 0, true);
      dv.setUint16(12, meta.dosTime, true);
      dv.setUint16(14, meta.dosDate, true);
      dv.setUint32(16, meta.crc, true);
      dv.setUint32(20, meta.size, true);
      dv.setUint32(24, meta.size, true);
      dv.setUint16(28, nameBytes.length, true);
      dv.setUint16(30, 0, true);
      dv.setUint16(32, 0, true);
      dv.setUint16(34, 0, true);
      dv.setUint16(36, 0, true);
      dv.setUint32(38, 0, true);
      dv.setUint32(42, localOffset, true);
      header.set(nameBytes, 46);
      return header;
    }

    function writeEndRecord(entryCount, centralSize, centralOffset) {
      const end = new Uint8Array(22);
      const dv = new DataView(end.buffer);
      dv.setUint32(0, 0x06054b50, true);
      dv.setUint16(4, 0, true);
      dv.setUint16(6, 0, true);
      dv.setUint16(8, entryCount, true);
      dv.setUint16(10, entryCount, true);
      dv.setUint32(12, centralSize, true);
      dv.setUint32(16, centralOffset, true);
      dv.setUint16(20, 0, true);
      return end;
    }

    async function build(files, nameResolver) {
      const localParts = [];
      const centralParts = [];
      let offset = 0;
      const seen = new Set();
      const now = dosTimeDate(new Date());

      for (let i = 0; i < files.length; i++) {
        const f = files[i];
        const safeName = nameResolver(f.filename, seen);
        const nameBytes = textEncoder.encode(safeName);
        const data = new Uint8Array(await f.blob.arrayBuffer());
        const meta = {
          crc: crc32(data),
          size: data.length,
          dosTime: now.dosTime,
          dosDate: now.dosDate,
        };

        const localHeader = writeLocalHeader(nameBytes, meta);
        localParts.push(localHeader, data);

        const centralHeader = writeCentralHeader(nameBytes, meta, offset);
        centralParts.push(centralHeader);

        offset += localHeader.length + data.length;
      }

      const centralOffset = offset;
      let centralSize = 0;
      for (let i = 0; i < centralParts.length; i++) {
        centralSize += centralParts[i].length;
      }

      const endRecord = writeEndRecord(files.length, centralSize, centralOffset);
      return new Blob([...localParts, ...centralParts, endRecord], {
        type: "application/zip",
      });
    }

    return { build };
  })();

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
        `${ZIP_LOG_TAG} saveBlob: ${filename} (${(blob.size / 1024 / 1024).toFixed(2)} MB)`,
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
    async generateZipAndDownload(files) {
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
          `${ZIP_LOG_TAG}     Files added in ${addTime.toFixed(0)}ms, total size: ${(totalSize / 1024 / 1024).toFixed(2)} MB`,
        );

        // Stage 3: Generate ZIP blob
        console.info(`${ZIP_LOG_TAG} [3/4] Generating ZIP buffer (native STORE writer)...`);
        const genStart = performance.now();
        const zipBlob = await ZipStore.build(files, this.uniqueName.bind(this));
        
        const genTime = performance.now() - genStart;
        console.info(
          `${ZIP_LOG_TAG}     ZIP generated in ${(genTime / 1000).toFixed(3)}s, size: ${(zipBlob.size / 1024 / 1024).toFixed(2)} MB`,
        );

        // Stage 4: Download
        console.info(`${ZIP_LOG_TAG} [4/4] Triggering download...`);
        const zipName = `images_${Date.now()}.zip`;
        this.saveBlob(zipBlob, zipName);

        const totalTime = performance.now() - startTime;
        console.info(
          `${ZIP_LOG_TAG} ✓ Complete! Total: ${(totalTime / 1000).toFixed(3)}s Files: ${files.length}`,
        );
        return true;
      } catch (err) {
        console.error(`${ZIP_LOG_TAG} ✗ ZIP generation failed:`, err.message);
        return false;
      }
    },
    async downloadSelected() {
      console.info(`${ZIP_LOG_TAG} Download started...`);

      const items = [...UI.panel.querySelectorAll(".img-item")].filter((i) =>
        i.querySelector("input").checked
      );

      if (items.length === 0) {
        alert("没有选中图片");
        return;
      }

      let success = 0, failed = 0;
      const downloadedFiles = [];

      const tasks = items.map((item, i) => {
        const filename = this.resolveFileName(item.dataset.original, i, "image");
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
        await this.generateZipAndDownload(downloadedFiles);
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
        const filename = this.resolveFileName(item.dataset.original, i, "retry");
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
