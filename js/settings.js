/* 设置中心：默认值 + localStorage 持久化 + 变更广播 */
(function () {
  const KEY = 'pdfreader.settings.v1';

  const DEFAULTS = {
    // —— Tab1 基本设置 ——
    voiceURI: '',        // 语音（空 = 自动选择）
    rate: 1.0,           // 语速 0.5 ~ 2.0
    pitch: 1.0,          // 音调 0.5 ~ 2.0
    volume: 1.0,         // 音量 0 ~ 1
    autoRead: false,     // 打开文件后自动开始朗读
    autoPageTurn: true,  // 读完本页自动翻页
    pageTurnDelay: 900,  // 翻页停顿 ms
    sentenceGap: 260,    // 句间停顿 ms
    loop: false,         // 全文循环
    theme: 'light',      // light | dark
    rememberPos: true,   // 记住阅读位置

    // —— 字幕 ——
    subtitle: true,          // 显示朗读字幕
    subtitlePos: 'bottom',   // bottom | top
    subtitleSize: 18,        // 字幕字号 px
    subtitleBg: 0.8,         // 字幕底色不透明度
    subtitleTranslate: false,// 英文内容附加中文翻译字幕

    // —— Tab2 阅读区域 ——
    pageWidth: 820,      // 缺省页宽（px，缩放 100% 时的页面显示宽度）
    zoom: 100,           // 缩放百分比
    fitMode: 'pageWidth',// pageWidth | fitWidth | fitPage
    layout: 'single',    // single 单页 | continuous 连续滚动
    pageMargin: 20,      // 页面左右边距 px
    pageGap: 16,         // 连续模式下页间距 px
    autoScroll: true,    // 朗读时自动滚动到当前句
    highlightAll: true,  // 高亮本页全部句子
    highlightColor: '#ffcf33',
    skipHeaderFooter: true, // 朗读跳过页眉页脚
    skipRatio: 0.1       // 页眉页脚判定比例（占页高）
  };

  function load() {
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) {
        const obj = JSON.parse(raw);
        const merged = Object.assign({}, DEFAULTS);
        for (const k of Object.keys(DEFAULTS)) {
          if (obj[k] !== undefined && typeof obj[k] === typeof DEFAULTS[k]) merged[k] = obj[k];
        }
        return merged;
      }
    } catch (e) { /* 忽略损坏的本地设置 */ }
    return Object.assign({}, DEFAULTS);
  }

  let state = load();
  const listeners = new Set();

  function save() {
    try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) { /* 隐私模式等 */ }
  }

  function emit(patch) {
    listeners.forEach(function (fn) {
      try { fn(state, patch); } catch (e) { console.error(e); }
    });
  }

  window.Settings = {
    defaults: DEFAULTS,
    get: function (k) { return k ? state[k] : Object.assign({}, state); },
    set: function (patch) {
      const changed = {};
      let dirty = false;
      for (const k of Object.keys(patch)) {
        if (state[k] !== patch[k]) { state[k] = patch[k]; changed[k] = patch[k]; dirty = true; }
      }
      if (dirty) { save(); emit(changed); }
      return dirty;
    },
    reset: function () {
      const changed = {};
      for (const k of Object.keys(DEFAULTS)) {
        if (state[k] !== DEFAULTS[k]) { state[k] = DEFAULTS[k]; changed[k] = DEFAULTS[k]; }
      }
      save();
      emit(changed);
    },
    onChange: function (fn) { listeners.add(fn); return function () { listeners.delete(fn); }; }
  };
})();
