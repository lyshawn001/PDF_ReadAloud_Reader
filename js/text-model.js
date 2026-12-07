/*
 * 文本模型：把 pdf.js 的 textContent 规整成
 *   行(lines) → 段落(paragraphs) → 全文(flat text) → 句子(sentences)
 * 并保留「字符偏移 → 页面矩形」的映射，用于朗读时精确高亮文字区域。
 * 所有坐标均为 scale=1 的视口坐标（原点左上、y 向下），绘制时再乘以缩放比例。
 */
(function () {
  const CJK = '\\u3000-\\u303f\\u3400-\\u4dbf\\u4e00-\\u9fff\\uf900-\\ufaff\\uff00-\\uffef';

  let gutterStats = [];

  function isCJK(ch) { return new RegExp('[' + CJK + ']').test(ch); }

  /** 句子切分：返回 [start, end) 区间数组（相对全文） */
  function splitSentences(text) {
    const out = [];
    const n = text.length;
    const ABBR = /(?:^|[\s(])(?:Mr|Mrs|Ms|Dr|Prof|Fig|No|vs|etc|al|Inc|Ltd|Co|St|approx|ca|e\.g|i\.e)$/;
    let start = 0;
    let i = 0;

    function push(s, e) {
      while (s < e && /\s/.test(text[s])) s++;
      while (e > s && /\s/.test(text[e - 1])) e--;
      if (e > s) out.push([s, e]);
    }

    while (i < n) {
      const ch = text[i];
      if (ch === '\n') { push(start, i); start = i + 1; i++; continue; }
      if ('.!?。！？；;…'.indexOf(ch) >= 0) {
        let j = i + 1;
        while (j < n && '"\'”’)）】」』,，、:：'.indexOf(text[j]) >= 0) j++;
        const next = j < n ? text[j] : '';
        const cjkTerm = '。！？；…'.indexOf(ch) >= 0;   // 中文句末标点：后面无论跟什么都可断句
        const ok = j >= n || cjkTerm || /\s/.test(next) ||
          new RegExp('[' + CJK + '"“(\\uff08]').test(next);
        if (ok) {
          const before = text.slice(Math.max(0, i - 12), i);
          if (ch === '.' && ABBR.test(before)) { i++; continue; }
          push(start, j);
          start = j;
          i = j;
          continue;
        }
      }
      i++;
    }
    if (start < n) push(start, n);

    // 过长的句子在逗号处二次切分，避免语音引擎长句卡顿
    const final = [];
    for (const r of out) {
      if (r[1] - r[0] <= 260) { final.push(r); continue; }
      splitLong(text, r[0], r[1], final);
    }
    return final;
  }

  function splitLong(text, s, e, out) {
    if (e - s <= 260) { out.push([s, e]); return; }
    const mid = (s + e) >> 1;
    let best = -1;
    let bestDist = Infinity;
    for (let i = s + 60; i < e - 60; i++) {
      const ch = text[i];
      if (',，、;；'.indexOf(ch) >= 0) {
        const d = Math.abs(i - mid);
        if (d < bestDist) { bestDist = d; best = i; }
      }
    }
    if (best < 0) { out.push([s, e]); return; }
    splitLong(text, s, best + 1, out);
    splitLong(text, best + 1, e, out);
  }

  /** 由一组文本块拼出一条"阅读行"（含字符偏移 → 矩形映射） */
  function makeLine(items) {
    let text = '';
    const segs = [];
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      if (i > 0) {
        const prev = items[i - 1];
        const gap = it.x - (prev.x + prev.w);
        if (gap > 0.22 * it.h &&
          /[A-Za-z0-9,.;:)\]%]$/.test(prev.str) &&
          /^[A-Za-z0-9(\[]/.test(it.str)) text += ' ';
      }
      const s = text.length;
      text += it.str;
      segs.push({ s: s, e: text.length, x: it.x, y: it.top, w: it.w, h: it.bottom - it.top });
    }
    return {
      text: text,
      segs: segs,
      y: items[0].y,
      h: items[0].h,
      left: items[0].x,
      right: Math.max.apply(null, items.map(function (i) { return i.x + i.w; })),
      top: Math.min.apply(null, items.map(function (i) { return i.top; })),
      bottom: Math.max.apply(null, items.map(function (i) { return i.bottom; })),
      col: 0, zone: 0, spanning: false
    };
  }

  /**
   * 把一行的文本块按横向间隙切成若干"连续片段"（左栏一段、右栏一段、表格单元格各一段…）
   */
  function rowRuns(items) {
    const groups = [];
    let cur = [];
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      if (cur.length) {
        const prev = cur[cur.length - 1];
        const gap = it.x - (prev.x + prev.w);
        if (gap > Math.max(4, 0.9 * Math.min(prev.h, it.h))) { groups.push(cur); cur = []; }
      }
      cur.push(it);
    }
    if (cur.length) groups.push(cur);
    return groups.map(function (g) {
      let chars = 0, h = 0;
      for (const it of g) { chars += it.str.trim().length; if (it.h > h) h = it.h; }
      return {
        items: g,
        y: g[0].y,
        left: g[0].x,
        right: Math.max.apply(null, g.map(function (i) { return i.x + i.w; })),
        chars: chars,
        h: h
      };
    });
  }

  function median(arr) {
    if (!arr.length) return 0;
    const s = arr.slice().sort(function (a, b) { return a - b; });
    return s[Math.floor(s.length / 2)];
  }

  /**
   * 栏间距检测（先找"空竖带"，再在带内按片段边界细分候选并打分）。
   * 真实排版里通栏标题、跨栏表格、图注都会横跨栏间距，所以：
   *   1) 只统计"像正文行的片段"（字数够、宽度不太大），通栏元素被排除；
   *   2) 空竖带同时看"整页覆盖"与"纵向分带覆盖"——通栏大表格会占掉一部分带，
   *      但只要多数有正文的带里该 x 是空的，仍算候选；
   *   3) 空带可能过宽（图注/表格让两侧参差），因此在带内按片段边界细分出多个候选，逐个打分取最优；
   *   4) 打分要求：两侧有紧贴边界的片段、片段够长（排除表格单元格）、两栏宽度相当、
   *      且存在足够多"左右并排"证据（双栏排版的特征，表格/图注不满足）。
   * 返回 [[startX, endX], ...]
   */
  function detectGutters(yLines, pageH) {
    gutterStats = [];
    let minL = Infinity, maxR = -Infinity;
    for (const L of yLines) {
      for (const r of L.runs) {
        if (r.left < minL) minL = r.left;
        if (r.right > maxR) maxR = r.right;
      }
    }
    if (!(maxR > minL + 40)) return [];
    const contentW = maxR - minL;

    const textRuns = [];
    for (const L of yLines) {
      L.textRuns = L.runs.filter(function (r) {
        const w = r.right - r.left;
        return r.chars >= 12 && w >= 0.06 * contentW && w <= 0.62 * contentW;
      });
      for (const r of L.textRuns) textRuns.push(r);
    }
    if (textRuns.length < 8) return [];

    const medH = median(textRuns.map(function (r) { return r.h; })) || 10;
    const size = Math.ceil(maxR) + 4;

    // 整页覆盖
    const cover = new Uint16Array(size);
    for (const r of textRuns) {
      const a = Math.max(0, Math.floor(r.left));
      const b = Math.min(size - 1, Math.ceil(r.right));
      for (let x = a; x <= b; x++) cover[x]++;
    }
    const globalThresh = Math.max(1, Math.floor(textRuns.length * 0.06));

    // 纵向分带覆盖
    const bandH = Math.max(24, 3 * medH);
    const nBands = Math.max(1, Math.ceil((pageH || 800) / bandH));
    const bandCover = [];
    const bandHas = new Uint8Array(nBands);
    for (let i = 0; i < nBands; i++) bandCover.push(new Uint16Array(size));
    for (const r of textRuns) {
      const bi = Math.min(nBands - 1, Math.max(0, Math.floor(r.y / bandH)));
      bandHas[bi] = 1;
      const arr = bandCover[bi];
      const a = Math.max(0, Math.floor(r.left));
      const b = Math.min(size - 1, Math.ceil(r.right));
      for (let x = a; x <= b; x++) arr[x]++;
    }
    let bandsWithText = 0;
    for (let i = 0; i < nBands; i++) if (bandHas[i]) bandsWithText++;
    const need = Math.max(4, Math.ceil(bandsWithText * 0.5));
    const freeBands = new Uint16Array(size);   // 该 x 在多少个"有正文的带"里完全为空
    for (let bi = 0; bi < nBands; bi++) {
      if (!bandHas[bi]) continue;
      const arr = bandCover[bi];
      for (let x = 0; x < size; x++) if (arr[x] === 0) freeBands[x]++;
    }

    const minW = Math.max(9, 1.3 * medH);
    const maxW = Math.max(minW + 6, 0.11 * contentW);
    const tol = Math.max(12, 0.045 * contentW);
    const rightEdges = uniqSorted(textRuns.map(function (r) { return Math.round(r.right); }));
    const leftEdges = uniqSorted(textRuns.map(function (r) { return Math.round(r.left); }));

    const out = [];
    let start = -1;
    const lo = Math.floor(minL) + 6;
    const hi = Math.ceil(maxR) - 6;
    for (let x = lo; x <= hi + 1; x++) {
      const free = x <= hi && (cover[x] <= globalThresh || freeBands[x] >= need);
      if (free && start < 0) start = x;
      if (!free && start >= 0) {
        const s = start, e = x - 1;
        start = -1;
        if (e - s + 1 < minW) continue;
        // 空带内细分候选：整条（若不过宽）+ 以片段边界为左/右端点的组合
        const cands = [];
        if (e - s + 1 <= maxW) cands.push([s, e]);
        for (const r of rightEdges) {
          const g0 = r + 1;
          if (g0 < s || g0 > e) continue;
          if (e - g0 + 1 >= minW && e - g0 + 1 <= maxW) cands.push([g0, e]);
          for (const l of leftEdges) {
            if (l < g0 + minW) continue;
            if (l - 1 > e) break;
            if (l - g0 <= maxW) cands.push([g0, l - 1]);
            break;
          }
        }
        for (const l of leftEdges) {
          const g1 = l - 1;
          if (g1 < s || g1 > e) continue;
          if (g1 - s + 1 >= minW && g1 - s + 1 <= maxW) cands.push([s, g1]);
        }
        let best = null, bestScore = 0;
        for (const c of cands) {
          const sc = scoreGutter(yLines, textRuns, c[0], c[1], tol, minL, maxR, contentW);
          if (sc > bestScore) { bestScore = sc; best = c; }
        }
        if (best) out.push(best);
      }
    }
    return out;
  }

  function uniqSorted(arr) {
    const s = arr.slice().sort(function (a, b) { return a - b; });
    const out = [];
    for (const v of s) if (!out.length || out[out.length - 1] !== v) out.push(v);
    return out;
  }

  /** 候选栏间距打分：0 表示不成立 */
  function scoreGutter(yLines, textRuns, g0, g1, tol, minL, maxR, contentW) {
    const leftRuns = [], rightRuns = [];
    for (const r of textRuns) {
      if (Math.abs(r.right - g0) <= tol) leftRuns.push(r);
      if (Math.abs(r.left - g1) <= tol) rightRuns.push(r);
    }
    const leftAdj = leftRuns.length, rightAdj = rightRuns.length;
    // 并排证据：该行在栏间距左右两侧都有正文片段，且没有片段横穿栏间距
    let pairRows = 0;
    for (const L of yLines) {
      let hasL = false, hasR = false, cross = false;
      for (const r of L.textRuns) {
        if (r.right <= g0 + tol) hasL = true;
        else if (r.left >= g1 - tol) hasR = true;
        else cross = true;
      }
      if (hasL && hasR && !cross) pairRows++;
    }
    // 与基线无关的"并排"证据：左侧片段在右侧能找到 y 相近的片段
    let sidePairs = 0;
    for (const a of leftRuns) {
      for (const c of rightRuns) {
        if (Math.abs(a.y - c.y) <= 1.2 * Math.max(a.h, c.h)) { sidePairs++; break; }
      }
    }
    const medL = median(leftRuns.map(function (r) { return r.chars; }));
    const medR = median(rightRuns.map(function (r) { return r.chars; }));
    const colWL = g0 - minL, colWR = maxR - g1;
    const pairOK = pairRows >= 3;
    const sideOK = sidePairs >= 3;
    const ok = leftAdj >= 3 && rightAdj >= 3 &&
      medL >= 12 && medR >= 12 &&                       // 紧贴边界的片段要像正文行（排除表格里的短单元格）
      colWL >= 0.15 * contentW && colWR >= 0.15 * contentW &&
      (pairOK || sideOK);
    gutterStats.push({
      g: [g0, g1], ok: ok, leftAdj: leftAdj, rightAdj: rightAdj, pairRows: pairRows,
      sidePairs: sidePairs, medL: medL, medR: medR,
      colWL: Math.round(colWL), colWR: Math.round(colWR)
    });
    if (!ok) return 0;
    return Math.min(leftAdj, rightAdj) + 2 * pairRows + sidePairs;
  }

  /** 该行是否有片段真正横穿栏间距（通栏标题/通栏表格），穿过则不切分 */
  function rowSpansGutter(L, gutters) {
    for (const g of gutters) {
      for (const r of L.runs) {
        if (r.left < g[0] - 3 && r.right > g[1] + 3) return true;
      }
    }
    return false;
  }

  /** 按栏间距把一行的文本块切成多段（左栏 / 右栏 …） */
  function splitByGutters(items, gutters) {
    if (!gutters.length) return [items];
    const groups = [];
    let curCol = null;
    let cur = [];
    for (const it of items) {
      const c = it.x + it.w / 2;
      let col = 0;
      for (const g of gutters) if ((g[0] + g[1]) / 2 < c) col++;
      if (col !== curCol && cur.length) { groups.push(cur); cur = []; }
      curCol = col;
      cur.push(it);
    }
    if (cur.length) groups.push(cur);
    return groups;
  }

  function colOf(seg, gutters) {
    const c = (seg.left + seg.right) / 2;
    let col = 0;
    for (const g of gutters) if ((g[0] + g[1]) / 2 < c) col++;
    return col;
  }

  /** 由 textContent 构建页面模型 */
  async function build(page, opts) {    opts = opts || {};
    const baseVp = page.getViewport({ scale: 1 });
    const pageW = baseVp.width;
    const pageH = baseVp.height;
    const tc = await page.getTextContent();

    // 1) 提取可用文本块（跳过空白与旋转/竖排文本）
    const raw = [];
    for (const it of tc.items) {
      if (!it.str || !it.str.trim()) continue;
      const t = it.transform;
      const fontH = Math.hypot(t[2], t[3]) || it.height || 10;
      const ang = Math.atan2(t[1], t[0]);
      if (Math.abs(ang) > 0.15) continue; // 竖排/旋转文本不参与朗读
      const pt = baseVp.convertToViewportPoint(t[4], t[5]);
      raw.push({
        str: it.str,
        x: pt[0],
        y: pt[1],                       // 基线
        w: it.width,
        h: fontH,
        top: pt[1] - 0.86 * fontH,
        bottom: pt[1] + 0.26 * fontH
      });
    }
    raw.sort(function (a, b) { return a.y - b.y || a.x - b.x; });

    // 2) 按基线聚成"物理行"
    const yLines = [];
    for (const it of raw) {
      let line = null;
      for (let i = yLines.length - 1; i >= Math.max(0, yLines.length - 5); i--) {
        const L = yLines[i];
        if (Math.abs(L.y - it.y) <= Math.max(2, 0.5 * Math.min(L.h, it.h))) { line = L; break; }
      }
      if (!line) { line = { y: it.y, h: it.h, items: [] }; yLines.push(line); }
      line.items.push(it);
    }
    yLines.sort(function (a, b) { return a.y - b.y; });
    for (const L of yLines) {
      L.items.sort(function (a, b) { return a.x - b.x; });
      L.left = L.items[0].x;
      L.right = Math.max.apply(null, L.items.map(function (i) { return i.x + i.w; }));
      L.runs = rowRuns(L.items);
    }

    // 3) 栏检测：找出"正文片段几乎都不经过"的竖带作为栏间距
    const gutters = detectGutters(yLines, pageH);

    // 4) 物理行按栏切分为"阅读行"，并排出阅读顺序（先左栏后右栏，跨栏元素独立成区）
    const segments = [];
    for (const L of yLines) {
      const spanning = gutters.length > 0 && rowSpansGutter(L, gutters);
      const parts = spanning ? [L.items] : splitByGutters(L.items, gutters);
      for (const items of parts) {
        if (!items.length) continue;
        const seg = makeLine(items);
        seg.spanning = spanning;
        seg.col = spanning ? 0 : colOf(seg, gutters);
        segments.push(seg);
      }
    }
    segments.sort(function (a, b) { return a.y - b.y || a.left - b.left; });
    // 分区（zone）：
    //   - 通栏元素（横穿栏间距的行）自成一区；
    //   - 整页纵向空白（上下两块之间没有任何文字）也切一刀——这样居中标题、
    //     图注这类"不横穿栏间距但独立成块"的内容不会被塞进某一栏里读。
    // 区内先左栏后右栏，区与区之间按从上到下。
    const segH = median(segments.map(function (s) { return s.h; })) || 12;
    const gapBreak = 1.2 * segH;
    const zones = [];
    let bucket = [];
    let prevBottom = -Infinity;
    for (const s of segments) {
      const gapBreakHere = bucket.length > 0 && s.top - prevBottom > gapBreak;
      if (s.spanning || gapBreakHere) {
        if (bucket.length) { zones.push(bucket); bucket = []; }
        prevBottom = -Infinity;
      }
      if (s.spanning) { zones.push([s]); prevBottom = s.bottom; continue; }
      bucket.push(s);
      prevBottom = Math.max(prevBottom, s.bottom);
    }
    if (bucket.length) zones.push(bucket);
    const lines = [];
    zones.forEach(function (z, zi) {
      z.sort(function (a, b) { return a.col - b.col || a.y - b.y; });
      z.forEach(function (s) { s.zone = zi; lines.push(s); });
    });

    // 每栏的右边界（用于判断"段末短行"）
    const rightOf = new Map();
    for (const L of lines) {
      const key = L.zone + ':' + L.col;
      rightOf.set(key, Math.max(rightOf.get(key) || 0, L.right));
    }

    // 5) 行 → 段落（同时剔除页眉页脚、孤立页码）
    const hs = lines.map(function (L) { return L.h; }).sort(function (a, b) { return a - b; });
    const medH = hs.length ? hs[Math.floor(hs.length / 2)] : 12;
    const ratio = opts.skipRatio || 0.07;
    const bandTop = opts.skipHeaderFooter ? ratio * pageH : 0;
    const bandBottom = opts.skipHeaderFooter ? (1 - ratio) * pageH : pageH;
    const paras = [];
    let cur = null;
    for (const L of lines) {
      const txt = L.text.trim();
      const isPageNum = /^(?:[-–—]?\s*)?(?:第\s*)?\d{1,4}(?:\s*页)?(?:\s*[-–—/]\s*\d{1,4})?(?:\s*[-–—])?$/.test(txt) ||
        /^page\s+\d+(\s+of\s+\d+)?$/i.test(txt);
      // 页眉页脚判定：落在上下边带内且字号明显小于正文中位数，或贴近页面极边缘
      const inBand = L.top < bandTop || L.bottom > bandBottom;
      const small = L.h < 0.85 * medH;
      const edge = L.bottom < 0.05 * pageH || L.top > 0.95 * pageH;
      const isHF = !!opts.skipHeaderFooter && ((inBand && small) || edge);
      if (isHF || isPageNum || !txt) { cur = null; continue; }
      if (!cur) { cur = { lines: [] }; paras.push(cur); }
      else {
        const prev = cur.lines[cur.lines.length - 1];
        const gap = L.top - prev.bottom;
        const refH = Math.max(L.h, prev.h);
        const maxRight = rightOf.get(L.zone + ':' + L.col) || L.right;
        const shortLast = prev.right < 0.72 * maxRight && /[.。!！?？:：]$/.test(prev.text.trim());
        const flowBreak = prev.col !== L.col || prev.zone !== L.zone;
        const sizeChange = L.h > prev.h * 1.12 || prev.h > L.h * 1.12; // 标题/脚注字号突变 → 独立成段
        if (flowBreak || gap > 0.9 * refH || shortLast || sizeChange) { cur = { lines: [] }; paras.push(cur); }
      }
      cur.lines.push(L);
    }

    // 6) 拼全文 + 偏移映射
    let text = '';
    const segs = [];
    paras.forEach(function (p, pi) {
      if (pi > 0) text += '\n';
      p.lines.forEach(function (L, li) {
        if (li > 0) {
          const prev = p.lines[li - 1];
          if (/[A-Za-z0-9,.;:)]$/.test(prev.text) && /^[A-Za-z0-9(]/.test(L.text)) text += ' ';
        }
        const off = text.length;
        for (const s of L.segs) segs.push({ s: s.s + off, e: s.e + off, x: s.x, y: s.y, w: s.w, h: s.h });
        text += L.text;
      });
    });

    // 7) 句子
    const sentences = [];
    const ranges = splitSentences(text);
    for (const r of ranges) {
      const t = text.slice(r[0], r[1]);
      if (!/[\p{L}\p{N}]/u.test(t)) continue; // 纯符号不朗读
      sentences.push({ index: sentences.length, s: r[0], e: r[1], text: t, page: page.pageNumber, _rects: null });
    }

    return {
      page: page.pageNumber,
      width: pageW,
      height: pageH,
      text: text,
      textContent: tc,   // 原始 textContent，供文字层复用
      gutters: gutters,  // 检测到的栏间距（调试/可视化用）
      segs: segs,
      lines: lines,
      sentences: sentences
    };
  }

  /** 字符区间 → 矩形（scale=1 坐标），相邻同行矩形自动合并 */
  function rectsForRange(model, s, e) {
    const out = [];
    for (const seg of model.segs) {
      if (seg.e <= s) continue;
      if (seg.s >= e) break;
      const len = seg.e - seg.s;
      if (len <= 0) continue;
      const ps = Math.max(s, seg.s) - seg.s;
      const pe = Math.min(e, seg.e) - seg.s;
      const x0 = seg.x + seg.w * ps / len;
      const x1 = seg.x + seg.w * pe / len;
      if (x1 - x0 < 0.2) continue;
      out.push({ x: x0, y: seg.y, w: x1 - x0, h: seg.h });
    }
    out.sort(function (a, b) { return a.y - b.y || a.x - b.x; });
    const merged = [];
    for (const r of out) {
      const last = merged[merged.length - 1];
      if (last && Math.abs(last.y - r.y) < 1 && Math.abs(last.h - r.h) < 1 &&
        r.x - (last.x + last.w) < 2.5) {
        const right = Math.max(last.x + last.w, r.x + r.w);
        last.x = Math.min(last.x, r.x);
        last.w = right - last.x;
      } else merged.push(Object.assign({}, r));
    }
    return merged;
  }

  function sentenceRects(model, idx) {
    const sent = model.sentences[idx];
    if (!sent) return [];
    if (!sent._rects) sent._rects = rectsForRange(model, sent.s, sent.e);
    return sent._rects;
  }

  /** 估算朗读某个字符区间所需的时长（秒，rate=1），用于词级高亮插值 */
  function costOf(ch) {
    const c = ch.codePointAt(0);
    if (c >= 0x4e00 && c <= 0x9fff) return 0.23;      // 汉字
    if (c >= 0x3040 && c <= 0x30ff) return 0.17;      // 假名
    if (c >= 0xac00 && c <= 0xd7af) return 0.21;      // 谚文
    if (c >= 0xff00 && c <= 0xffef) return 0.23;      // 全角符号
    if (ch >= '0' && ch <= '9') return 0.21;
    if (/[A-Za-z]/.test(ch)) return 0.064;
    if (ch === ' ') return 0.03;
    if (',、，'.indexOf(ch) >= 0) return 0.2;
    if ('.。!！?？;；:：'.indexOf(ch) >= 0) return 0.28;
    return 0.1;
  }

  /** 累计耗时表：cum[i] = 朗读前 i 个字符的估算秒数 */
  function buildCost(text) {
    const cum = new Float32Array(text.length + 1);
    for (let i = 0; i < text.length; i++) cum[i + 1] = cum[i] + costOf(text[i]);
    return cum;
  }

  /** 由已朗读时长反推当前字符下标 */
  function charAtTime(cum, seconds) {
    let lo = 0, hi = cum.length - 1;
    if (seconds <= 0) return 0;
    if (seconds >= cum[hi]) return hi;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (cum[mid] < seconds) lo = mid + 1; else hi = mid;
    }
    return Math.max(0, lo - 1);
  }

  /** 当前字符所在的"词"区间（英文按单词，中文按单字） */
  function wordRangeAt(text, i) {
    if (i < 0 || i >= text.length) return null;
    const ch = text[i];
    if (/[A-Za-z0-9]/.test(ch)) {
      let s = i, e = i + 1;
      while (s > 0 && /[A-Za-z0-9'’\-]/.test(text[s - 1])) s--;
      while (e < text.length && /[A-Za-z0-9'’\-]/.test(text[e])) e++;
      return [s, e];
    }
    return [i, i + 1];
  }

  window.TextModel = {
    build: build,
    rectsForRange: rectsForRange,
    sentenceRects: sentenceRects,
    buildCost: buildCost,
    charAtTime: charAtTime,
    wordRangeAt: wordRangeAt,
    isCJK: isCJK,
    gutterStats: function () { return gutterStats; }
  };
})();
