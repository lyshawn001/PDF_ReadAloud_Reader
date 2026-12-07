/*
 * 语音引擎（Web Speech API 封装）
 * - 逐句合成：一句一个 utterance，规避 Chrome 长句 15 秒断流问题
 * - 提供"语音时钟"：boundary 事件 + 估算插值，供词级高亮使用
 * - 处理 cancel() 后立即 speak() 被吞、pause 后队列卡死等平台怪癖
 */
(function () {
  const synth = window.speechSynthesis;
  const supported = !!synth && typeof SpeechSynthesisUtterance !== 'undefined';

  let seq = 0;
  let cur = null;            // { token, utt, anchorChar, anchorAt, paused, pauseAt, hasBoundary, started, done }
  let cancelTimer = null;
  let keepAlive = null;
  const voiceListeners = new Set();

  function voices() {
    if (!supported) return [];
    try { return synth.getVoices() || []; } catch (e) { return []; }
  }

  if (supported) {
    if (typeof synth.addEventListener === 'function') {
      synth.addEventListener('voiceschanged', function () { voiceListeners.forEach(function (f) { f(voices()); }); });
    } else {
      synth.onvoiceschanged = function () { voiceListeners.forEach(function (f) { f(voices()); }); };
    }
  }

  function pickVoice(uri, langHint) {
    const vs = voices();
    if (uri) {
      const hit = vs.find(function (v) { return v.voiceURI === uri; });
      if (hit) return hit;
    }
    const lang = langHint || navigator.language || 'zh-CN';
    const base = lang.split('-')[0];
    return vs.find(function (v) { return v.lang === lang && v.localService; }) ||
      vs.find(function (v) { return v.lang === lang; }) ||
      vs.find(function (v) { return v.lang && v.lang.split('-')[0] === base && v.localService; }) ||
      vs.find(function (v) { return v.lang && v.lang.split('-')[0] === base; }) ||
      vs.find(function (v) { return v.lang && v.lang.split('-')[0] === (navigator.language || 'zh').split('-')[0]; }) ||
      vs[0] || null;
  }

  function stopKeepAlive() { if (keepAlive) { clearInterval(keepAlive); keepAlive = null; } }

  function startKeepAlive() {
    stopKeepAlive();
    keepAlive = setInterval(function () {
      if (!cur || cur.paused || cur.done) return;
      if (synth.speaking) { try { synth.resume(); } catch (e) { /* noop */ } }
    }, 9000);
  }

  function speak(text, opt, cb) {
    cb = cb || {};
    opt = opt || {};
    if (!supported) { cb.onError && cb.onError('当前浏览器不支持 Web Speech API'); return null; }

    const token = ++seq;
    const fire = function () {
      if (token !== seq) return;
      const u = new SpeechSynthesisUtterance(text);
      const v = pickVoice(opt.voiceURI, opt.langHint);
      if (v) u.voice = v;
      u.lang = v ? v.lang : (navigator.language || 'zh-CN');
      u.rate = clamp(opt.rate, 0.1, 10, 1);
      u.pitch = clamp(opt.pitch, 0, 2, 1);
      u.volume = clamp(opt.volume, 0, 1, 1);

      const st = {
        token: token, utt: u, anchorChar: 0, anchorAt: 0,
        paused: false, pauseAt: 0, hasBoundary: false, started: false, done: false
      };
      cur = st;

      u.onstart = function () {
        if (st.token !== seq) return;
        st.started = true;
        st.anchorChar = 0;
        st.anchorAt = performance.now();
        cb.onStart && cb.onStart();
      };
      u.onboundary = function (e) {
        if (st.token !== seq || st.paused) return;
        if (typeof e.charIndex === 'number') {
          st.hasBoundary = true;
          st.anchorChar = e.charIndex;
          st.anchorAt = performance.now();
          cb.onBoundary && cb.onBoundary(e.charIndex, e.charLength || 0);
        }
      };
      u.onend = function () {
        if (st.done) return;
        st.done = true;
        stopKeepAlive();
        if (st.token !== seq) return;
        cur = null;
        cb.onEnd && cb.onEnd();
      };
      u.onerror = function (e) {
        if (st.done) return;
        st.done = true;
        stopKeepAlive();
        if (st.token !== seq) return; // 被新语句取代
        cur = null;
        const err = (e && e.error) || 'error';
        if (err === 'interrupted' || err === 'canceled') cb.onCancel && cb.onCancel();
        else cb.onError && cb.onError(err);
      };

      try { synth.resume(); } catch (e) { /* noop */ }
      synth.speak(u);
      startKeepAlive();
    };

    if (synth.speaking || synth.pending) {
      synth.cancel();
      clearTimeout(cancelTimer);
      cancelTimer = setTimeout(fire, 130);
    } else {
      fire();
    }
    return token;
  }

  function cancel() {
    seq++;
    cur = null;
    stopKeepAlive();
    clearTimeout(cancelTimer);
    if (supported) { try { synth.cancel(); } catch (e) { /* noop */ } }
  }

  function pause() {
    if (!supported || !cur || cur.paused) return;
    cur.paused = true;
    cur.pauseAt = performance.now();
    try { synth.pause(); } catch (e) { /* noop */ }
  }

  function resume() {
    if (!supported || !cur || !cur.paused) return;
    const now = performance.now();
    cur.anchorAt += now - cur.pauseAt; // 语音时钟不计入暂停时长
    cur.paused = false;
    try { synth.resume(); } catch (e) { /* noop */ }
  }

  /** 语音时钟：{ char, sec, paused, started } —— char 为锚点字符，sec 为锚点后经过的秒数 */
  function clock() {
    if (!cur || !cur.started) return { char: 0, sec: 0, paused: false, started: false };
    const now = cur.paused ? cur.pauseAt : performance.now();
    return {
      char: cur.anchorChar,
      sec: Math.max(0, (now - cur.anchorAt) / 1000),
      paused: cur.paused,
      started: true
    };
  }

  function clamp(v, lo, hi, dflt) {
    v = Number(v);
    if (!isFinite(v)) return dflt;
    return Math.min(hi, Math.max(lo, v));
  }

  window.SpeechEngine = {
    supported: supported,
    voices: voices,
    pickVoice: pickVoice,
    onVoicesChanged: function (fn) { voiceListeners.add(fn); return function () { voiceListeners.delete(fn); }; },
    speak: speak,
    cancel: cancel,
    pause: pause,
    resume: resume,
    clock: clock,
    isSpeaking: function () { return supported && synth.speaking; }
  };
})();
