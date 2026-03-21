// ==UserScript==
// @name         Image Original Downloader Pro
// @namespace    https://tampermonkey.net/
// @version      0.4.2
// @description  Original image downloader with flow layout, concurrency, retry, progress, and batch zip generation to avoid blocking
// @match        https://u18chan.com/board/*
// @grant        GM_addStyle
// @grant        GM_xmlhttpRequest
// @connect      *

// ==/UserScript==

(function () {
  "use strict";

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
  };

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
          const filename = `retry_${index + 1}${
            DownloadManager.ext(item.dataset.original)
          }`;
          await withRetry(
            () => DownloadManager.downloadOne(item, filename),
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
    async downloadOne(item, filename) {
      const blob = await createDownloadTask(item.dataset.original)();
      const blobUrl = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = blobUrl;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(blobUrl);
      // 添加延迟避免浏览器同时下载过多
      await new Promise((r) => setTimeout(r, 100));
    },
    async downloadSelected() {
      const items = [...UI.panel.querySelectorAll(".img-item")].filter((i) =>
        i.querySelector("input").checked
      );
      if (items.length === 0) {
        alert("没有选中图片");
        return;
      }
      let success = 0, failed = 0;
      const tasks = items.map((item, i) => {
        const filename = `image_${i + 1}${this.ext(item.dataset.original)}`;
        return async () => {
          try {
            await withRetry(async () => {
              await this.downloadOne(item, filename);
              item.dataset.status = "success";
            }, 2)();
            success++;
          } catch (err) {
            item.dataset.status = "failed";
            item.querySelector(".img-status").textContent =
              err.message.includes("HTTP") ? err.message : "FAILED";
            failed++;
          }
        };
      });
      await promisePool(tasks, 3, UI.updateProgress);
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
        const filename = `retry_${i + 1}${this.ext(item.dataset.original)}`;
        return withRetry(async () => {
          await this.downloadOne(item, filename);
          item.dataset.status = "success";
          item.querySelector(".img-status").style.display = "none";
        }, 2);
      });
      await promisePool(tasks, 3, UI.updateProgress);
      alert("失败项重试完成");
    },
    ext(url) {
      const m = url.match(/\.(jpg|jpeg|png|webp|gif|bmp|avif)/i);
      return m ? "." + m[1] : ".jpg";
    },
  };

  UI.init();
})();
