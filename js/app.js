/*
 * PDF 朗读阅读器 —— 主控制器
 * 渲染调度 / 语音朗读 / 自动翻页 / 设置面板绑定
 */
(function () {
  'use strict';

  const $ = function (id) { return document.getElementById(id); };
  const sleep = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
  const clamp = function (v, lo, hi) { return Math.min(hi, Math.max(lo, v)); };

  const el = {
    app: $('app'), reader: $('reader'), pages: $('pages'), empty: $('empty'),
    panel: $('panel'), toast: $('toast'), dropMask: $('dropMask'),
    fileInput: $('fileInput'), docTitle: $('docTitle'),
    pageInput: $('pageInput'), pageCount: $('pageCount'),
    zoomLabel: $('zoomLabel'), zoomLabel2: $('zoomLabel2'), sizeHint: $('sizeHint'),
    voiceSelect: $('voiceSelect'), voiceHint: $('voiceHint'),
    nowText: $('nowText'), barFill: $('barFill'), stat: $('stat'),
    icoPlay: $('icoPlay'), icoPause: $('icoPause'),
    subtitle: $('subtitle'), subDone: $('subDone'), subCur: $('subCur'), subTodo: $('subTodo'),
    subTrans: $('subTrans'), translateHint: $('translateHint')
  };

  const FMT = {
    rate: function (v) { return v.toFixed(2) + 'x'; },
    pitch: function (v) { return v.toFixed(2); },
    volume: function (v) { return Math.round(v * 100) + '%'; },
    pageTurnDelay: function (v) { return v + ' ms'; },
    sentenceGap: function (v) { return v + ' ms'; },
    pageWidth: function (v) { return v + ' px'; },
    pageMargin: function (v) { return v + ' px'; },
    pageGap: function (v) { return v + ' px'; },
    skipRatio: function (v) { return Math.round(v * 100) + '%'; },
    highlightColor: function (v) { return v; },
    subtitleSize: function (v) { return v + ' px'; },
    subtitleBg: function (v) { return Math.round(v * 100) + '%'; }
  };

  const state = {
    pdf: null, numPages: 0, page: 1, fileName: '',
    models: new Map(),     // 页码 → 文本模型
    dims: new Map(),       // 页码 → {w,h}（scale=1）
    views: new Map(),      // 连续模式：页码 → PageView
    singleView: null,      // 单页模式视图
    baseW: 612, baseH: 792,
    scale: 1,
    playing: false, paused: false,
    sentIdx: -1,
    runToken: 0,           // 朗读流程令牌（用于中止异步链路）
    layoutToken: 0,        // 布局/渲染令牌
    raf: 0, cost: null, lastWordKey: '',
    io: null, scrollTimer: 0, resizeTimer: 0, toastTimer: 0,
    fitW: 0, fitH: 0, refitTimer: 0
  };

  /* ================= 启动 ================= */

  function setupWorker() {
    if (!window.pdfjsLib) return false;
    if (location.protocol === 'file:' && window.__PDFJS_WORKER_B64) {
      // file:// 下无法直接 new Worker('本地文件')，改用 Blob 副本
      const bin = atob(window.__PDFJS_WORKER_B64);
      const u8 = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
      pdfjsLib.GlobalWorkerOptions.workerSrc = URL.createObjectURL(new Blob([u8], { type: 'text/javascript' }));
    } else {
      pdfjsLib.GlobalWorkerOptions.workerSrc = 'vendor/pdfjs/pdf.worker.min.js';
    }
    return true;
  }

  function init() {
    if (!setupWorker()) { toast('PDF.js 未加载，请检查 vendor/pdfjs 目录'); return; }

    bindTabs();
    bindControls();
    bindToolbar();
    bindReader();
    bindKeys();
    bindDrop();

    applyTheme();
    applyHighlightColor();
    applySubtitleStyle();
    updateTranslateHint();
    syncControls(Settings.get());
    fillVoices();
    SpeechEngine.onVoicesChanged(fillVoices);
    updatePlayer();
    updateStat();

    if (!SpeechEngine.supported) {
      el.voiceHint.textContent = '当前浏览器不支持 Web Speech API，无法朗读（建议 Chrome / Edge）';
    }

    window.addEventListener('resize', function () {
      clearTimeout(state.resizeTimer);
      state.resizeTimer = setTimeout(function () { refit(false); }, 200);
    });

    // 阅读区尺寸变化（面板显隐、工具栏换行、窗口缩放、侧边栏等）→ 按当前缩放模式重排
    if (window.ResizeObserver) {
      new ResizeObserver(function () {
        clearTimeout(state.refitTimer);
        state.refitTimer = setTimeout(function () { refit(false); }, 160);
      }).observe(el.reader);
    }

    window.addEventListener('beforeunload', function () {
      savePos();
      SpeechEngine.cancel();
    });
  }

  /* ================= 设置面板 ================= */

  function bindTabs() {
    const tabs = document.querySelectorAll('.tab');
    tabs.forEach(function (t) {
      t.addEventListener('click', function () {
        tabs.forEach(function (x) {
          const on = x === t;
          x.classList.toggle('active', on);
          x.setAttribute('aria-selected', on ? 'true' : 'false');
        });
        const name = t.dataset.tab;
        $('tab-basic').hidden = name !== 'basic';
        $('tab-area').hidden = name !== 'area';
      });
    });
  }

  function bindControls() {
    document.querySelectorAll('[data-key]').forEach(function (input) {
      const key = input.dataset.key;
      const numeric = input.type === 'number' || input.type === 'range';
      const evt = (input.type === 'range' || input.type === 'color' || input.type === 'number') ? 'input' : 'change';
      input.addEventListener(evt, function () {
        let v;
        if (input.type === 'checkbox') v = input.checked;
        else if (numeric) { v = Number(input.value); if (!isFinite(v)) return; }
        else v = input.value;
        Settings.set({ [key]: v });
      });
    });

    Settings.onChange(function (s, patch) {
      syncControls(patch);
      applySettings(patch);
    });
  }

  function syncControls(patch) {
    document.querySelectorAll('[data-key]').forEach(function (input) {
      const k = input.dataset.key;
      if (!(k in patch)) return;
      if (input.type === 'checkbox') input.checked = !!patch[k];
      else if (input.type === 'number' && document.activeElement === input) return; // 不打断输入
      else input.value = patch[k];
    });
    document.querySelectorAll('[data-out]').forEach(function (out) {
      const k = out.dataset.out;
      if (!(k in patch)) return;
      out.textContent = FMT[k] ? FMT[k](patch[k]) : String(patch[k]);
    });
  }

  function applySettings(patch) {
    const keys = Object.keys(patch);
    if (!keys.length) return;

    if ('theme' in patch) applyTheme();
    if ('highlightColor' in patch) applyHighlightColor();
    if ('highlightAll' in patch) {
      const off = !patch.highlightAll;
      if (state.singleView) state.singleView.hlAll.classList.toggle('off', off);
      state.views.forEach(function (v) { v.hlAll.classList.toggle('off', off); });
    }
    if (['subtitle', 'subtitlePos', 'subtitleSize', 'subtitleBg', 'subtitleTranslate'].some(function (k) { return k in patch; })) {
      applySubtitleStyle();
      if ('subtitleTranslate' in patch) updateTranslateHint();
      const cur = currentSentenceText();
      if (cur) {
        if (Settings.get('subtitle')) showSubtitle(cur); else hideSubtitle();
      }
    }

    if ('skipHeaderFooter' in patch || 'skipRatio' in patch) {
      // 文本提取规则变化：清空模型并停止朗读
      state.models.clear();
      if (state.playing) { stop(); toast('文本提取规则已变更，朗读已停止'); }
      if (state.pdf) layout();
      return;
    }

    const needLayout = ['pageWidth', 'zoom', 'fitMode', 'layout', 'pageMargin', 'pageGap']
      .some(function (k) { return k in patch; });
    if (needLayout && state.pdf) layout();

    if ('voiceURI' in patch && state.playing && state.sentIdx >= 0) {
      // 换语音立即生效：重读当前句
      restartSentence();
    }
  }

  function applyTheme() {
    const t = Settings.get('theme');
    el.app.className = 'theme-' + (t === 'dark' ? 'dark' : 'light');
    $('btnTheme').textContent = t === 'dark' ? '浅色' : '深色';
  }

  function applyHighlightColor() {
    el.app.style.setProperty('--hl', Settings.get('highlightColor'));
  }

  /* ================= 字幕 ================= */

  const sub = { text: '', cache: new Map(), translators: new Map() };

  function applySubtitleStyle() {
    const s = Settings.get();
    el.app.style.setProperty('--sub-size', s.subtitleSize + 'px');
    el.app.style.setProperty('--sub-bg', String(s.subtitleBg));
    el.subtitle.classList.toggle('top', s.subtitlePos === 'top');
    if (!s.subtitle) hideSubtitle();
    // 字幕悬浮在内容之上，给滚动区留出余量避免遮挡末行
    const bottomPad = s.subtitle ? (s.subtitlePos === 'bottom' ? 150 : 40) : s.pageMargin;
    el.pages.style.paddingBottom = bottomPad + 'px';
  }

  function showSubtitle(text) {
    if (!Settings.get('subtitle') || !text) { hideSubtitle(); return; }
    sub.text = text;
    el.subtitle.hidden = false;
    setSubtitleProgress(0, null);
    maybeTranslate(text);
  }

  function setSubtitleProgress(ci, wr) {
    if (!sub.text) return;
    const s = wr ? wr[0] : 0;
    const e = wr ? wr[1] : 0;
    const done = sub.text.slice(0, s);
    const cur = sub.text.slice(s, e);
    const todo = sub.text.slice(e);
    if (el.subDone.textContent !== done) el.subDone.textContent = done;
    if (el.subCur.textContent !== cur) el.subCur.textContent = cur;
    if (el.subTodo.textContent !== todo) el.subTodo.textContent = todo;
  }

  function hideSubtitle() {
    sub.text = '';
    el.subtitle.hidden = true;
    el.subTrans.hidden = true;
    el.subTrans.textContent = '';
    el.subTrans.classList.remove('loading');
  }

  function updateTranslateHint() {
    const has = typeof window.Translator !== 'undefined';
    el.translateHint.textContent = has
      ? '可用：浏览器内置 Translator API 本地翻译（首次使用会下载语言包）'
      : '不可用：当前浏览器没有内置 Translator API（需新版 Chrome / Edge），仅显示原文字幕';
  }

  async function maybeTranslate(text) {
    const s = Settings.get();
    if (!s.subtitleTranslate || !text) { el.subTrans.hidden = true; return; }
    const lang = detectLang(text);
    if (lang.indexOf('zh') === 0) { el.subTrans.hidden = true; return; } // 已是中文，无需翻译
    const key = lang + '|' + text;
    if (sub.cache.has(key)) { renderTrans(text, sub.cache.get(key)); return; }

    el.subTrans.hidden = false;
    el.subTrans.classList.add('loading');
    el.subTrans.textContent = '翻译中…';
    try {
      const out = await translateText(text, lang.split('-')[0]);
      sub.cache.set(key, out);
      renderTrans(text, out);
    } catch (err) {
      if (sub.text !== text) return;
      el.subTrans.classList.remove('loading');
      el.subTrans.textContent = '翻译不可用：' + (err && err.message ? err.message : err);
    }
  }

  function renderTrans(text, out) {
    if (sub.text !== text) return; // 句子已切换，丢弃过期结果
    el.subTrans.hidden = false;
    el.subTrans.classList.remove('loading');
    el.subTrans.textContent = out;
  }

  async function translateText(text, srcLang) {
    if (typeof window.Translator === 'undefined') throw new Error('浏览器无内置 Translator API');
    const sourceLanguage = srcLang || 'en';
    const targetLanguage = 'zh';
    let tr = sub.translators.get(sourceLanguage);
    if (!tr) {
      if (typeof Translator.availability === 'function') {
        const st = await Translator.availability({ sourceLanguage: sourceLanguage, targetLanguage: targetLanguage });
        if (st === 'unavailable') throw new Error('语言包不可用（' + sourceLanguage + '→' + targetLanguage + '）');
      }
      tr = await Translator.create({
        sourceLanguage: sourceLanguage,
        targetLanguage: targetLanguage,
        monitor: function (m) {
          if (m && typeof m.addEventListener === 'function') {
            m.addEventListener('downloadprogress', function (e) {
              if (e && typeof e.loaded === 'number') {
                el.translateHint.textContent = '正在下载语言包：' + Math.round(e.loaded * 100) + '%';
              }
            });
          }
        }
      });
      sub.translators.set(sourceLanguage, tr);
    }
    return await tr.translate(text);
  }

  function fillVoices() {
    const vs = SpeechEngine.voices();
    const cur = Settings.get('voiceURI');
    const sel = el.voiceSelect;
    sel.replaceChildren();

    const auto = document.createElement('option');
    auto.value = '';
    auto.textContent = '自动（按文本语言匹配）';
    sel.appendChild(auto);

    const groups = { zh: [], en: [], other: [] };
    vs.forEach(function (v) {
      const base = (v.lang || '').split('-')[0];
      (base === 'zh' ? groups.zh : base === 'en' ? groups.en : groups.other).push(v);
    });
    const sortFn = function (a, b) { return (a.lang + a.name).localeCompare(b.lang + b.name); };
    const titles = { zh: '中文', en: 'English', other: '其他语言' };
    Object.keys(groups).forEach(function (g) {
      if (!groups[g].length) return;
      const og = document.createElement('optgroup');
      og.label = titles[g];
      groups[g].sort(sortFn).forEach(function (v) {
        const o = document.createElement('option');
        o.value = v.voiceURI;
        o.textContent = v.name + ' (' + v.lang + ')' + (v.localService ? '' : ' · 在线');
        og.appendChild(o);
      });
      sel.appendChild(og);
    });

    sel.value = cur;
    if (sel.value !== cur) sel.value = '';
    if (!vs.length) {
      el.voiceHint.textContent = '未检测到系统语音：可在 Windows「设置 → 时间和语言 → 语音」中添加语音包，或改用 Edge';
    } else {
      el.voiceHint.textContent = '共 ' + vs.length + ' 个可用语音；「自动」会按每句语言挑中文/英文语音';
    }
  }

  /* ================= 工具栏 / 交互绑定 ================= */

  function bindToolbar() {
    $('btnOpen').addEventListener('click', function () { el.fileInput.click(); });
    el.fileInput.addEventListener('change', function () {
      if (el.fileInput.files && el.fileInput.files[0]) openFile(el.fileInput.files[0]);
      el.fileInput.value = '';
    });

    $('btnPrevPage').addEventListener('click', function () { gotoPage(state.page - 1); });
    $('btnNextPage').addEventListener('click', function () { gotoPage(state.page + 1); });
    el.pageInput.addEventListener('change', function () {
      const n = parseInt(el.pageInput.value, 10);
      if (isFinite(n)) gotoPage(n);
      else updatePager();
    });

    $('btnZoomIn').addEventListener('click', function () { zoomBy(1.15); });
    $('btnZoomOut').addEventListener('click', function () { zoomBy(1 / 1.15); });
    $('btnZoomReset').addEventListener('click', function () { setViewZoom(100); });
    $('btnZoomIn2').addEventListener('click', function () { zoomBy(1.15); });
    $('btnZoomOut2').addEventListener('click', function () { zoomBy(1 / 1.15); });
    $('btnZoomReset2').addEventListener('click', function () { setViewZoom(100); });
    $('btnFitWidth').addEventListener('click', function () {
      Settings.set({ fitMode: Settings.get('fitMode') === 'fitWidth' ? 'pageWidth' : 'fitWidth' });
    });
    $('btnFitPage').addEventListener('click', function () {
      Settings.set({ fitMode: Settings.get('fitMode') === 'fitPage' ? 'pageWidth' : 'fitPage' });
    });

    $('btnTheme').addEventListener('click', function () {
      Settings.set({ theme: Settings.get('theme') === 'dark' ? 'light' : 'dark' });
    });
    $('btnTogglePanel').addEventListener('click', function () {
      if (window.matchMedia('(max-width: 900px)').matches) el.panel.classList.toggle('open');
      else el.panel.classList.toggle('hidden');
      // 面板显隐会改变阅读区宽度：立即按"适应宽度 / 适应页面"重排一次
      requestAnimationFrame(function () { refit(true); });
    });

    $('btnResetSettings').addEventListener('click', function () {
      Settings.reset();
      toast('已恢复默认设置');
    });

    $('btnPlay').addEventListener('click', togglePlay);
    $('btnStop').addEventListener('click', function () { stop(); });
    $('btnPrevSent').addEventListener('click', prevSentence);
    $('btnNextSent').addEventListener('click', nextSentence);

    el.voiceSelect.addEventListener('change', function () {
      Settings.set({ voiceURI: el.voiceSelect.value });
    });
  }

  function bindReader() {
    el.reader.addEventListener('scroll', onReaderScroll, { passive: true });
    el.reader.addEventListener('wheel', function (e) {
      if (!e.ctrlKey) return;
      e.preventDefault();
      zoomBy(e.deltaY < 0 ? 1.1 : 1 / 1.1);
    }, { passive: false });

    // 点击句子：从该句开始朗读
    el.pages.addEventListener('click', function (e) {
      if (!state.pdf) return;
      const pageEl = e.target.closest ? e.target.closest('.page') : null;
      if (!pageEl) return;
      const sel = window.getSelection ? String(window.getSelection()) : '';
      if (sel) return; // 正在选中文字
      const num = Number(pageEl.dataset.page);
      const model = state.models.get(num);
      if (!model) return;
      const r = pageEl.getBoundingClientRect();
      const x = (e.clientX - r.left) / state.scale;
      const y = (e.clientY - r.top) / state.scale;
      for (let i = 0; i < model.sentences.length; i++) {
        const rects = TextModel.sentenceRects(model, i);
        for (const rc of rects) {
          if (x >= rc.x - 2 && x <= rc.x + rc.w + 2 && y >= rc.y - 2 && y <= rc.y + rc.h + 2) {
            seekTo(num, i);
            return;
          }
        }
      }
    });
  }

  function bindKeys() {
    window.addEventListener('keydown', function (e) {
      const tag = (e.target.tagName || '').toLowerCase();
      const typing = tag === 'select' || tag === 'textarea' ||
        (tag === 'input' && e.target.type !== 'checkbox' && e.target.type !== 'range');

      if (e.ctrlKey || e.metaKey) {
        if (e.key === '=' || e.key === '+') { e.preventDefault(); zoomBy(1.15); }
        else if (e.key === '-') { e.preventDefault(); zoomBy(1 / 1.15); }
        else if (e.key === '0') { e.preventDefault(); setViewZoom(100); }
        return;
      }
      if (typing) return;
      if (tag === 'button' && (e.key === ' ' || e.key === 'Enter')) return; // 交给按钮自身

      switch (e.key) {
        case ' ': e.preventDefault(); togglePlay(); break;
        case 'ArrowLeft': e.preventDefault(); gotoPage(state.page - 1); break;
        case 'ArrowRight': e.preventDefault(); gotoPage(state.page + 1); break;
        case '[': e.preventDefault(); prevSentence(); break;
        case ']': e.preventDefault(); nextSentence(); break;
        case 'Escape': e.preventDefault(); stop(); break;
        default: break;
      }
    });
  }

  function bindDrop() {
    let depth = 0;
    window.addEventListener('dragenter', function (e) {
      if (!e.dataTransfer || Array.prototype.indexOf.call(e.dataTransfer.types, 'Files') < 0) return;
      e.preventDefault(); depth++; el.dropMask.hidden = false;
    });
    window.addEventListener('dragover', function (e) {
      if (!el.dropMask.hidden) e.preventDefault();
    });
    window.addEventListener('dragleave', function () {
      depth = Math.max(0, depth - 1);
      if (!depth) el.dropMask.hidden = true;
    });
    window.addEventListener('drop', function (e) {
      e.preventDefault(); depth = 0; el.dropMask.hidden = true;
      const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (f) openFile(f);
    });
  }

  /* ================= 文档加载 ================= */

  async function openFile(file) {
    if (!file) return;
    if (!/\.pdf$/i.test(file.name) && file.type !== 'application/pdf') { toast('请选择 PDF 文件'); return; }
    stop();
    toast('正在打开：' + file.name);
    try {
      const buf = await file.arrayBuffer();
      await loadDocument(new Uint8Array(buf), file.name);
    } catch (err) {
      console.error(err);
      toast('读取文件失败：' + (err && err.message ? err.message : err));
    }
  }

  async function loadDocument(data, name) {
    try {
      const task = pdfjsLib.getDocument({
        data: data,
        cMapUrl: 'vendor/pdfjs/cmaps/',
        cMapPacked: true,
        standardFontDataUrl: 'vendor/pdfjs/standard_fonts/'
      });
      const pdf = await task.promise;

      if (state.pdf) { try { await state.pdf.destroy(); } catch (e) { /* noop */ } }
      disposeViews();

      state.pdf = pdf;
      state.numPages = pdf.numPages;
      state.fileName = name;
      state.page = 1;
      state.sentIdx = -1;
      state.models.clear();
      state.dims.clear();

      const p1 = await pdf.getPage(1);
      const vp1 = p1.getViewport({ scale: 1 });
      state.baseW = vp1.width;
      state.baseH = vp1.height;

      el.empty.hidden = true;
      el.docTitle.textContent = name;
      el.docTitle.title = name;
      el.pageCount.textContent = String(pdf.numPages);
      el.pageInput.max = String(pdf.numPages);

      await layout();
      updatePager();
      updateStat();
      setNowText('已打开「' + name + '」，按空格开始朗读', true);

      if (Settings.get('rememberPos')) {
        const pos = restorePos();
        if (pos && pos.page > 1 && pos.page <= state.numPages) {
          await gotoPage(pos.page, { keepSpeech: true });
          setNowText('已恢复上次阅读位置：第 ' + pos.page + ' 页', true);
        }
      }
      if (Settings.get('autoRead')) play();
    } catch (err) {
      console.error(err);
      toast('打开失败：' + (err && err.message ? err.message : err));
    }
  }

  function disposeViews() {
    if (state.io) { state.io.disconnect(); state.io = null; }
    if (state.singleView) { state.singleView.dispose(); state.singleView = null; }
    state.views.forEach(function (v) { v.dispose(); });
    state.views.clear();
    el.pages.replaceChildren();
  }

  async function getModel(num) {
    if (state.models.has(num)) return state.models.get(num);
    const page = await state.pdf.getPage(num);
    const s = Settings.get();
    const model = await TextModel.build(page, {
      skipHeaderFooter: s.skipHeaderFooter,
      skipRatio: s.skipRatio
    });
    state.models.set(num, model);
    return model;
  }

  /* ================= 缩放与布局 ================= */

  /**
   * 阅读区可用尺寸变化后重新排版。
   * - 适应宽度 / 适应页面：按新的可用宽高重新计算缩放（force=true 时无视尺寸是否变化）
   * - 固定页宽（手动缩放）：页面宽度不变，无需重排
   */
  function refit(force) {
    if (!state.pdf) return;
    if (Settings.get('fitMode') === 'pageWidth') return;
    const w = el.reader.clientWidth, h = el.reader.clientHeight;
    if (!force && w === state.fitW && h === state.fitH) return;
    state.fitW = w; state.fitH = h;
    layout();
  }

  function getViewZoom() {
    const s = Settings.get();
    if (s.fitMode === 'pageWidth') return s.zoom;
    const availW = Math.max(240, el.reader.clientWidth - 2 * s.pageMargin);
    const availH = Math.max(240, el.reader.clientHeight - 2 * s.pageMargin);
    let w;
    if (s.fitMode === 'fitWidth') w = availW;
    else w = state.baseW * Math.min(availW / state.baseW, availH / state.baseH);
    return w / s.pageWidth * 100;
  }

  function zoomBy(f) { setViewZoom(getViewZoom() * f); }

  function setViewZoom(v) {
    v = clamp(v, 25, 400);
    Settings.set({ fitMode: 'pageWidth', zoom: Math.round(v * 10) / 10 });
  }

  function updateZoomUI(vz, effW) {
    const txt = Math.round(vz) + '%';
    el.zoomLabel.textContent = txt;
    el.zoomLabel2.textContent = txt;
    const s = Settings.get();
    $('btnFitWidth').classList.toggle('on', s.fitMode === 'fitWidth');
    $('btnFitPage').classList.toggle('on', s.fitMode === 'fitPage');
    el.sizeHint.textContent = '当前页面显示宽度：' + Math.round(effW) + ' px（PDF 原始宽度 ' +
      Math.round(state.baseW) + ' pt，实际渲染比例 ' + Math.round(state.scale * 100) + '%）';
  }

  async function layout() {
    if (!state.pdf) return;
    const token = ++state.layoutToken;
    const s = Settings.get();
    el.pages.style.padding = s.pageMargin + 'px';
    applySubtitleStyle();
    el.pages.style.gap = s.pageGap + 'px';

    if (s.layout === 'single') {
      if (state.io) { state.io.disconnect(); state.io = null; }
      state.views.forEach(function (v) { v.dispose(); });
      state.views.clear();
      await renderSingle(token);
    } else {
      if (state.singleView) { state.singleView.dispose(); state.singleView = null; }
      await layoutContinuous(token);
    }
  }

  function applyScale() {
    const s = Settings.get();
    const vz = getViewZoom();
    const effW = s.pageWidth * vz / 100;
    state.scale = effW / state.baseW;
    updateZoomUI(vz, effW);
  }

  async function renderSingle(token) {
    const page = await state.pdf.getPage(state.page);
    if (token !== state.layoutToken) return;
    const vp1 = page.getViewport({ scale: 1 });
    state.baseW = vp1.width;
    state.baseH = vp1.height;
    applyScale();

    if (!state.singleView || state.singleView.num !== state.page) {
      if (state.singleView) state.singleView.dispose();
      state.singleView = new PageView(state.page);
      el.pages.replaceChildren(state.singleView.el);
      el.reader.scrollTop = 0;
    }
    const view = state.singleView;
    const model = await getModel(state.page);
    if (token !== state.layoutToken) return;

    const ok = await view.render(page, state.scale);
    if (!ok || token !== state.layoutToken) return;
    view.paintAll(model, state.scale);
    view.hlAll.classList.toggle('off', !Settings.get('highlightAll'));
    view.renderText(page, state.scale, model.textContent);

    if (state.sentIdx >= 0 && state.sentIdx < model.sentences.length) {
      view.paintActive(model, state.scale, state.sentIdx);
      if (state.playing) scrollToActive(model, state.sentIdx);
    }
    updateStat();
  }

  async function layoutContinuous(token) {
    const p1 = await state.pdf.getPage(1);
    if (token !== state.layoutToken) return;
    const vp1 = p1.getViewport({ scale: 1 });
    state.baseW = vp1.width;
    state.baseH = vp1.height;
    applyScale();

    const frag = document.createDocumentFragment();
    for (let n = 1; n <= state.numPages; n++) {
      let v = state.views.get(n);
      if (!v) { v = new PageView(n); state.views.set(n, v); v.req = 0; }
      const d = state.dims.get(n);
      v.setSize((d ? d.w : state.baseW) * state.scale, (d ? d.h : state.baseH) * state.scale);
      v.rendered = false;
      frag.appendChild(v.el);
    }
    el.pages.replaceChildren(frag);

    if (state.io) state.io.disconnect();
    state.io = new IntersectionObserver(onIntersect, { root: el.reader, rootMargin: '800px 0px' });
    state.views.forEach(function (v) { state.io.observe(v.el); });

    await renderPageView(state.page);
    if (token !== state.layoutToken) return;
    scrollToPage(state.page, false);
    updateStat();
  }

  function onIntersect(entries) {
    entries.forEach(function (en) {
      const num = Number(en.target.dataset.page);
      if (en.isIntersecting) {
        renderPageView(num);
      } else {
        // 释放远离当前页的位图内存
        const v = state.views.get(num);
        if (v && Math.abs(num - state.page) > 3) {
          v.cancelRender();
          v.cancelText();
          v.canvas.width = 1; v.canvas.height = 1;
          v.rendered = false;
        }
      }
    });
  }

  async function renderPageView(num) {
    const view = state.views.get(num);
    if (!view || !state.pdf) return;
    const my = ++view.req;
    const token = state.layoutToken;

    const page = await state.pdf.getPage(num);
    const vp1 = page.getViewport({ scale: 1 });
    state.dims.set(num, { w: vp1.width, h: vp1.height });
    if (my !== view.req) return;
    view.setSize(vp1.width * state.scale, vp1.height * state.scale);

    const model = await getModel(num);
    if (my !== view.req || token !== state.layoutToken) return;
    if (view.rendered && Math.abs(view.scale - state.scale) < 1e-4) return;

    const ok = await view.render(page, state.scale);
    if (!ok || my !== view.req || token !== state.layoutToken) return;
    view.paintAll(model, state.scale);
    view.hlAll.classList.toggle('off', !Settings.get('highlightAll'));
    view.renderText(page, state.scale, model.textContent);

    if (num === state.page && state.sentIdx >= 0 && state.sentIdx < model.sentences.length) {
      view.paintActive(model, state.scale, state.sentIdx);
      if (state.playing) scrollToActive(model, state.sentIdx);
    }
  }

  function viewOf(num) {
    return Settings.get('layout') === 'single' ? state.singleView : state.views.get(num);
  }

  function scrollToPage(num, smooth) {
    const v = viewOf(num);
    if (!v) return;
    const s = Settings.get();
    const top = el.reader.scrollTop + v.el.getBoundingClientRect().top -
      el.reader.getBoundingClientRect().top - s.pageMargin;
    el.reader.scrollTo({ top: Math.max(0, top), behavior: smooth ? 'smooth' : 'auto' });
  }

  function scrollToActive(model, idx) {
    if (!Settings.get('autoScroll')) return;
    const v = viewOf(model.page);
    if (!v) return;
    const rects = TextModel.sentenceRects(model, idx);
    if (!rects.length) return;
    const r = rects[0];
    const pr = v.el.getBoundingClientRect();
    const rr = el.reader.getBoundingClientRect();
    const top = pr.top + r.y * state.scale;
    const bottom = pr.top + (r.y + r.h) * state.scale;
    const pad = Math.min(120, rr.height * 0.2);
    if (top < rr.top + pad || bottom > rr.bottom - pad) {
      const target = el.reader.scrollTop + (top - rr.top) - rr.height * 0.35;
      el.reader.scrollTo({ top: Math.max(0, target), behavior: 'smooth' });
    }
  }

  function onReaderScroll() {
    if (Settings.get('layout') !== 'continuous' || !state.pdf) return;
    clearTimeout(state.scrollTimer);
    state.scrollTimer = setTimeout(function () {
      const rr = el.reader.getBoundingClientRect();
      const mid = rr.top + rr.height / 2;
      let best = state.page, bestDist = Infinity;
      state.views.forEach(function (v, num) {
        const r = v.el.getBoundingClientRect();
        const d = Math.abs((r.top + r.bottom) / 2 - mid);
        if (d < bestDist) { bestDist = d; best = num; }
      });
      if (best !== state.page) {
        state.page = best;
        updatePager();
        updateStat();
        savePos();
      }
    }, 140);
  }

  /* ================= 翻页 ================= */

  async function gotoPage(n, opts) {
    if (!state.pdf) return;
    opts = opts || {};
    n = clamp(Math.round(n) || 1, 1, state.numPages);
    const changed = n !== state.page;
    state.page = n;
    updatePager();

    if (Settings.get('layout') === 'single') {
      await layout();
    } else {
      if (changed) scrollToPage(n, true);
      renderPageView(n);
    }

    if (opts.keepSpeech) return;

    // 手动翻页：若正在朗读，则从新页首句继续
    const wasPlaying = state.playing;
    cancelSpeech();
    state.sentIdx = -1;
    clearHighlight();
    if (wasPlaying) {
      state.playing = true;
      state.paused = false;
      updatePlayer();
      speakSentence(0);
    } else {
      setNowText('第 ' + n + ' 页', true);
    }
    savePos();
  }

  function updatePager() {
    if (document.activeElement !== el.pageInput) el.pageInput.value = String(state.page);
  }

  function clearHighlight() {
    if (state.singleView) state.singleView.clearHighlight();
    state.views.forEach(function (v) { v.clearHighlight(); });
  }

  /* ================= 朗读控制 ================= */

  function cancelSpeech() {
    state.runToken++;
    SpeechEngine.cancel();
    stopWordLoop();
    state.paused = false;
  }

  async function togglePlay() {
    if (!state.pdf) { toast('请先打开 PDF'); return; }
    if (state.playing) {
      if (state.paused) resume(); else pause();
    } else {
      play();
    }
  }

  async function play() {
    if (!state.pdf) return;
    if (!SpeechEngine.supported) { toast('当前浏览器不支持语音合成'); return; }
    state.playing = true;
    state.paused = false;
    updatePlayer();
    const start = state.sentIdx >= 0 ? state.sentIdx : 0;
    speakSentence(start);
  }

  function pause() {
    if (!state.playing || state.paused) return;
    SpeechEngine.pause();
    state.paused = true;
    stopWordLoop();
    updatePlayer();
    setNowText('已暂停 · ' + currentSentenceText(), true);
  }

  function resume() {
    if (!state.playing || !state.paused) return;
    state.paused = false;
    SpeechEngine.resume();
    updatePlayer();
    const model = state.models.get(state.page);
    const sent = model && model.sentences[state.sentIdx];
    if (sent) {
      setNowText(sent.text);
      startWordLoop(model, sent);
    }
    // 个别平台 pause/resume 失效：若 400ms 后仍无语音，直接重读当前句
    const token = state.runToken;
    setTimeout(function () {
      if (token !== state.runToken || !state.playing || state.paused) return;
      if (!SpeechEngine.isSpeaking()) restartSentence();
    }, 400);
  }

  function restartSentence() {
    if (!state.playing) return;
    const idx = state.sentIdx < 0 ? 0 : state.sentIdx;
    cancelSpeech();
    state.playing = true;
    speakSentence(idx);
  }

  function stop() {
    cancelSpeech();
    state.playing = false;
    state.paused = false;
    clearHighlight();
    hideSubtitle();
    el.barFill.style.width = '0%';
    updatePlayer();
    setNowText(state.pdf ? '已停止，按空格重新开始' : '未开始朗读', true);
    updateStat();
    savePos();
  }

  function currentSentenceText() {
    const model = state.models.get(state.page);
    const sent = model && model.sentences[state.sentIdx];
    return sent ? sent.text : '';
  }

  function detectLang(t) {
    let cjk = 0, latin = 0;
    for (const ch of t) {
      const c = ch.codePointAt(0);
      if (c >= 0x4e00 && c <= 0x9fff) cjk++;
      else if ((c >= 65 && c <= 90) || (c >= 97 && c <= 122)) latin++;
    }
    if (cjk > 0 && cjk * 2 >= latin) return 'zh-CN';
    if (latin > 0) return 'en-US';
    return navigator.language || 'zh-CN';
  }

  async function speakSentence(idx) {
    if (!state.playing) return;
    const token = state.runToken;
    let model;
    try {
      model = await getModel(state.page);
    } catch (err) {
      console.error(err);
      toast('文本提取失败：' + (err && err.message ? err.message : err));
      stop();
      return;
    }
    if (token !== state.runToken || !state.playing) return;

    if (idx >= model.sentences.length) { onPageDone(token); return; }

    state.sentIdx = idx;
    const sent = model.sentences[idx];
    state.cost = TextModel.buildCost(sent.text);
    state.lastWordKey = '';
    paintActive(model, idx);
    scrollToActive(model, idx);
    setNowText(sent.text);
    showSubtitle(sent.text);
    updateStat();
    el.barFill.style.width = '0%';

    // 预取下一页文本，翻页时零等待
    if (state.page < state.numPages) getModel(state.page + 1).catch(function () { /* noop */ });

    const s = Settings.get();
    SpeechEngine.speak(sent.text, {
      voiceURI: s.voiceURI,
      langHint: detectLang(sent.text),
      rate: s.rate,
      pitch: s.pitch,
      volume: s.volume
    }, {
      onStart: function () {
        if (token !== state.runToken) return;
        startWordLoop(model, sent);
      },
      onEnd: function () {
        if (token !== state.runToken) return;
        stopWordLoop();
        if (!state.playing || state.paused) return;
        afterSentence(token);
      },
      onCancel: function () {
        if (token !== state.runToken) return;
        stopWordLoop();
      },
      onError: function (err) {
        if (token !== state.runToken) return;
        stopWordLoop();
        toast('语音出错：' + err);
        stop();
      }
    });
  }

  async function afterSentence(token) {
    await sleep(Settings.get('sentenceGap'));
    if (token !== state.runToken || !state.playing || state.paused) return;
    const model = await getModel(state.page);
    if (token !== state.runToken || !state.playing) return;
    if (state.sentIdx + 1 < model.sentences.length) speakSentence(state.sentIdx + 1);
    else onPageDone(token);
  }

  async function onPageDone(token) {
    const s = Settings.get();
    if (s.autoPageTurn && state.page < state.numPages) {
      setNowText('本页朗读完毕，即将翻到第 ' + (state.page + 1) + ' 页…', true);
      await sleep(s.pageTurnDelay);
      if (token !== state.runToken || !state.playing) return;
      await gotoPage(state.page + 1, { keepSpeech: true });
      if (token !== state.runToken || !state.playing) return;
      state.sentIdx = -1;
      savePos();
      speakSentence(0);
    } else if (s.loop && state.numPages > 0) {
      setNowText('全文朗读完毕，即将从头循环…', true);
      await sleep(Math.max(800, s.pageTurnDelay));
      if (token !== state.runToken || !state.playing) return;
      await gotoPage(1, { keepSpeech: true });
      if (token !== state.runToken || !state.playing) return;
      state.sentIdx = -1;
      speakSentence(0);
    } else {
      setNowText('全文朗读完毕', true);
      hideSubtitle();
      state.playing = false;
      state.paused = false;
      state.sentIdx = -1;
      stopWordLoop();
      updatePlayer();
      updateStat();
      savePos();
    }
  }

  /* ================= 词级高亮 ================= */

  function paintActive(model, idx) {
    const v = viewOf(model.page);
    if (!v) return;
    v.paintActive(model, state.scale, idx);
    state.lastWordKey = '';
  }

  function startWordLoop(model, sent) {
    stopWordLoop();
    const rate = Settings.get('rate');
    const v = viewOf(model.page);
    const tick = function () {
      const c = SpeechEngine.clock();
      if (!c.started) { state.raf = requestAnimationFrame(tick); return; }
      if (c.paused) return;

      const target = state.cost[Math.min(c.char, sent.text.length)] + c.sec * rate;
      const ci = TextModel.charAtTime(state.cost, target);
      const wr = TextModel.wordRangeAt(sent.text, Math.min(ci, sent.text.length - 1));
      if (wr && v) {
        const key = wr[0] + '-' + wr[1];
        if (key !== state.lastWordKey) {
          state.lastWordKey = key;
          v.paintWord(model, state.scale, sent.s + wr[0], sent.s + wr[1]);
          setSubtitleProgress(ci, wr);
        }
      }
      el.barFill.style.width = clamp(ci / Math.max(1, sent.text.length) * 100, 0, 100) + '%';
      state.raf = requestAnimationFrame(tick);
    };
    state.raf = requestAnimationFrame(tick);
  }

  function stopWordLoop() {
    if (state.raf) { cancelAnimationFrame(state.raf); state.raf = 0; }
  }

  /* ================= 句子跳转 ================= */

  async function seekTo(num, idx) {
    if (!state.pdf) return;
    const wasPlaying = state.playing;
    cancelSpeech();
    if (num !== state.page) {
      await gotoPage(num, { keepSpeech: true });
    }
    state.sentIdx = idx;
    const model = await getModel(state.page);
    if (idx >= model.sentences.length) idx = state.sentIdx = model.sentences.length - 1;
    if (idx < 0) { stop(); return; }
    paintActive(model, idx);
    setNowText(model.sentences[idx].text);
    showSubtitle(model.sentences[idx].text);
    updateStat();
    savePos();

    if (wasPlaying) {
      state.playing = true;
      state.paused = false;
      updatePlayer();
      speakSentence(idx);
    }
  }

  async function nextSentence() {
    if (!state.pdf) return;
    const model = await getModel(state.page);
    const idx = state.sentIdx < 0 ? 0 : state.sentIdx + 1;
    if (idx < model.sentences.length) { seekTo(state.page, idx); return; }
    if (state.page < state.numPages) {
      await gotoPage(state.page + 1, { keepSpeech: true });
      seekTo(state.page, 0);
    } else toast('已经是最后一句');
  }

  async function prevSentence() {
    if (!state.pdf) return;
    const idx = state.sentIdx <= 0 ? 0 : state.sentIdx - 1;
    seekTo(state.page, idx);
  }

  /* ================= 状态显示 ================= */

  function setNowText(text, idle) {
    el.nowText.textContent = text || '';
    el.nowText.classList.toggle('idle', !!idle);
  }

  function updatePlayer() {
    const running = state.playing && !state.paused;
    el.icoPlay.hidden = running;
    el.icoPause.hidden = !running;
    $('btnPlay').title = running ? '暂停（空格）' : '播放（空格）';
  }

  function updateStat() {
    if (!state.pdf) { el.stat.textContent = '–'; return; }
    const model = state.models.get(state.page);
    const n = model ? model.sentences.length : 0;
    const i = state.sentIdx >= 0 ? Math.min(state.sentIdx + 1, n) : 0;
    el.stat.textContent = '第 ' + state.page + '/' + state.numPages + ' 页 · 第 ' + i + '/' + n + ' 句';
  }

  function toast(msg) {
    el.toast.textContent = msg;
    el.toast.hidden = false;
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(function () { el.toast.hidden = true; }, 2600);
  }

  /* ================= 阅读位置记忆 ================= */

  function posKey() { return 'pdfreader.pos.' + state.fileName; }

  function savePos() {
    if (!state.pdf || !Settings.get('rememberPos')) return;
    try {
      localStorage.setItem(posKey(), JSON.stringify({ page: state.page, sent: state.sentIdx }));
    } catch (e) { /* noop */ }
  }

  function restorePos() {
    try {
      const raw = localStorage.getItem(posKey());
      return raw ? JSON.parse(raw) : null;
    } catch (e) { return null; }
  }

  /* ================= 调试入口 ================= */
  window.PDFReader = {
    state: state,
    openFile: openFile,
    play: play, pause: pause, resume: resume, stop: stop,
    gotoPage: gotoPage, seekTo: seekTo,
    getModel: getModel, layout: layout
  };

  init();
})();
