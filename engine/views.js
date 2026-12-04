// Toolkit App · engine/views.js
// The Teacher Hub's views (Dashboard, Student Overview, MTSS Planning) drawn on this computer the way the Hub draws
// them in Sheets: its own layout code (the spec and applySpec_), its own code that fills them (the picker list,
// MTSS Planning, the grade chart) and its own formulas, worked out here (engine/formula.js). A pick made in the app
// (a student, an hour, a page) goes through the Hub's own edit code (onEdit, hubEdited), on the copy only.
// Also: Students to Watch for the session, and the check that the formulas worked out here match your Hub.
(function (G) {
  'use strict';
  const TK = G.TK = G.TK || {};
  /* global SH */
  const fn = n => (typeof G[n] === 'function' ? G[n] : null);
  const notes = [];
  function tryCall(n, ...a) {
    const f = fn(n); if (!f) return undefined;
    try { return f(...a); } catch (e) { notes.push(n + ': ' + String(e && e.message || e).slice(0, 200)); return undefined; }
  }
  const hubSH = () => (typeof SH !== 'undefined' && SH) ? SH : { DASH: 'Dashboard', STUDENT: 'Student Overview', MTSS: 'MTSS Planning', WATCH: 'Students to Watch' };

  // Each view: its tab, how the Hub lays it out, and the Hub's own code that fills it
  const VIEWS = {
    dashboard: { title: 'Dashboard', tab: () => hubSH().DASH, formulas: true,
      spec: (ss, L) => G.dashboardSpec_(L, G.readSettings_(ss).cards),
      picks: a1 => !/^E8/.test(a1) },                                   // E8 changes today's schedule: not a view choice
    student: { title: 'Student Overview', tab: () => hubSH().STUDENT, formulas: true,
      spec: (ss, L) => G.studentSpec_(L),
      after: ss => tryCall('writePickerList_', ss),
      settle: ss => tryCall('writeGradeChartData_', ss) },
    mtss: { title: 'MTSS Planning', tab: () => hubSH().MTSS,
      spec: (ss, L) => G.mtssSpec_(L),
      after: ss => { try { G.PropertiesService.getDocumentProperties().deleteProperty('MTSS_SIG'); } catch (e) { /* none */ } tryCall('buildMtssPlanning_', ss); } }
  };

  /** The session: the copy, the Hub's code loaded, and what's been drawn. */
  function session(ctx) {
    ctx.stored = ctx.stored || {};   // each view's tab as read from Google (for the check, and the picks your Hub shows)
    ctx.drawn = ctx.drawn || {};
    ctx.picks = ctx.picks || {};
    return ctx;
  }

  /** The Hub's named ranges (HUB_PERIODS…), from its own code, when the read didn't bring them. */
  function ensureNames(ctx) {
    const f = fn('namedRanges_'), lay = fn('settingsLayout_');
    if (!f || !lay) return 0;
    let added = 0;
    try {
      const L = lay(ctx.book);
      f(L).forEach(([name, ref]) => {
        if (ctx.book.named[name]) return;
        try { ctx.book.named[name] = ctx.book.getRange(ref.replace(/\$/g, '')); added++; } catch (e) { /* not in the copy */ }
      });
    } catch (e) { notes.push('names: ' + e.message); }
    return added;
  }

  /** Draws a view's tab fresh, the way the Hub does (its spec), keeping the picks your Hub shows (or the app's). */
  function draw(ctx, name) {
    const V = VIEWS[name], ss = ctx.book, tab = V.tab();
    if (!(tab in ctx.stored)) ctx.stored[tab] = ss.sheets.find(s => s.name === tab) || null;
    const stored = ctx.stored[tab];
    let at = ss.sheets.findIndex(s => s.name === tab);
    if (at >= 0) ss.sheets.splice(at, 1); else at = ss.sheets.length;
    const sh = new TK.sheets.Sheet(ss, tab);
    ss.sheets.splice(at, 0, sh);
    if (stored) sh.sheetId = stored.sheetId;
    sh.calcing = true;   // nothing is worked out while it's being drawn
    let spec;
    try {
      spec = V.spec(ss, G.settingsLayout_(ss));
      G.applySpec_(ss, spec);
      const mine = ctx.picks[name] || {};
      (spec.keep || []).forEach(a1 => {
        let v = a1 in mine ? mine[a1] : '';
        if (!(a1 in mine) && stored) { try { v = stored.getRange(a1).getValue(); } catch (e) { v = ''; } }
        if (v !== '' && v !== null && v !== undefined) { try { sh.getRange(a1).setValue(v); } catch (e) { /* moved */ } }
      });
    } finally { sh.calcing = false; }
    sh.auto = () => recalc(ctx, name);
    sh.stale = true;
    const d = ctx.drawn[name] = { sh, spec, stored, last: null };
    if (V.after) { V.after(ss); }
    return d;
  }

  function recalc(ctx, name) {
    const d = ctx.drawn[name];
    d.last = TK.formula.recalc(ctx.book, d.sh, { now: ctx.now });
    return d.last;
  }

  function ensure(ctx, name) {
    let d = ctx.drawn[name];
    if (!d) {
      d = draw(ctx, name);
      d.sh.fresh_();
      if (VIEWS[name].settle) { VIEWS[name].settle(ctx.book); d.sh.fresh_(); }
      d.settled = true;
    } else {
      if (!d.settled && VIEWS[name].settle) { d.sh.fresh_(); VIEWS[name].settle(ctx.book); d.settled = true; }
      d.sh.fresh_();
    }
    return d;
  }

  /** A pick in the app (a student, an hour, a page): the cell changes on the copy, then the Hub's own edit code runs, as in Sheets. */
  function pick(ctx, name, a1, value) {
    const d = ensure(ctx, name), sh = d.sh, rg = sh.getRange(a1), old = rg.getValue();
    rg.setValue(value);
    (ctx.picks[name] = ctx.picks[name] || {})[a1] = value;
    sh.fresh_();
    const e = { range: rg, value: value, oldValue: old, source: ctx.book, user: G.Session.getActiveUser(), authMode: 'FULL', triggerUid: 'toolkit-app' };
    tryCall('onEdit', e);
    tryCall('hubEdited', e);
    // what the Hub's code set (the hour for a new student) is kept for the next redraw too
    (d.spec.keep || []).forEach(k => { try { ctx.picks[name][k] = sh.getRange(k).getValue(); } catch (err) { /* moved */ } });
    sh.fresh_();
    return page(ctx, name);
  }

  // Tabs the app never brings to this computer (the Toolkit Helper refuses them too): what reads them says so instead
  const KEPT = { 'Family Contacts': 'Family contacts', 'Parent Email Log': 'Family emails', 'Parent Email': 'Family emails', 'Photos': 'Photos', 'Hall Pass Photos': 'Photos', 'Staff': 'Staff details', 'Email Wording': 'Email wording' };
  function lockedOf(d) {
    const out = new Map();
    ((d.last && d.last.anchors) || []).forEach(a => {
      const tabs = a.flags.filter(f => /^missing:/.test(f)).map(f => f.slice(8)).filter(t => KEPT[t]);
      if (tabs.length) out.set(a.r + ',' + a.c, { a, what: Array.from(new Set(tabs.map(t => KEPT[t]))) });
    });
    return out;
  }
  function lockText(text, what) {
    const m = /^(.*?)\s+·\s+\(?\d+\)?\s*$/.exec(String(text));
    if (m) return m[1] + '  ·  🔒 in your Hub only';
    return '🔒  ' + what.join(' and ') + ' stay in your Hub. The app doesn’t bring them to this Mac.';
  }

  // ------------------------------------------------------------------------------------------ the page the app draws
  const KEYS = ['bg', 'color', 'weight', 'size', 'family', 'style', 'ha', 'va', 'wrap', 'line', 'bt', 'bb', 'bl', 'br'];
  function uniqueNonEmpty(rows) { const seen = new Set(), out = []; rows.forEach(r => r.forEach(v => { const s = String(v).trim(); if (s && !seen.has(s)) { seen.add(s); out.push(s); } })); return out; }
  function pickersOf(ctx, name, d) {
    const out = {}, sh = d.sh, V = VIEWS[name], a1 = TK.sheets.a1;
    (d.spec.validations || []).forEach((v, i) => {
      if (V.picks && !V.picks(v.a1)) return;
      let p; try { p = a1(v.a1, sh.maxR); } catch (e) { return; }
      let options = null;
      try {
        if (v.list) options = v.list.map(String);
        else if (v.range) { const q = String(v.range).split('!'); const src = ctx.book.sheets.find(s => s.name === q[0].replace(/^'|'$/g, '')); if (src) options = uniqueNonEmpty(src.getRange(q[1].replace(/\$/g, '')).getDisplayValues()); }
        else if (v.named) { const rg = ctx.book.getRangeByName(v.named); if (rg) options = uniqueNonEmpty(rg.getDisplayValues()); }
      } catch (e) { options = null; }
      if (!options) return;
      const x = sh.peek(p[0], p[1]);
      out[p[0] + ',' + p[1]] = { id: 'p' + i, a1: TK.formula.a1Of(p[0], p[1]), r: p[0], c: p[1], kind: 'list', options, value: x ? String(x.d !== undefined ? x.d : (x.v instanceof Date ? '' : x.v)) : '' };
    });
    (d.spec.keep || []).forEach((k, i) => {
      let p; try { p = a1(k, sh.maxR); } catch (e) { return; }
      const x = sh.peek(p[0], p[1]);
      if (x && x.fmt.dv && x.fmt.dv.type === 'checkbox') out[p[0] + ',' + p[1]] = { id: 'k' + i, a1: TK.formula.a1Of(p[0], p[1]), r: p[0], c: p[1], kind: 'checkbox', value: x.v === true };
    });
    return out;
  }
  function chartOf(img) {
    const m = /^data:image\/png;base64,(.+)$/.exec(String(img.url || ''));
    if (!m) return { alt: img.alt || '' };
    try {
      const bin = typeof atob !== 'undefined' ? atob(m[1]) : G.Buffer.from(m[1], 'base64').toString('binary');
      const bytes = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const text = new TextDecoder().decode(bytes);
      if (text.indexOf('TKCHART:') !== 0) return { alt: img.alt || '' };
      return Object.assign(JSON.parse(text.slice(8)), { alt: img.alt || '' });
    } catch (e) { return { alt: img.alt || '' }; }
  }
  /** What the app draws for a view: sizes, merges, each cell's words and look (conditional formats applied), pickers, charts. */
  function page(ctx, name) {
    const d = ensure(ctx, name), sh = d.sh, spec = d.spec, FX = TK.formula, tz = ctx.book.tz;
    const t0 = Date.now();
    const nC = Math.max(1, spec.widths.length);
    let nR = 1;
    for (const k in sh.cells) {
      const i = k.indexOf(','), r = +k.slice(0, i), c = +k.slice(i + 1);
      if (c > nC || r <= nR) continue;
      const x = sh.cells[k];
      if ((x.v !== '' && x.v !== null && x.v !== undefined) || x.fmt.bg || x.fmt.bt || x.fmt.bb || (x.fmt.dv && x.fmt.dv.type === 'checkbox')) nR = r;
    }
    sh.merges.forEach(m => { if (m[1] <= nC) nR = Math.max(nR, m[0] + m[2] - 1); });
    nR = Math.min(nR + 1, sh.maxR, 1500);
    const colW = [], hiddenCols = [];
    for (let c = 1; c <= nC; c++) { colW.push(sh.colW[c] || 100); hiddenCols.push(!!sh.hiddenCols[c]); }
    const rowH = []; for (let r = 1; r <= nR; r++) rowH.push(sh.hiddenRows[r] ? 0 : (sh.rowH[r] || 21));
    const rules = (spec.cf || []).map(c => { let p; try { p = TK.sheets.a1(c.a1, sh.maxR); } catch (e) { return null; } return { r1: p[0], c1: p[1], r2: Math.min(p[0] + p[2] - 1, nR), c2: p[1] + p[3] - 1, f: c.formula, fmt: { bg: c.bg, color: c.color, weight: c.bold ? 'bold' : undefined } }; }).filter(Boolean);
    const picks = pickersOf(ctx, name, d);
    const locked = lockedOf(d), hush = new Set();
    locked.forEach(L => { const g = L.a.region; if (g) for (let r = g.r1; r <= g.r2; r++) for (let c = g.c1; c <= g.c2; c++) if (r !== L.a.r || c !== L.a.c) hush.add(r + ',' + c); });
    const fmts = [], fidx = new Map(), cells = [];
    for (let r = 1; r <= nR; r++) for (let c = 1; c <= nC; c++) {
      if (hiddenCols[c - 1] || !rowH[r - 1]) continue;
      const x = sh.peek(r, c), base = x ? x.fmt : {};
      const eff = {};
      for (const k of KEYS) if (base[k] !== undefined && base[k] !== null) eff[k] = base[k];
      for (const rule of rules) {
        if (r < rule.r1 || r > rule.r2 || c < rule.c1 || c > rule.c2) continue;
        if (FX.bool(FX.evalAt(ctx.book, sh, rule.f, r, c, rule.r1, rule.c1, ctx.now)) === true) { for (const k in rule.fmt) if (rule.fmt[k]) eff[k] = rule.fmt[k]; break; }
      }
      let s = '', link = null, chart = null, cb = null, num = false, bool = false;
      if (x) {
        if (x.v && typeof x.v === 'object' && x.v.image) chart = chartOf(x.v);
        else {
          const v = FX.cellValue(x, tz);
          s = x.d !== undefined ? String(x.d) : FX.display(v, base.nf);
          if (v instanceof FX.HL) link = v.url;
          num = typeof v === 'number' || v instanceof FX.SD; bool = typeof v === 'boolean';
          if (base.dv && base.dv.type === 'checkbox') { cb = v === true; s = ''; }
        }
        const lk = locked.get(r + ',' + c);
        if (lk) { s = lockText(s, lk.what); link = null; }
        else if (hush.has(r + ',' + c)) s = '';
      }
      const pk = picks[r + ',' + c];
      if (!s && !chart && cb === null && !pk && !eff.bg && !eff.bt && !eff.bb && !eff.bl && !eff.br) continue;
      const key = JSON.stringify(eff);
      let k = fidx.get(key); if (k === undefined) { k = fmts.length; fmts.push(eff); fidx.set(key, k); }
      const cell = [r, c, s, k], more = {};
      if (link) more.link = link; if (chart) more.chart = chart; if (cb !== null) more.cb = cb; if (pk) more.pick = pk.id;
      if (num) more.num = 1; if (bool) more.bool = 1; if (base.rich && base.rich.length && s) more.rich = base.rich;
      if (Object.keys(more).length) cell.push(more);
      cells.push(cell);
    }
    const last = d.last || {};
    return { view: name, title: VIEWS[name].title, tab: sh.name, nR, nC, colW, hiddenCols, rowH, frozenR: Math.min(sh.frozenR || 0, nR), merges: sh.merges.filter(m => m[1] <= nC && m[0] <= nR),
      fmts, cells, pickers: Object.values(picks).map(p => ({ id: p.id, a1: p.a1, r: p.r, c: p.c, kind: p.kind, options: p.options, value: p.value })),
      formulas: { worked: (last.anchors || []).length, ms: last.ms || 0, unknown: last.unknown || [], internal: last.internal || [], missing: last.missing || [] },
      pageMs: Date.now() - t0, notes: notes.splice(0, notes.length).slice(0, 10) };
  }

  // ------------------------------------------------------------------------------------------ the check against your Hub
  const fnsOf = f => Array.from(new Set((String(f).replace(/"([^"]|"")*"/g, '""').match(/[A-Z][A-Z0-9_.]*(?=\()/g) || []))).slice(0, 8).join(', ');
  const disp = (x, tz) => !x ? '' : x.d !== undefined ? String(x.d) : TK.formula.display(TK.formula.cellValue(x, tz), x.fmt && x.fmt.nf);
  const norm = s => String(s).replace(/\r\n?/g, '\n').replace(/[  ]+$/gm, '');
  // the same words, or the same number shown with a few more or fewer digits (Sheets' automatic number format)
  const asNum = s => { const t = String(s).replace(/[,$\s]/g, ''); return /^[-+]?(\d+\.?\d*|\.\d+)(E[-+]?\d+)?%?$/i.test(t) ? Number(t.replace(/%$/, '')) * (/%$/.test(t) ? 0.01 : 1) : null; };
  const same = (a, b) => { if (norm(a) === norm(b)) return true; const x = asNum(a), y = asNum(b); return x !== null && y !== null && Math.abs(x - y) <= 1e-6 * Math.max(1, Math.abs(x), Math.abs(y)); };
  /**
   * The formulas on a view, worked out here with your Hub's own picks, against what Google shows in your Hub now:
   * every formula the app wrote the same way, cell by cell. Formulas that use NOW() are left out (Google worked them
   * out at another moment). Values stay in this window; the app shows only where they differ, unless you ask.
   */
  function check(ctx, name) {
    const V = VIEWS[name];
    if (!V.formulas) return null;
    const tab = V.tab();
    const storedNow = ctx.stored[tab] !== undefined ? ctx.stored[tab] : ctx.book.sheets.find(s => s.name === tab);
    if (!storedNow) return null;
    const d = draw(ctx, name);
    d.sh.fresh_();
    const st = d.stored, tz = ctx.book.tz, res = { view: name, title: V.title, checked: 0, same: 0, clock: 0, other: 0, differ: [] };
    for (const a of d.last.anchors) {
      const sx = st.peek(a.r, a.c);
      if (!sx || sx.f !== a.f) { res.other++; continue; }
      if (a.flags.indexOf('now') >= 0) { res.clock++; continue; }
      const reg = a.region || { r1: a.r, c1: a.c, r2: a.r, c2: a.c };
      let bad = null;
      for (let r = reg.r1; r <= reg.r2 && !bad; r++) for (let c = reg.c1; c <= reg.c2; c++) {
        const ours = disp(d.sh.peek(r, c), tz), theirs = disp(st.peek(r, c), tz);
        if (!same(ours, theirs)) { bad = { at: TK.formula.a1Of(r, c), ours, theirs }; break; }
      }
      if (!bad) {
        const below = st.peek(reg.r2 + 1, a.c), mine = d.sh.peek(reg.r2 + 1, a.c);
        if (below && !below.f && disp(below, tz) !== '' && (!mine || disp(mine, tz) === '')) bad = { at: TK.formula.a1Of(reg.r2 + 1, a.c), ours: '', theirs: disp(below, tz) };
      }
      res.checked++;
      if (bad) res.differ.push({ cell: a.a1, at: bad.at, fns: fnsOf(a.f), today: a.flags.indexOf('today') >= 0, ours: bad.ours.slice(0, 300), theirs: bad.theirs.slice(0, 300) });
      else res.same++;
    }
    res.unknown = d.last.unknown; res.internal = d.last.internal; res.missing = d.last.missing;
    return res;
  }

  // ------------------------------------------------------------------------------------------ Students to Watch
  const QUIET_WATCH = ['importNoPassNotes_', 'importTeacherPassNotes_', 'importDepartureNotes_', 'updateHallShift_', 'writeHallRoster_',
    'writeGradeChartData_', 'writePickerList_', 'fillCounselorsByLastName_', 'buildMtssPlanning_', 'watchSoon_', 'reportToolkitFeed_'];
  /** The Hub's computeWatch_ on the copy, with what reaches other tabs and files turned off for the run only. */
  function watch(ctx) {
    const saved = {};
    QUIET_WATCH.forEach(n => { if (fn(n)) { saved[n] = G[n]; G[n] = function () { return 0; }; } });
    try { return TK.run.TASKS.watch(ctx); }
    finally { Object.keys(saved).forEach(n => { G[n] = saved[n]; }); Object.keys(ctx.drawn).forEach(k => { ctx.drawn[k].sh.stale = true; ctx.drawn[k].settled = false; }); }
  }

  TK.views = { VIEWS, session, ensureNames, draw, ensure, pick, page, check, watch, notes };
})(typeof self !== 'undefined' ? self : globalThis);
