// @ts-nocheck: legacy migrated UI is intentionally dynamic and will be typed incrementally.
import {
  DOWNLOAD_TIMEOUT_DEFAULT_SECONDS,
  FILTER_DEFAULT_MAX,
  FILTER_DEFAULT_MIN,
  THUMB_INNER_GAP_REM,
  ZIP_LOG_TAG,
} from './constants.ts';
import { ImageCollector, warmupLazyThumbnails } from './image.ts';
import { fetchImageBlob } from './network.ts';
import { GM_addStyle } from './gm.ts';
import { Utils } from './utils.ts';

export class ImageDownloaderUI {
  panel = null;
  shell = null;
  tray = null;
  trayToggle = null;
  trayStatus = null;
  trayGrid = null;
  listContainer = null;
  footer = null;
  downloadBtn = null;
  progressStatus = null;
  progressGrid = null;
  footerRight = null;
  rateInput = null;
  randomDelayInput = null;
  timeoutInput = null;
  filter = null;
  thumbnailScale = 100;
  downloadRateLimit = 20;
  randomDelayMaxSeconds = 10;
  downloadTimeoutSeconds = DOWNLOAD_TIMEOUT_DEFAULT_SECONDS;
  downloadStatusText = '';
  hasRendered = false;
  downloadHandler = null;

  setDownloadHandler(handler) {
    this.downloadHandler = handler;
  }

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
    this.panel = document.createElement('div');
    this.panel.id = 'img-panel';
    this.shell = document.createElement('div');
    this.shell.id = 'img-shell';
    this.panel.appendChild(this.shell);
    this.panel.addEventListener('mousedown', (e) => {
      if (e.target === this.panel) this.close();
    });
    document.body.appendChild(this.panel);
    this.createTray();
  }

  createTray() {
    const tray = document.createElement('div');
    tray.id = 'img-tray';

    const btn = document.createElement('button');
    btn.id = 'img-tray-toggle';
    btn.textContent = '原图下载';
    btn.onclick = () => this.toggle();

    const status = document.createElement('div');
    status.id = 'img-tray-status';
    status.textContent = '等待打开';

    const grid = document.createElement('div');
    grid.id = 'img-tray-grid';
    grid.className = 'img-progress-grid';

    tray.append(btn, status, grid);
    this.tray = tray;
    this.trayToggle = btn;
    this.trayStatus = status;
    this.trayGrid = grid;
    document.body.appendChild(tray);
  }

  toggle() {
    if (this.panel.style.display === 'block') {
      this.close();
      return;
    }
    if (!this.hasRendered) this.render();
    this.panel.style.display = 'block';
    if (this.tray) this.tray.style.display = 'none';
  }

  close() {
    this.panel.style.display = 'none';
    this.refreshProgressTiles();
    if (this.tray) this.tray.style.display = 'flex';
  }

  render() {
    this.shell.innerHTML = '';
    this.listContainer = null;
    this.footer = null;
    this.footerRight = null;
    this.progressStatus = null;
    this.progressGrid = null;
    this.rateInput = null;
    this.randomDelayInput = null;
    this.timeoutInput = null;

    warmupLazyThumbnails();

    const closeBtn = document.createElement('button');
    closeBtn.id = 'img-shell-close';
    closeBtn.textContent = '收缩';
    closeBtn.onclick = () => this.close();
    this.shell.appendChild(closeBtn);

    const images = ImageCollector.collect();
    this.createFilter(images);
    const listContainer = document.createElement('div');
    listContainer.id = 'img-list-container';
    this.listContainer = listContainer;
    const flow = document.createElement('div');
    flow.id = 'img-flow';
    listContainer.appendChild(flow);
    this.shell.appendChild(listContainer);
    images.forEach((item) => {
      const el = document.createElement('div');
      el.className = 'img-item';
      el.dataset.status = 'pending';
      el.dataset.selected = 'true';
      el.dataset.thumbReady = 'false';
      el.dataset.progress = '0';
      el.dataset.indeterminateStep = '0';
      el.dataset.original = item.original;
      el.dataset.width = String(item.width || 0);
      el.dataset.height = String(item.height || 0);

      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.checked = true;

      const fill = document.createElement('div');
      fill.className = 'img-progress-fill';

      const thumb = document.createElement('div');
      thumb.className = 'img-thumb';

      const img = document.createElement('img');
      const thumbCandidates = Utils.uniqBy([item.thumb].filter(Boolean), (x) => x);
      let thumbIndex = 0;
      let objectUrl = '';
      let preloadSettled = false;
      if (thumbCandidates.length > 0) {
        img.src = thumbCandidates[thumbIndex];
      }

      const markThumbReady = () => {
        if (preloadSettled) return;
        preloadSettled = true;
        el.dataset.thumbReady = 'true';
        this.refreshProgressTiles();
      };

      const triggerNextFallback = async () => {
        thumbIndex += 1;
        if (thumbIndex < thumbCandidates.length) {
          img.src = thumbCandidates[thumbIndex];
          console.warn(`${ZIP_LOG_TAG} Thumbnail fallback used: ${thumbCandidates[thumbIndex]}`);
          return;
        }

        if (!item.thumb) {
          const status = el.querySelector('.img-status');
          if (status) status.textContent = '预览不可用';
          markThumbReady();
          return;
        }
        try {
          const blob = await fetchImageBlob(item.thumb, 10000);
          if (objectUrl) URL.revokeObjectURL(objectUrl);
          objectUrl = URL.createObjectURL(blob);
          img.src = objectUrl;
          console.warn(`${ZIP_LOG_TAG} Thumbnail blob preview fallback used.`);
        } catch {
          markThumbReady();
        }
      };

      img.onload = () => {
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

      const status = document.createElement('div');
      status.className = 'img-status';
      status.textContent = '下载失败，点击重试';

      if (thumbCandidates.length === 0) {
        img.alt = '预览不可用';
        status.textContent = '预览不可用';
        markThumbReady();
      }

      const progressText = document.createElement('div');
      progressText.className = 'img-progress-text';
      progressText.textContent = '0%';

      const format = document.createElement('div');
      format.className = 'img-format';
      format.textContent = (item.format || 'unknown').toUpperCase();

      const meta = document.createElement('div');
      meta.className = 'img-meta';
      meta.textContent = this.formatSizeText(item.width || 0, item.height || 0);

      const fileSize = document.createElement('div');
      fileSize.className = 'img-file-size';
      fileSize.textContent = this.formatFileSizeText(item.fileSizeText, item.fileSizeBytes);

      this.updateThumbAspect(el, item.width || 0, item.height || 0);
      thumb.appendChild(img);
      el.append(checkbox, fill, thumb, progressText, format, fileSize, meta, status);
      flow.appendChild(el);
    });

    this.hasRendered = true;

    this.applyFilters();
    this.refreshProgressTiles();
    this.createFooter();
    this.addProgress();
    this.addButtons();
    this.bindRetry();
  }

  createFooter() {
    const footer = document.createElement('div');
    footer.id = 'img-footer';
    this.footer = footer;
    this.shell.appendChild(footer);
  }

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

    const wrap = document.createElement('div');
    wrap.id = 'img-filter';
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

    wrap.addEventListener('input', (e) => this.onFilterInput(e));
    wrap.addEventListener('click', (e) => this.onFilterAction(e));
    this.shell.appendChild(wrap);
    this.syncFilterControls('width');
    this.syncFilterControls('height');
    this.applyThumbnailScale();
    this.refreshFilterSummary();
    this.updateSliderZIndex('width', this.filter.widthLow, this.filter.widthHigh);
    this.updateSliderZIndex('height', this.filter.heightLow, this.filter.heightHigh);
  }

  onFilterInput(e) {
    const target = e.target;
    if (!(target instanceof HTMLInputElement)) return;
    if (target.dataset.kind === 'zoom') {
      this.thumbnailScale = Utils.clamp(Utils.toInt(target.value, 100), 25, 500);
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

    if (kind === 'low') {
      this.filter[lowKey] = Utils.clamp(Utils.toInt(target.value, min), min, this.filter[highKey]);
    } else if (kind === 'high') {
      const newHigh = Utils.clamp(Utils.toInt(target.value, max), this.filter[lowKey], max);
      this.filter[highKey] = newHigh;
      this.updateSliderZIndex(dim, this.filter[lowKey], newHigh);
    } else if (kind === 'low-input') {
      this.filter[lowKey] = Utils.clamp(Utils.toInt(target.value, min), min, this.filter[highKey]);
    } else if (kind === 'high-input') {
      const newHigh = Utils.clamp(Utils.toInt(target.value, max), this.filter[lowKey], max);
      this.filter[highKey] = newHigh;
      this.updateSliderZIndex(dim, this.filter[lowKey], newHigh);
    } else {
      return;
    }

    this.syncFilterControls(dim);
    this.applyFilters();
    this.refreshFilterSummary();
  }

  onFilterAction(e) {
    const btn = e.target.closest('button.filter-btn');
    if (!btn) return;
    const kind = btn.dataset.kind;
    if (kind === 'select-visible') {
      this.selectVisibleItems(true);
    } else if (kind === 'invert-visible') {
      this.invertVisibleItems();
    }
  }

  getVisibleItems() {
    if (!this.shell) return [];
    return [...this.shell.querySelectorAll('.img-item')].filter((item) =>
      item.style.display !== 'none'
    );
  }

  getAllItems() {
    if (!this.shell) return [];
    return [...this.shell.querySelectorAll('.img-item')];
  }

  getSelectedItems() {
    return this.getAllItems().filter((item) => item.querySelector('input')?.checked);
  }

  selectVisibleItems(selected) {
    const visibleItems = this.getVisibleItems();
    visibleItems.forEach((item) => {
      const checkbox = item.querySelector('input[type="checkbox"]');
      if (!checkbox) return;
      checkbox.checked = selected;
      this.setItemSelected(item, selected);
    });
    this.refreshFilterSummary();
  }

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
  }

  updateSliderZIndex(dim, low, high) {
    if (!this.shell) return;
    const highSlider = this.shell.querySelector(`input[data-dim="${dim}"][data-kind="high"]`);
    const lowSlider = this.shell.querySelector(`input[data-dim="${dim}"][data-kind="low"]`);
    if (!highSlider || !lowSlider) return;

    if (high <= low) {
      highSlider.style.zIndex = '4';
      lowSlider.style.zIndex = '5';
    } else {
      highSlider.style.zIndex = '';
      lowSlider.style.zIndex = '';
    }
  }

  applyThumbnailScale() {
    if (!this.shell) return;
    this.shell.style.setProperty('--thumb-scale', String(this.thumbnailScale / 100));
    const value = this.shell.querySelector('#thumb-zoom-value');
    if (value) value.textContent = `${this.thumbnailScale}%`;
  }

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
    const lowSlider = this.shell.querySelector(`input[data-dim="${dim}"][data-kind="low"]`);
    const highSlider = this.shell.querySelector(`input[data-dim="${dim}"][data-kind="high"]`);
    const lowInput = this.shell.querySelector(`input[data-dim="${dim}"][data-kind="low-input"]`);
    const highInput = this.shell.querySelector(`input[data-dim="${dim}"][data-kind="high-input"]`);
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

    const activeBar = this.shell.querySelector(`.range-active[data-dim="${dim}"]`);
    if (activeBar) {
      const min = displayMin;
      const max = displayMax;
      const span = Math.max(1, max - min);
      const left = ((displayLow - min) / span) * 100;
      const right = ((displayHigh - min) / span) * 100;
      activeBar.style.left = `${left}%`;
      activeBar.style.width = `${Math.max(0, right - left)}%`;
    }

    this.updateSliderZIndex(dim, low, high);
  }

  applyFilters() {
    if (!this.filter) return;
    const items = [...this.shell.querySelectorAll('.img-item')];
    for (const item of items) {
      const width = Utils.toInt(item.dataset.width, 0);
      const height = Utils.toInt(item.dataset.height, 0);
      if (width <= 0 || height <= 0) {
        item.style.display = '';
        continue;
      }
      const widthPass = width >= this.filter.widthLow && width <= this.filter.widthHigh;
      const heightPass = height >= this.filter.heightLow && height <= this.filter.heightHigh;
      const passed = widthPass && heightPass;
      item.style.display = passed ? '' : 'none';
      if (!passed) {
        const checkbox = item.querySelector('input[type="checkbox"]');
        if (checkbox?.checked) {
          checkbox.checked = false;
          this.setItemSelected(item, false);
        }
      }
    }
    this.refreshProgressTiles();
  }

  refreshFilterSummary() {
    if (!this.filter) return;
    const summary = this.shell.querySelector('#img-filter-summary');
    if (!summary) return;
    const total = this.shell.querySelectorAll('.img-item').length;
    const visibleItems = this.getVisibleItems();
    const visible = visibleItems.length;
    const selectedVisible = visibleItems.filter((item) => {
      const checkbox = item.querySelector('input[type="checkbox"]');
      return !!checkbox?.checked;
    }).length;
    summary.textContent =
      `显示 ${visible} / ${total}，已选 ${selectedVisible}，宽度 ${this.filter.widthLow}-${this.filter.widthHigh}px，高度 ${this.filter.heightLow}-${this.filter.heightHigh}px`;
  }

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
  }

  formatSizeText(width, height) {
    if (width > 0 && height > 0) return `${width} x ${height}`;
    return '尺寸未知';
  }

  formatFileSizeText(fileSizeText, fileSizeBytes) {
    if (fileSizeText) return fileSizeText;
    if (fileSizeBytes > 0) return Utils.formatMB(fileSizeBytes);
    return '大小未知';
  }

  updateThumbAspect(item, width, height) {
    const thumb = item.querySelector('.img-thumb');
    if (!thumb) return;
    if (width > 0 && height > 0) {
      thumb.style.aspectRatio = `${width} / ${height}`;
    } else {
      thumb.style.aspectRatio = '1 / 1';
    }
  }

  addProgress() {
    if (!this.footer) return;
    const left = document.createElement('div');
    left.id = 'img-footer-left';
    const status = document.createElement('div');
    status.id = 'img-preload-status';
    status.textContent = '预加载中...';
    const grid = document.createElement('div');
    grid.id = 'img-footer-progress-grid';
    grid.className = 'img-progress-grid';
    left.append(status, grid);
    this.footer.appendChild(left);
    this.progressStatus = status;
    this.progressGrid = grid;
    this.refreshProgressTiles();
  }

  formatEtaSeconds(seconds) {
    const sec = Math.max(0, Math.ceil(seconds));
    const min = Math.floor(sec / 60);
    const rest = sec % 60;
    if (min <= 0) return `${rest}秒`;
    if (rest === 0) return `${min}分`;
    return `${min}分${rest}秒`;
  }

  syncStatusText(text) {
    if (this.progressStatus) this.progressStatus.textContent = text;
    if (this.trayStatus) this.trayStatus.textContent = text;
  }

  updateProgress(finished, total, meta = null) {
    this.refreshProgressTiles();
    const queueSize = Utils.toInt(meta?.queueSize, 0);
    const rateLimit = Utils.toInt(meta?.rateLimit, 0);
    const etaSeconds = rateLimit > 0 ? (queueSize / rateLimit) * 60 : 0;
    const etaText = this.formatEtaSeconds(etaSeconds);
    const queueText = rateLimit > 0 ? ` | 队列 ${queueSize} | 预计等待 ${etaText}` : '';
    const text = `下载中 ${finished}/${total}${queueText}`;
    this.downloadStatusText = text;
    this.syncStatusText(text);
  }

  clearDownloadStatusText() {
    this.downloadStatusText = '';
    this.refreshProgressTiles();
  }

  addButtons() {
    if (!this.footer) return;
    const right = document.createElement('div');
    right.id = 'img-footer-right';

    const rateWrap = document.createElement('label');
    rateWrap.className = 'download-rate-wrap';
    rateWrap.textContent = '每分钟下载次数';

    const rateInput = document.createElement('input');
    rateInput.type = 'number';
    rateInput.min = '1';
    rateInput.max = '60';
    rateInput.step = '1';
    rateInput.value = String(this.downloadRateLimit);
    rateInput.title = '请输入 1-60 之间的整数';
    rateInput.addEventListener('input', () => {
      const v = Utils.toInt(rateInput.value, this.downloadRateLimit);
      this.downloadRateLimit = Utils.clamp(v, 1, 60);
    });
    rateInput.addEventListener('blur', () => {
      this.downloadRateLimit = this.getDownloadRateLimit();
    });
    rateWrap.appendChild(rateInput);

    const randomWrap = document.createElement('label');
    randomWrap.className = 'download-rate-wrap';
    randomWrap.textContent = '每次随机间隔上限 (秒)';

    const randomInput = document.createElement('input');
    randomInput.type = 'number';
    randomInput.min = '0';
    randomInput.max = '20';
    randomInput.step = '1';
    randomInput.value = String(this.randomDelayMaxSeconds);
    randomInput.title = '请输入 0-20 之间的整数';
    randomInput.addEventListener('input', () => {
      const v = Utils.toInt(randomInput.value, this.randomDelayMaxSeconds);
      this.randomDelayMaxSeconds = Utils.clamp(v, 0, 20);
    });
    randomInput.addEventListener('blur', () => {
      this.randomDelayMaxSeconds = this.getRandomDelayMaxSeconds();
    });
    randomWrap.appendChild(randomInput);

    const timeoutWrap = document.createElement('label');
    timeoutWrap.className = 'download-rate-wrap';
    timeoutWrap.textContent = '单图超时 (秒)';

    const timeoutInput = document.createElement('input');
    timeoutInput.type = 'number';
    timeoutInput.min = '10';
    timeoutInput.max = '600';
    timeoutInput.step = '1';
    timeoutInput.value = String(this.downloadTimeoutSeconds);
    timeoutInput.title = '请输入 10-600 之间的整数';
    timeoutInput.addEventListener('input', () => {
      const v = Utils.toInt(timeoutInput.value, this.downloadTimeoutSeconds);
      this.downloadTimeoutSeconds = Utils.clamp(v, 10, 600);
    });
    timeoutInput.addEventListener('blur', () => {
      this.downloadTimeoutSeconds = this.getDownloadTimeoutSeconds();
    });
    timeoutWrap.appendChild(timeoutInput);

    const downloadBtn = document.createElement('button');
    downloadBtn.textContent = '全部下载';
    downloadBtn.onclick = async () => {
      if (this.downloadHandler) {
        await this.downloadHandler();
      }
    };

    right.append(rateWrap, randomWrap, timeoutWrap, downloadBtn);
    this.downloadBtn = downloadBtn;
    this.rateInput = rateInput;
    this.randomDelayInput = randomInput;
    this.timeoutInput = timeoutInput;
    this.footerRight = right;
    this.footer.appendChild(right);
    this.refreshProgressTiles();
  }

  getDownloadRateLimit() {
    if (!this.rateInput) return this.downloadRateLimit;
    const value = Utils.toInt(this.rateInput.value, this.downloadRateLimit);
    const clamped = Utils.clamp(value, 1, 60);
    this.rateInput.value = String(clamped);
    this.downloadRateLimit = clamped;
    return clamped;
  }

  getRandomDelayMaxSeconds() {
    if (!this.randomDelayInput) return this.randomDelayMaxSeconds;
    const value = Utils.toInt(this.randomDelayInput.value, this.randomDelayMaxSeconds);
    const clamped = Utils.clamp(value, 0, 20);
    this.randomDelayInput.value = String(clamped);
    this.randomDelayMaxSeconds = clamped;
    return clamped;
  }

  getDownloadTimeoutSeconds() {
    if (!this.timeoutInput) return this.downloadTimeoutSeconds;
    const value = Utils.toInt(this.timeoutInput.value, this.downloadTimeoutSeconds);
    const clamped = Utils.clamp(value, 10, 600);
    this.timeoutInput.value = String(clamped);
    this.downloadTimeoutSeconds = clamped;
    return clamped;
  }

  bindRetry() {
    this.panel.onclick = null;

    this.panel.onchange = (e) => {
      const checkbox = e.target.closest('.img-item input[type="checkbox"]');
      if (!checkbox) return;
      const item = checkbox.closest('.img-item');
      if (!item) return;
      this.setItemSelected(item, checkbox.checked);
    };

    this.panel.addEventListener('click', (e) => {
      const item = e.target.closest('.img-item');
      if (!item) return;
      if (e.target.closest('.img-status')) return;
      const checkbox = item.querySelector('input[type="checkbox"]');
      checkbox.checked = !checkbox.checked;
      this.setItemSelected(item, checkbox.checked);
    });
  }

  setItemSelected(item, selected) {
    item.dataset.selected = selected ? 'true' : 'false';
    this.refreshProgressTiles();
  }

  getTileState(item) {
    const checkbox = item.querySelector('input[type="checkbox"]');
    if (!checkbox?.checked) return 'unselected';
    if (item.dataset.thumbReady !== 'true') return 'loading';
    if (item.dataset.status === 'success') return 'success';
    if (item.dataset.status === 'failed') return 'failed';
    return 'pending';
  }

  refreshProgressTiles() {
    if (!this.shell) return;
    const allItems = [...this.shell.querySelectorAll('.img-item')];
    const visibleItems = allItems.filter((item) => item.style.display !== 'none');
    const selectedVisibleItems = visibleItems.filter((item) => {
      const checkbox = item.querySelector('input[type="checkbox"]');
      return !!checkbox?.checked;
    });
    const totalVisible = visibleItems.length;
    const loadedVisible = visibleItems.filter((item) => item.dataset.thumbReady === 'true').length;
    const selectedVisibleCount = selectedVisibleItems.length;

    const totalAll = allItems.length;
    const preloadDoneAll = allItems.filter((item) => item.dataset.thumbReady === 'true').length;
    const preloadReady = totalAll === 0 || preloadDoneAll === totalAll;

    const renderTiles = (container) => {
      if (!container) return;
      container.innerHTML = '';
      visibleItems.forEach((item) => {
        const tile = document.createElement('div');
        tile.className = 'img-progress-tile';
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
      this.downloadBtn.title = preloadReady ? '' : '请等待所有图片预加载完成后再开始下载';
    }
    if (this.tray) {
      this.tray.classList.toggle('with-data', this.hasRendered);
    }
  }

  updateItemProgress(item, loaded, total, lengthComputable) {
    const fill = item.querySelector('.img-progress-fill');
    const label = item.querySelector('.img-progress-text');
    const current = Number(item.dataset.progress || '0');
    let ratio = current;

    if (lengthComputable && total > 0) {
      ratio = Math.min(1, loaded / total);
    } else {
      const step = Number(item.dataset.indeterminateStep || '0') + 1;
      item.dataset.indeterminateStep = String(step);
      ratio = Math.min(0.9, Math.max(current, (step % 18) / 20));
    }

    item.dataset.progress = String(ratio);
    fill.style.transform = `scaleY(${ratio})`;
    fill.style.background =
      'linear-gradient(to top, rgba(154,222,169,0.55), rgba(154,222,169,0.15))';
    if (label) label.textContent = `${Math.round(ratio * 100)}%`;
    this.refreshProgressTiles();
  }

  markItemDownloading(item) {
    item.dataset.status = 'downloading';
    const status = item.querySelector('.img-status');
    if (status) status.textContent = '下载中...';
    this.refreshProgressTiles();
  }

  markItemSuccess(item) {
    item.dataset.status = 'success';
    item.dataset.progress = '1';
    const fill = item.querySelector('.img-progress-fill');
    const label = item.querySelector('.img-progress-text');
    const status = item.querySelector('.img-status');
    fill.style.transform = 'scaleY(1)';
    fill.style.background =
      'linear-gradient(to top, rgba(144,210,160,0.72), rgba(144,210,160,0.26))';
    if (label) label.textContent = '100%';
    if (status) status.textContent = '下载成功';
    this.refreshProgressTiles();
  }

  markItemFailed(item, isFinal = false) {
    item.dataset.status = 'failed';
    item.dataset.progress = '1';
    const fill = item.querySelector('.img-progress-fill');
    const label = item.querySelector('.img-progress-text');
    fill.style.transform = 'scaleY(1)';
    fill.style.background =
      'linear-gradient(to top, rgba(233,166,166,0.72), rgba(233,166,166,0.24))';
    if (label) label.textContent = isFinal ? '失败' : '重试中';
    const status = item.querySelector('.img-status');
    if (status) {
      status.textContent = isFinal ? '下载失败，已达最大重试次数' : '下载失败，队列重试中';
    }
    this.refreshProgressTiles();
  }

  resetItemForDownload(item) {
    item.dataset.progress = '0';
    item.dataset.indeterminateStep = '0';
    item.dataset.status = 'pending';
    const fill = item.querySelector('.img-progress-fill');
    const label = item.querySelector('.img-progress-text');
    const status = item.querySelector('.img-status');
    fill.style.transform = 'scaleY(0)';
    fill.style.background =
      'linear-gradient(to top, rgba(154,222,169,0.55), rgba(154,222,169,0.15))';
    if (label) label.textContent = '0%';
    if (status) status.textContent = '等待下载';
    this.refreshProgressTiles();
  }
}
