/*
 * 单页视图：canvas 渲染 + 三层高亮（全部句子 / 当前句 / 当前词）+ 可选文字层
 */
(function () {
  const MAX_CANVAS_PX = 4200; // 单边像素上限，防止超大页面占用过多内存

  function rectDiv(r, scale, cls) {
    const d = document.createElement('div');
    d.className = cls;
    d.style.left = (r.x * scale) + 'px';
    d.style.top = (r.y * scale) + 'px';
    d.style.width = (r.w * scale) + 'px';
    d.style.height = (r.h * scale) + 'px';
    return d;
  }

  class PageView {
    constructor(num) {
      this.num = num;
      this.scale = 0;
      this.req = 0;            // 渲染请求序号（用于丢弃过期结果）
      this.renderTask = null;
      this.textTask = null;
      this.rendered = false;
      this.textLayerDone = false;

      const el = document.createElement('div');
      el.className = 'page';
      el.dataset.page = String(num);

      this.canvas = document.createElement('canvas');
      this.canvas.className = 'page-canvas';

      this.hlAll = document.createElement('div');
      this.hlAll.className = 'hl-layer hl-all';
      this.hlActive = document.createElement('div');
      this.hlActive.className = 'hl-layer hl-active';
      this.hlWord = document.createElement('div');
      this.hlWord.className = 'hl-layer hl-word';
      this.textLayer = document.createElement('div');
      this.textLayer.className = 'textLayer';

      el.append(this.canvas, this.hlAll, this.hlActive, this.hlWord, this.textLayer);
      this.el = el;
    }

    setSize(w, h) {
      this.el.style.width = w + 'px';
      this.el.style.height = h + 'px';
    }

    cancelRender() {
      if (this.renderTask) {
        try { this.renderTask.cancel(); } catch (e) { /* noop */ }
        this.renderTask = null;
      }
    }

    /** 渲染页面到位图；返回 true 表示完成，false 表示被取消 */
    async render(page, scale) {
      this.cancelRender();
      const vp = page.getViewport({ scale: scale });
      let ratio = window.devicePixelRatio || 1;
      if (vp.width * ratio > MAX_CANVAS_PX) ratio = MAX_CANVAS_PX / vp.width;

      const w = Math.max(1, Math.floor(vp.width * ratio));
      const h = Math.max(1, Math.floor(vp.height * ratio));
      if (this.canvas.width !== w) this.canvas.width = w;
      if (this.canvas.height !== h) this.canvas.height = h;
      this.canvas.style.width = vp.width + 'px';
      this.canvas.style.height = vp.height + 'px';
      this.setSize(vp.width, vp.height);

      const ctx = this.canvas.getContext('2d', { alpha: false });
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, w, h);

      const task = page.render({
        canvasContext: ctx,
        viewport: vp,
        transform: ratio !== 1 ? [ratio, 0, 0, ratio, 0, 0] : null
      });
      this.renderTask = task;
      try {
        await task.promise;
      } catch (err) {
        if (err && err.name === 'RenderingCancelledException') return false;
        throw err;
      }
      this.renderTask = null;
      this.scale = scale;
      this.rendered = true;
      return true;
    }

    /** 可选文字层（用于鼠标选中复制），失败不影响阅读 */
    async renderText(page, scale, textContent) {
      this.cancelText();
      this.textLayer.replaceChildren();
      this.textLayer.style.setProperty('--scale-factor', String(scale));
      if (!window.pdfjsLib || !pdfjsLib.renderTextLayer || !textContent) return;
      try {
        const task = pdfjsLib.renderTextLayer({
          textContentSource: textContent,
          container: this.textLayer,
          viewport: page.getViewport({ scale: scale }),
          textDivs: []
        });
        this.textTask = task;
        await task.promise;
        this.textLayerDone = true;
      } catch (e) {
        console.warn('文字层渲染失败（不影响朗读）', e);
      }
    }

    cancelText() {
      if (this.textTask) {
        try { this.textTask.cancel(); } catch (e) { /* noop */ }
        this.textTask = null;
      }
    }

    paintAll(model, scale) {
      this.hlAll.replaceChildren();
      if (!model) return;
      const f = document.createDocumentFragment();
      for (let i = 0; i < model.sentences.length; i++) {
        const rects = TextModel.sentenceRects(model, i);
        for (const r of rects) f.appendChild(rectDiv(r, scale, 'hl-sent'));
      }
      this.hlAll.appendChild(f);
    }

    paintActive(model, scale, idx) {
      this.hlActive.replaceChildren();
      this.hlWord.replaceChildren();
      if (!model || idx == null || idx < 0) return;
      const f = document.createDocumentFragment();
      for (const r of TextModel.sentenceRects(model, idx)) f.appendChild(rectDiv(r, scale, 'hl-cur'));
      this.hlActive.appendChild(f);
    }

    paintWord(model, scale, s, e) {
      this.hlWord.replaceChildren();
      if (!model || s == null || e == null || e <= s) return;
      const f = document.createDocumentFragment();
      for (const r of TextModel.rectsForRange(model, s, e)) f.appendChild(rectDiv(r, scale, 'hl-w'));
      this.hlWord.appendChild(f);
    }

    clearHighlight() {
      this.hlActive.replaceChildren();
      this.hlWord.replaceChildren();
    }

    dispose() {
      this.cancelRender();
      this.cancelText();
      this.el.remove();
    }
  }

  window.PageView = PageView;
})();
