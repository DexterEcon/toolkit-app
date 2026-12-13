// Toolkit App · draw.js
// Draws a view the worker worked out (engine/views.js page) the way Google Sheets lays out the Hub's tab: column
// widths, row heights, merged cells, colours, borders, fonts, text that spills into empty neighbours, wrapped text,
// links, checkboxes, the Hub's dropdowns (as pickers) and its charts (drawn here from the chart's own data).
// Started from the Look checks' renderer (Shared/Look/Checks/render.js). Nothing here is kept or sent anywhere.
(function () {
  'use strict';
  const PT = 4 / 3, LH = 1.25, VPAD = 4;
  const FONT = '"Atkinson Hyperlegible", Arial, sans-serif';
  const canvas = document.createElement('canvas'), g2 = canvas.getContext('2d');
  const fontCss = f => (f.style === 'italic' ? 'italic ' : '') + (f.weight === 'bold' ? '700 ' : '400 ') + ((f.size || 10) * PT) + 'px ' + (f.family ? '"' + f.family + '", ' : '') + 'Arial, sans-serif';
  function textWidth(t, f) { g2.font = fontCss(f); let w = 0; String(t).split('\n').forEach(line => { w = Math.max(w, g2.measureText(line).width); }); return w; }
  function bcss(b) {
    if (!b) return '';
    const w = b.style === 'SOLID_THICK' ? 3 : b.style === 'SOLID_MEDIUM' ? 2 : b.style === 'DOUBLE' ? 3 : 1;
    return w + 'px ' + (b.style === 'DOTTED' ? 'dotted' : b.style === 'DASHED' ? 'dashed' : b.style === 'DOUBLE' ? 'double' : 'solid') + ' ' + (b.color || '#000');
  }
  const colA1 = c => { let s = ''; while (c > 0) { const m = (c - 1) % 26; s = String.fromCharCode(65 + m) + s; c = Math.floor((c - 1) / 26); } return s; };
  function el(tag, cls, css) { const d = document.createElement(tag); if (cls) d.className = cls; if (css) d.style.cssText = css; return d; }

  /**
   * root: an empty element. page: what the worker sent. on: { pick(picker, rect), link(url) }.
   * 0.9: on.cell(r, c, node): a click on a cell the page lists in page.clicks ('r,c', or true for every cell): the Lesson
   * Planner selects the lesson you click, as in Sheets.
   * Returns { width, height } in the page's own pixels (before any zoom the app applies).
   */
  function draw(root, page, on) {
    on = on || {};
    root.textContent = '';
    const nR = page.nR, nC = page.nC;
    const X = [0], W = [0], Y = [0], H = [0];
    let x0 = 0;
    for (let c = 1; c <= nC; c++) { const w = page.hiddenCols[c - 1] ? 0 : page.colW[c - 1]; X[c] = x0; W[c] = w; x0 += w; }
    const totalW = x0;
    let y0 = 0;
    for (let r = 1; r <= nR; r++) { const h = page.rowH[r - 1] || 0; Y[r] = y0; H[r] = h; y0 += h; }
    const totalH = y0;
    const key = (r, c) => r + ',' + c;
    const at = new Map();
    page.cells.forEach(cell => at.set(key(cell[0], cell[1]), cell));
    const fmtOf = (r, c) => { const x = at.get(key(r, c)); return x ? page.fmts[x[3]] : {}; };
    const hasText = (r, c) => { const x = at.get(key(r, c)); return !!(x && (x[2] !== '' || (x[4] && (x[4].chart || x[4].cb !== undefined)))); };
    const mergeAt = new Map(), inMerge = new Map();
    page.merges.forEach(m => { mergeAt.set(key(m[0], m[1]), m); for (let i = 0; i < m[2]; i++) for (let j = 0; j < m[3]; j++) inMerge.set(key(m[0] + i, m[1] + j), m); });
    const pickers = new Map((page.pickers || []).map(p => [p.id, p]));
    const clickSet = Array.isArray(page.clicks) ? new Set(page.clicks) : null;   // 0.9
    const clickable = (r, c) => !!on.cell && !!page.clicks && (!clickSet || clickSet.has(r + ',' + c));
    const hookCell = (node, r, c) => { node.classList.add('tk-click'); node.dataset.rc = r + ',' + c; node.addEventListener('click', e => { if (e.target.closest && e.target.closest('a')) return; on.cell(r, c, node); }); };
    // frozen rows stay at the top while the rest scrolls
    const fr = Math.min(page.frozenR || 0, nR);
    const headH = fr ? Y[fr] + H[fr] : 0;
    // 1.0: the app keeps frozen rows under its top bar as the page scrolls (app.js stickHead); above the body's buttons
    const head = el('div', 'tk-head', 'position:relative;z-index:8;width:' + totalW + 'px;height:' + headH + 'px;background:#fff');
    const body = el('div', 'tk-body', 'position:relative;width:' + totalW + 'px;height:' + (totalH - headH) + 'px');
    if (fr) root.appendChild(head);
    root.appendChild(body);
    const layer = r => (r <= fr ? head : body), top = r => (r <= fr ? Y[r] : Y[r] - headH);

    for (const cell of page.cells) {
      const r = cell[0], c = cell[1], s = cell[2], f = page.fmts[cell[3]] || {}, more = cell[4] || {};
      if (!H[r] || !W[c]) continue;
      const mm = inMerge.get(key(r, c));
      if (mm && (mm[0] !== r || mm[1] !== c)) continue;
      let w = W[c], h = H[r];
      if (mm) { w = 0; for (let j = 0; j < mm[3]; j++) w += W[c + j] || 0; h = 0; for (let i = 0; i < mm[2]; i++) h += H[r + i] || 0; }
      const box = 'left:' + X[c] + 'px;top:' + top(r) + 'px;width:' + w + 'px;height:' + h + 'px;';
      const L = layer(r);
      if (f.bg) { const bgd = el('div', 'tk-bg', 'position:absolute;' + box + 'background:' + f.bg); if (clickable(r, c)) hookCell(bgd, r, c); L.appendChild(bgd); }
      let bt = f.bt, bl = f.bl, bb = f.bb, br = f.br;
      if (mm) { bb = fmtOf(r + mm[2] - 1, c).bb; br = fmtOf(r, c + mm[3] - 1).br; }
      if (bt || bb || bl || br) L.appendChild(el('div', 'tk-bd', 'position:absolute;box-sizing:border-box;pointer-events:none;z-index:3;' + box +
        (bt ? 'border-top:' + bcss(bt) + ';' : '') + (bb ? 'border-bottom:' + bcss(bb) + ';' : '') + (bl ? 'border-left:' + bcss(bl) + ';' : '') + (br ? 'border-right:' + bcss(br) + ';' : '')));
      if (more.chart) {
        const ch = el('div', 'tk-chart', 'position:absolute;z-index:2;' + box);
        if (more.chart.img) {   // 1.0: a picture in the cell (a student's or staff photo), fitted as Sheets fits it
          const im = document.createElement('img'); im.className = 'photo-img'; im.alt = more.chart.alt || ''; im.decoding = 'async'; im.draggable = false;
          im.referrerPolicy = 'no-referrer'; im.src = more.chart.img; ch.appendChild(im);
        } else ch.appendChild(chart(more.chart, w, h));
        L.appendChild(ch); continue;
      }
      const pk = more.pick ? pickers.get(more.pick) : null;
      if (more.cb !== undefined) {
        const t = el('div', 'tk-cb-cell', 'position:absolute;z-index:2;display:flex;align-items:center;justify-content:center;' + box);
        const b = el('span', 'tk-cb' + (more.cb ? ' on' : ''), 'color:' + (f.color || '#5F6368'));
        t.appendChild(b);
        if (pk) { t.classList.add('tk-pick'); t.tabIndex = 0; t.setAttribute('role', 'switch'); t.setAttribute('aria-checked', String(!!more.cb)); hook(t, pk); }
        L.appendChild(t);
        continue;
      }
      if (s === '' && !pk && more.edit === undefined) continue;
      // the words
      const num = !!more.num, bool = !!more.bool;
      let ha = String(f.ha || 'general').toLowerCase(); if (ha === 'general') ha = num ? 'right' : bool ? 'center' : 'left';
      const va = String(f.va || 'bottom').toLowerCase(), wrap = f.wrap || 'OVERFLOW';
      let tl = X[c], tw = w;
      if (wrap === 'OVERFLOW' && !mm && s) {
        const need = textWidth(s, f) + 7;
        if (need > w) {
          if (ha === 'left') { let k = c; while (k + 1 <= nC && tw < need && !hasText(r, k + 1) && !inMerge.has(key(r, k + 1))) { k++; tw += W[k]; } }
          else if (ha === 'right') { let k = c; while (k - 1 >= 1 && tw < need && !hasText(r, k - 1) && !inMerge.has(key(r, k - 1))) { k--; tw += W[k]; tl = X[k]; } }
          else { let a = c, b2 = c; for (;;) { let grew = false; if (tw < need && b2 + 1 <= nC && !hasText(r, b2 + 1)) { b2++; tw += W[b2]; grew = true; } if (tw < need && a - 1 >= 1 && !hasText(r, a - 1)) { a--; tw += W[a]; tl = X[a]; grew = true; } if (!grew || tw >= need) break; } }
        }
      }
      const t = el('div', 'tk-txt', 'position:absolute;z-index:2;box-sizing:border-box;padding:' + (VPAD / 2) + 'px 3px;display:flex;flex-direction:column;overflow:hidden;' +
        'left:' + tl + 'px;top:' + top(r) + 'px;width:' + tw + 'px;height:' + h + 'px;justify-content:' + (va === 'top' ? 'flex-start' : va === 'middle' ? 'center' : 'flex-end') + ';' +
        'text-align:' + ha + ';font:' + fontCss(f) + ';line-height:' + ((f.size || 10) * PT * LH) + 'px;color:' + (f.color || '#000'));
      const span = el('span', '', 'display:block;white-space:' + (wrap === 'WRAP' ? 'pre-wrap' : 'pre') + (wrap === 'WRAP' ? ';overflow-wrap:break-word' : '') + (f.line === 'underline' ? ';text-decoration:underline' : f.line === 'line-through' ? ';text-decoration:line-through' : ''));
      if (more.rich && more.rich.length) {
        const cuts = [0, s.length]; more.rich.forEach(run => { cuts.push(Math.max(0, Math.min(s.length, run.s)), Math.max(0, Math.min(s.length, run.e))); });
        const list = Array.from(new Set(cuts)).sort((a, b) => a - b);
        for (let q = 0; q < list.length - 1; q++) {
          const a = list[q], b = list[q + 1], sp = document.createElement('span'); sp.textContent = s.slice(a, b);
          more.rich.forEach(run => { if (run.s <= a && run.e >= b) { if (run.weight) sp.style.fontWeight = run.weight === 'bold' ? 700 : 400; if (run.color) sp.style.color = run.color; if (run.size) sp.style.fontSize = (run.size * PT) + 'px'; if (run.style) sp.style.fontStyle = run.style; } });
          span.appendChild(sp);
        }
      } else span.textContent = s;
      if (more.link) {
        const a = el('a', 'tk-link', 'color:inherit;text-decoration:underline;text-decoration-color:rgba(17,85,204,.55);text-underline-offset:2px');
        // a link to a tab of the Hub itself (#gid=…) is the app's to open; other links open in a new browser tab
        const inner = /#gid=\d+/.test(more.link);
        a.href = /^https?:|^mailto:/i.test(more.link) ? more.link : '#';
        if (/^https?:/i.test(more.link) && !inner) { a.target = '_blank'; a.rel = 'noopener noreferrer'; }
        else a.addEventListener('click', e => { e.preventDefault(); if (on.link) on.link(more.link, s); });
        while (span.firstChild) a.appendChild(span.firstChild);
        span.appendChild(a);
      }
      t.appendChild(span);
      if (more.edit !== undefined && !pk) {   // 0.5: words you can change (an email's subject and parts): click to write
        t.classList.add('tk-edit'); t.tabIndex = 0; t.setAttribute('role', 'button'); t.title = 'Click to change these words'; t.style.zIndex = 4;
        const go = () => { if (on.edit) on.edit({ a1: colA1(c) + r, r, c, text: more.edit }, t.getBoundingClientRect()); };
        t.addEventListener('click', e => { if (e.target.closest && e.target.closest('a')) return; go(); });
        t.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); go(); } });
      }
      if (pk) { t.classList.add('tk-pick'); t.tabIndex = 0; t.setAttribute('role', 'button'); t.setAttribute('aria-haspopup', 'listbox'); t.title = 'Choose'; t.appendChild(el('span', 'tk-dd', '')); hook(t, pk); t.style.zIndex = 4; }
      else if (more.edit === undefined && clickable(r, c)) hookCell(t, r, c);   // 0.9
      L.appendChild(t);
    }
    // 0.5: your Hub's own buttons, where it puts them (a cell, then pixels from its corner); each runs its action
    (page.buttons || []).forEach(b => {
      if (!(b.r >= 1 && b.r <= nR && b.c >= 1 && b.c <= nC)) return;
      const btn = el('button', 'tk-btn', 'position:absolute;z-index:7;left:' + (X[b.c] + (b.dx || 0)) + 'px;top:' + (top(b.r) + (b.dy || 0)) + 'px;width:' + b.w + 'px;height:' + b.h + 'px');
      btn.type = 'button'; btn.dataset.fn = b.fn;
      if (b.img) { const im = document.createElement('img'); im.src = b.img; im.alt = b.alt || b.fn; im.draggable = false; btn.appendChild(im); } else btn.textContent = b.alt || b.fn;
      btn.title = b.alt || '';
      btn.addEventListener('click', () => { if (on.button) on.button(b, btn); });
      layer(b.r).appendChild(btn);
    });
    function hook(node, pk) {
      node.dataset.a1 = pk.a1;
      const go = () => { if (on.pick) on.pick(pk, node.getBoundingClientRect()); };
      node.addEventListener('click', go);
      node.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } });
    }
    return { width: totalW, height: totalH };
  }

  // ---------------------------------------------------------------------------------------------- charts
  const NS = 'http://www.w3.org/2000/svg';
  function svgEl(tag, attrs, text) { const e = document.createElementNS(NS, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); if (text !== undefined) e.textContent = text; return e; }
  /** A chart the Hub built with Charts (line or column): its data table and options, drawn as SVG at its own size, fitted to the cell. */
  function chart(spec, boxW, boxH) {
    const t = spec.table || { cols: [], rows: [] }, o = spec.options || {};
    const Wd = spec.w || boxW, Ht = spec.h || boxH;
    const svg = svgEl('svg', { viewBox: '0 0 ' + Wd + ' ' + Ht, width: '100%', height: '100%', preserveAspectRatio: 'xMidYMid meet', role: 'img', 'aria-label': spec.alt || spec.title || 'Chart' });
    svg.appendChild(svgEl('title', {}, spec.alt || spec.title || 'Chart'));
    svg.appendChild(svgEl('rect', { x: 0, y: 0, width: Wd, height: Ht, fill: o.backgroundColor || '#FFFFFF' }));
    if (!t.rows.length || t.cols.length < 2) return svg;
    const fs = o.fontSize || 14, ink = '#4A5260', muted = '#6B7280';
    const area = o.chartArea || { left: 60, top: 60, width: Wd - 90, height: Ht - 110 };
    const ax = area.left, ay = area.top, aw = area.width, ah = area.height;
    const series = t.cols.slice(1).map((col, i) => ({ label: col.label, color: (spec.colors || [])[i] || ['#6B1F2A', '#4A5260', '#2F5D8A', '#B3261E', '#C9A227'][i % 5], style: (o.series || {})[i] || {} }));
    const stringX = t.cols[0].type === 'string';
    const xs = t.rows.map((r, i) => stringX ? i : Number(r[0]));
    const hv = o.hAxis || {}, vv = o.vAxis || {};
    let xmin = hv.viewWindow && hv.viewWindow.min !== undefined ? hv.viewWindow.min : Math.min(...xs), xmax = hv.viewWindow && hv.viewWindow.max !== undefined ? hv.viewWindow.max : Math.max(...xs);
    if (stringX) { xmin = -0.5; xmax = t.rows.length - 0.5; }
    if (xmax === xmin) { xmax += 1; xmin -= 1; }
    const vals = []; t.rows.forEach(r => r.slice(1).forEach(v => { if (v !== null && v !== undefined && v !== '') vals.push(Number(v)); }));
    let ymin = spec.range ? spec.range[0] : Math.min(0, ...vals), ymax = spec.range ? spec.range[1] : Math.max(1, ...vals);
    if (ymax === ymin) ymax = ymin + 1;
    const px = x => ax + (x - xmin) / (xmax - xmin) * aw, py = y => ay + ah - (y - ymin) / (ymax - ymin) * ah;
    const fmtY = v => /'%'/.test(vv.format || '') ? Math.round(v) + '%' : String(Math.round(v * 100) / 100);
    // grid and axis labels
    const yt = vv.ticks || (() => { const n = Math.min((vv.gridlines && vv.gridlines.count) || 5, 6), out = []; for (let k = 0; k < n; k++) out.push(ymin + (ymax - ymin) * k / (n - 1)); return out; })();
    const tfs = (vv.textStyle && vv.textStyle.fontSize) || fs;
    yt.forEach(v => {
      svg.appendChild(svgEl('line', { x1: ax, x2: ax + aw, y1: py(v), y2: py(v), stroke: (vv.gridlines && vv.gridlines.color) || '#E4DFD8', 'stroke-width': 1 }));
      svg.appendChild(svgEl('text', { x: ax - 10, y: py(v) + tfs * 0.35, 'text-anchor': 'end', 'font-size': tfs, fill: (vv.textStyle && vv.textStyle.color) || muted, 'font-family': FONT }, fmtY(v)));
    });
    const hfs = (hv.textStyle && hv.textStyle.fontSize) || fs;
    const xt = stringX ? t.rows.map((r, i) => ({ v: i, f: String(r[0]) })) : (hv.ticks || []).map(k => typeof k === 'object' ? k : { v: k, f: String(k) });
    xt.forEach(k => {
      if (!stringX) svg.appendChild(svgEl('line', { x1: px(k.v), x2: px(k.v), y1: ay, y2: ay + ah, stroke: (hv.gridlines && hv.gridlines.color) || '#F3EEE8', 'stroke-width': 1 }));
      svg.appendChild(svgEl('text', { x: px(k.v), y: ay + ah + hfs * 1.4, 'text-anchor': 'middle', 'font-size': hfs, fill: (hv.textStyle && hv.textStyle.color) || muted, 'font-family': FONT }, k.f));
    });
    svg.appendChild(svgEl('line', { x1: ax, x2: ax + aw, y1: ay + ah, y2: ay + ah, stroke: '#9AA0A6', 'stroke-width': 1 }));
    // the lines (gaps where a value is missing) or columns
    series.forEach((sr, i) => {
      const lw = sr.style.lineWidth !== undefined ? sr.style.lineWidth : 2, ps = sr.style.pointSize !== undefined ? sr.style.pointSize : 0;
      const dash = sr.style.lineDashStyle ? sr.style.lineDashStyle.join(' ') : '';
      if (spec.kind === 'column' || spec.kind === 'bar') {
        const n = series.length, bw = aw / t.rows.length * 0.7 / n;
        t.rows.forEach((r, k) => { const v = r[i + 1]; if (v === null || v === undefined || v === '') return; const x = px(xs[k]) - bw * n / 2 + bw * i; svg.appendChild(svgEl('rect', { x, y: py(Number(v)), width: bw, height: Math.max(0, py(ymin) - py(Number(v))), fill: sr.color })); });
        return;
      }
      let d = '', pen = false;
      t.rows.forEach((r, k) => { const v = r[i + 1]; if (v === null || v === undefined || v === '') { pen = false; return; } d += (pen ? ' L ' : ' M ') + px(xs[k]).toFixed(1) + ' ' + py(Number(v)).toFixed(1); pen = true; });
      if (d && lw > 0) svg.appendChild(svgEl('path', { d: d.trim(), fill: 'none', stroke: sr.color, 'stroke-width': lw, 'stroke-dasharray': dash, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }));
      if (ps > 0) t.rows.forEach((r, k) => { const v = r[i + 1]; if (v === null || v === undefined || v === '') return; svg.appendChild(svgEl('circle', { cx: px(xs[k]), cy: py(Number(v)), r: ps / 2, fill: sr.color })); });
    });
    // title and legend
    const ts = o.titleTextStyle || {};
    if (spec.title) svg.appendChild(svgEl('text', { x: ax, y: Math.max(ts.fontSize || fs, 20) + 6, 'font-size': ts.fontSize || fs + 2, 'font-weight': ts.bold ? 700 : 400, fill: ts.color || ink, 'font-family': FONT }, spec.title));
    const lg = o.legend || {}, lfs = (lg.textStyle && lg.textStyle.fontSize) || fs;
    if (spec.legend !== 'none' && lg.position !== 'none') {
      let lx = ax, ly = Math.max(ts.fontSize || fs, 20) + 14 + lfs;
      series.forEach(sr => {
        svg.appendChild(svgEl('line', { x1: lx, x2: lx + 26, y1: ly - lfs * 0.35, y2: ly - lfs * 0.35, stroke: sr.color, 'stroke-width': Math.max(3, sr.style.lineWidth || 3), 'stroke-dasharray': sr.style.lineDashStyle ? sr.style.lineDashStyle.join(' ') : '' }));
        const label = svgEl('text', { x: lx + 32, y: ly, 'font-size': lfs, fill: (lg.textStyle && lg.textStyle.color) || ink, 'font-family': FONT }, sr.label);
        svg.appendChild(label);
        lx += 32 + textWidth(sr.label, { size: lfs / PT }) + 28;
      });
    }
    return svg;
  }

  window.TKdraw = { draw, chart };
})();
