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
      after: ss => { try { G.PropertiesService.getDocumentProperties().deleteProperty('MTSS_SIG'); } catch (e) { /* none */ } tryCall('buildMtssPlanning_', ss); } },
    // 0.5: the Parent Email tab, drawn by your Hub's own code on the copy (never sent back): needs Family emails in the app
    email: { title: 'Family email', tab: () => hubSH().PEMAIL || 'Parent Email', custom: true, family: true, start: 'openParentEmail',
      // the words you can change: the subject, each part of the email, the plan's numbers, another address
      edit: (sh, r, c) => c >= 3 && c <= 8 && /^(subject|text:|plan:values|to:other)/.test(String((sh.peek(r, 10) || {}).v || '')) }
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
    if (V.custom) {
      let sh = ss.getSheetByName(tab);
      if (!sh && V.start) {
        const r = TK.act.run(ctx, { fn: V.start });
        if (!r.ok) throw new Error(r.refused ? 'Your Hub\'s ' + V.title + ' ' + r.refused + ', which the app doesn\'t save.' : (r.error || 'Your Hub asked something first.'));
        sh = ss.getSheetByName(tab);
      }
      if (!sh) throw new Error('Your Hub didn\'t draw its ' + V.title + ' tab.');
      sh.auto = () => recalc(ctx, name, sh);
      sh.stale = true;
      return (ctx.drawn[name] = { sh, spec: { widths: [], validations: [], cf: [], keep: [] }, stored: null, last: null, custom: true });
    }
    if (!(tab in ctx.stored)) ctx.stored[tab] = ss.sheets.find(s => s.name === tab) || null;
    const stored = ctx.stored[tab];
    let at = ss.sheets.findIndex(s => s.name === tab);
    // 1.4: the tab as drawn last time, if it's still here (let go after a change: your Hub's code may have set one of
    // its picks since, like 🔎 Find a student setting Student Overview's student): what it holds now wins
    const prev = at >= 0 ? ss.sheets[at] : null, orphan = prev && prev !== stored ? prev : null;
    if (at >= 0) ss.sheets.splice(at, 1); else at = ss.sheets.length;
    const sh = new TK.sheets.Sheet(ss, tab);
    ss.sheets.splice(at, 0, sh);
    if (orphan && ss.active === orphan) ss.active = sh;
    if (stored) sh.sheetId = stored.sheetId;
    sh.calcing = true;   // nothing is worked out while it's being drawn
    let spec;
    try {
      spec = V.spec(ss, G.settingsLayout_(ss));
      G.applySpec_(ss, spec);
      const mine = ctx.picks[name] || {};
      (spec.keep || []).forEach(a1 => {
        let v = a1 in mine ? mine[a1] : '';
        if (orphan) { try { const rg = orphan.getRange(a1), x = orphan.peek(rg.r, rg.c); if (x && !x.f) { v = x.v; (ctx.picks[name] = ctx.picks[name] || {})[a1] = v; } } catch (e) { /* moved */ } }
        else if (!(a1 in mine) && stored) { try { v = stored.getRange(a1).getValue(); } catch (e) { v = ''; } }
        if (v !== '' && v !== null && v !== undefined) { try { sh.getRange(a1).setValue(v); } catch (e) { /* moved */ } }
      });
    } finally { sh.calcing = false; }
    sh.auto = () => recalc(ctx, name, sh);
    sh.stale = true;
    const d = ctx.drawn[name] = { sh, spec, stored, last: null };
    if (V.after) { V.after(ss); }
    return d;
  }

  function recalc(ctx, name, sh) {
    const d = ctx.drawn[name];
    // 1.4: a view let go after a change (it's drawn again when it's next shown) can still be read by your Hub's code
    // meanwhile (🔎 Find a student reads Student Overview's hour): it works itself out as it is
    if (!d || (sh && d.sh !== sh)) return TK.formula.recalc(ctx.book, sh, { now: ctx.now });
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

  /**
   * A pick or a change in the app (a student, an hour, a tick, the words of an email): the cell changes on the copy,
   * then the Hub's own edit code runs, as in Sheets. 0.5: as one action, so whatever it changes in your data (a note
   * un-pinned on Student Overview) is saved like any other change, and a question or a refusal undoes it.
   * Returns { page, patch, dialogs, alerts, toasts } or { ask } / { refused } / { error } with the page as it was.
   */
  function pick(ctx, name, a1, value, answers) {
    const d = ensure(ctx, name), sh = d.sh;
    const host = ctx.note.host = TK.services.newHost();
    host.answers = (answers || []).slice();
    const tx = TK.journal.begin(ctx.book);
    let p;
    try {
      const rg = sh.getRange(a1), old = rg.getValue();
      rg.setValue(value);
      sh.fresh_();
      const e = { range: rg, value: value, oldValue: old, source: ctx.book, user: G.Session.getActiveUser(), authMode: 'FULL', triggerUid: 'toolkit-app' };
      tryCall('onEdit', e);
      tryCall('hubEdited', e);
      p = host.asked ? null : TK.journal.patch(tx, TK.act.policy(ctx));
    } catch (err) {
      TK.journal.rollback(tx); stale(ctx);
      return { error: String(err && err.message || err), page: page(ctx, name) };
    }
    if (host.asked || p.refused) {
      TK.journal.rollback(tx); stale(ctx);
      return host.asked ? { ask: host.asked } : { refused: p.refused, page: page(ctx, name) };
    }
    TK.journal.end(tx);
    (ctx.picks[name] = ctx.picks[name] || {})[a1] = value;
    // what the Hub's code set (the hour for a new student) is kept for the next redraw too
    (d.spec.keep || []).forEach(k => { try { ctx.picks[name][k] = sh.getRange(k).getValue(); } catch (err) { /* moved */ } });
    if (p.ops.length) changed(ctx, name);
    sh.fresh_();
    return { page: page(ctx, name), patch: p.ops.length ? { ops: p.ops, tabs: p.tabs, cells: p.cells, what: TK.journal.summary(p.ops) } : null,
      dialogs: host.dialogs, alerts: host.alerts, toasts: host.toasts };
  }
  /** Something was undone on the copy: the views work themselves out again. */
  function stale(ctx) { Object.keys(ctx.drawn).forEach(n => { ctx.drawn[n].sh.stale = true; }); }
  /** Your data changed (a save): views other than the one in hand are drawn again from it next time; this one works itself out again. */
  function changed(ctx, keep) {
    Object.keys(ctx.drawn).forEach(n => { if (n === keep || ctx.drawn[n].custom) ctx.drawn[n].sh.stale = true; else delete ctx.drawn[n]; });
  }

  /**
   * 0.5 · Family emails in the app: one student's family rows (and your wording) from the Toolkit Helper, put on the
   * copy's own tabs (partial: only the students asked for). Kept on this Mac only while the app is open; never sent back.
   */
  function family(ctx, ans) {
    const dec = v => (v && typeof v === 'object' && '$d' in v ? new Date(v.$d) : v);
    let added = 0;
    (ans && ans.tabs || []).forEach(t => {
      if (t.missing || !t.header) return;
      let sh = ctx.book.getSheetByName(t.tab);
      if (!sh) {
        sh = new TK.sheets.Sheet(ctx.book, t.tab);
        ctx.book.sheets.push(sh);
        sh.maxC = Math.max(26, t.cols || t.header.length); sh.maxR = 1000; sh.hidden = true;
        if (t.header.length) sh.getRange(1, 1, 1, t.header.length).setValues([t.header.map(dec)]);
      }
      const w = Math.max(1, sh.getLastColumn()), lr = sh.getLastRow();
      const have = new Set(lr > 1 ? sh.getRange(2, 1, lr - 1, w).getValues().map(r => JSON.stringify(r.map(v => v instanceof Date ? v.getTime() : v))) : []);
      (t.rows || []).forEach(row => {
        const vals = row.v.slice(0, w).map(dec); while (vals.length < w) vals.push('');
        const key = JSON.stringify(vals.map(v => v instanceof Date ? v.getTime() : v));
        if (have.has(key)) return;
        have.add(key);
        const at = sh.getLastRow() + 1;
        if (at > sh.maxR) sh.maxR = at + 100;
        sh.getRange(at, 1, 1, w).setValues([vals]);
        added++;
      });
      if (ctx.missingTabs) ctx.missingTabs.delete(t.tab);
    });
    (ctx.familyFor = ctx.familyFor || {})[String(ans && ans.student || '')] = true;
    if (added) changed(ctx, null);
    return added;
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
  function lockText(text, what) {   // (0.5: with Family emails in the app on, the family tabs aren't missing for the student in hand)
    const m = /^(.*?)\s+·\s+\(?\d+\)?\s*$/.exec(String(text));
    if (m) return m[1] + '  ·  🔒 in your Hub only';
    if (what.length === 1 && what[0] === 'Photos') return '🔒  Photos stay in your Hub (in your Toolkit Helper\'s Settings, Photos in the app brings them here).';   // 1.0
    return '🔒  ' + what.join(' and ') + ' stay in your Hub. The app doesn’t bring them to this Mac.';
  }

  const hasLook = x => (x.v !== '' && x.v !== null && x.v !== undefined) || !!x.f || !!(x.fmt && (x.fmt.bg || x.fmt.bt || x.fmt.bb || x.fmt.dv));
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
      const who = !!v.range && /^'?Student Overview'?!\$?L\$?\d/.test(String(v.range));   // the Hub's list of students
      out[p[0] + ',' + p[1]] = { id: 'p' + i, a1: TK.formula.a1Of(p[0], p[1]), r: p[0], c: p[1], kind: 'list', options, value: x ? String(x.d !== undefined ? x.d : (x.v instanceof Date ? '' : x.v)) : '', who };
    });
    (d.spec.keep || []).forEach((k, i) => {
      let p; try { p = a1(k, sh.maxR); } catch (e) { return; }
      const x = sh.peek(p[0], p[1]);
      if (x && x.fmt.dv && x.fmt.dv.type === 'checkbox') out[p[0] + ',' + p[1]] = { id: 'k' + i, a1: TK.formula.a1Of(p[0], p[1]), r: p[0], c: p[1], kind: 'checkbox', value: x.v === true };
    });
    return out;
  }
  /** 0.5: a custom view's pickers come from the tab's own dropdowns and checkboxes (your Hub set them). */
  function sheetPickers(ctx, sh) {
    const out = {};
    let i = 0;
    for (const k in sh.cells) {
      const x = sh.cells[k], dv = x.fmt && x.fmt.dv;
      if (!dv) continue;
      const j = k.indexOf(','), r = +k.slice(0, j), c = +k.slice(j + 1);
      if (dv.type === 'checkbox') { out[k] = { id: 's' + (i++), a1: TK.formula.a1Of(r, c), r, c, kind: 'checkbox', value: x.v === true }; continue; }
      let options = null, who = false;
      try {
        if (dv.values && dv.values.length) options = dv.values.map(String);
        else if (dv.range) {
          who = dv.range.tab === hubSH().STUDENT && dv.range.c === 12;   // the Hub's list of students (Student Overview, column L)
          if (who) ensure(ctx, 'student');                               // (drawn by Student Overview: draw it first)
          const src = ctx.book.getSheetByName(dv.range.tab);
          if (src) options = uniqueNonEmpty(src.getRange(dv.range.r, dv.range.c, Math.min(dv.range.nr, Math.max(1, src.maxR - dv.range.r + 1)), dv.range.nc).getDisplayValues());
        }
      } catch (e) { options = null; }
      if (!options) continue;
      out[k] = { id: 's' + (i++), a1: TK.formula.a1Of(r, c), r, c, kind: 'list', options, value: String(x.d !== undefined ? x.d : (x.v instanceof Date ? '' : x.v)), who };
    }
    return out;
  }
  /**
   * 0.5: your Hub's own buttons on a view (the pictures it puts on the tab, each running one of its functions): where
   * they sit (a cell, then pixels from its corner), their size and picture. On a drawn view the Hub's BUTTONS list says.
   */
  function buttonsOf(sh) {
    const list = typeof BUTTONS !== 'undefined' ? BUTTONS : [], png = typeof BUTTON_PNG !== 'undefined' ? BUTTON_PNG : {};   // eslint-disable-line no-undef
    const picture = (fn, blob) => {
      const b = list.find(x => x[0] === sh.name && x[2] === fn);
      if (b && png[b[1]]) return 'data:image/png;base64,' + png[b[1]];
      try { return blob ? 'data:image/png;base64,' + G.Utilities.base64Encode(blob.getBytes()) : ''; } catch (e) { return ''; }
    };
    const out = [];
    (sh.images || []).forEach(im => { if (im.script) out.push({ fn: im.script, r: im.row, c: im.col, dx: im.dx || 0, dy: im.dy || 0, w: im.w || 120, h: im.h || 32, img: picture(im.script, im.blob), alt: im.alt || '' }); });
    if (!out.length) list.filter(b => b[0] === sh.name).forEach(b => out.push({ fn: b[2], r: b[4], c: b[3], dx: b[5], dy: b[6], w: b[7], h: b[8], img: png[b[1]] ? 'data:image/png;base64,' + png[b[1]] : '', alt: b[1] }));
    return out;
  }
  function chartOf(img) {
    const url = String(img.url || ''), m = /^data:image\/png;base64,(.+)$/.exec(url);
    // 1.0: any other picture in a cell (a student's or staff photo): drawn as it is
    const pic = () => (/^data:image\/(png|jpe?g|gif|webp);base64,/i.test(url) || /^https:\/\/[a-z0-9.-]*googleusercontent\.com\//i.test(url) ? { img: url, alt: img.alt || '' } : { alt: img.alt || '' });
    if (!m) return pic();
    try {
      const bin = typeof atob !== 'undefined' ? atob(m[1]) : G.Buffer.from(m[1], 'base64').toString('binary');
      const bytes = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const text = new TextDecoder().decode(bytes);
      if (text.indexOf('TKCHART:') !== 0) return pic();
      return Object.assign(JSON.parse(text.slice(8)), { alt: img.alt || '' });
    } catch (e) { return { alt: img.alt || '' }; }
  }
  /** Column widths and row heights (0: hidden). */
  function sizesOf(sh, nR, nC, hideRows) {
    const colW = [], hiddenCols = [];
    for (let c = 1; c <= nC; c++) { colW.push(sh.colW[c] || 100); hiddenCols.push(!!sh.hiddenCols[c]); }
    const rowH = []; for (let r = 1; r <= nR; r++) rowH.push(sh.hiddenRows[r] || (hideRows && hideRows.has(r)) ? 0 : (sh.rowH[r] || 21));
    return { colW, hiddenCols, rowH };
  }
  /** Conditional formats: a drawn view's (its spec), or the tab's own formula rules. */
  function rulesOf(sh, specCf, nR) {
    const own = () => (sh.cf || []).map(b => { const j = b && b.json; if (!j || j.when !== 'formula' || !j.ranges || !j.ranges[0]) return null; const g = j.ranges[0]; return { a1: TK.formula.a1Of(g[0], g[1]) + ':' + TK.formula.a1Of(g[0] + g[2] - 1, g[1] + g[3] - 1), formula: j.value, bg: j.bg, color: j.color, bold: j.bold }; }).filter(Boolean);
    return (specCf ? specCf : own()).map(c => { let p; try { p = TK.sheets.a1(c.a1, sh.maxR); } catch (e) { return null; } return { r1: p[0], c1: p[1], r2: Math.min(p[0] + p[2] - 1, nR), c2: p[1] + p[3] - 1, f: c.formula, fmt: { bg: c.bg, color: c.color, weight: c.bold ? 'bold' : undefined } }; }).filter(Boolean);
  }
  /** Each cell's words and look (conditional formats applied), with its picker, tick box, link, chart or words to change. */
  function cellsOf(ctx, sh, nR, nC, rowH, hiddenCols, rules, o) {
    const FX = TK.formula, tz = ctx.book.tz, picks = o.picks || {}, locked = o.locked || new Map(), hush = o.hush || new Set();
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
      const ed = !!o.edit && !pk && cb === null && !(x && x.f) && o.edit(sh, r, c);
      if (!s && !chart && cb === null && !pk && !ed && !eff.bg && !eff.bt && !eff.bb && !eff.bl && !eff.br) continue;
      const key = JSON.stringify(eff);
      let k = fidx.get(key); if (k === undefined) { k = fmts.length; fmts.push(eff); fidx.set(key, k); }
      const cell = [r, c, s, k], more = {};
      if (link) more.link = link; if (chart) more.chart = chart; if (cb !== null) more.cb = cb; if (pk) more.pick = pk.id;
      if (num) more.num = 1; if (bool) more.bool = 1; if (base.rich && base.rich.length && s) more.rich = base.rich;
      if (ed) more.edit = x && !(x.v instanceof Date) ? String(x.v === null || x.v === undefined ? '' : x.v) : '';
      if (Object.keys(more).length) cell.push(more);
      cells.push(cell);
    }
    return { fmts, cells };
  }
  /**
   * 0.6 · A tab as your Hub prints it (exportPagePdf_): columns 1 to lastCol, down to the last row that shows
   * something, tall blank rows (a list's unused rows) and the Hub's buttons left out. The app draws it to print on this
   * Mac, in place of the PDF your Hub would save in your Drive.
   */
  function printPage(ctx, sh, lastCol, landscape) {
    const view = Object.keys(ctx.drawn || {}).find(n => ctx.drawn[n].sh === sh), d = view ? ctx.drawn[view] : null;
    if (typeof sh.fresh_ === 'function') sh.fresh_();
    if (!d && sh.getRange(1, 1, Math.max(1, sh.getLastRow()), Math.max(1, sh.getLastColumn())).getFormulas().some(r => r.some(Boolean))) TK.formula.recalc(ctx.book, sh, { now: ctx.now });
    const nC = Math.max(1, Math.min(26, Number(lastCol) || sh.getLastColumn() || 1)), last = Math.max(1, sh.getLastRow());
    const used = [];
    for (let r = 1; r <= last; r++) {
      let u = false;
      for (let c = 1; c <= nC && !u; c++) {
        const x = sh.peek(r, c);
        if (!x) continue;
        if (x.f || (x.v && typeof x.v === 'object' && x.v.image)) u = true;
        else if (String(x.d !== undefined ? x.d : TK.formula.display(TK.formula.cellValue(x, ctx.book.tz), x.fmt && x.fmt.nf)).trim() !== '') u = true;
      }
      used.push(u);
    }
    let nR = 1;
    used.forEach((u, i) => { if (u) nR = i + 1; });
    sh.merges.forEach(m => { if (m[1] <= nC && m[0] <= nR) nR = Math.max(nR, Math.min(m[0] + m[2] - 1, last)); });
    // on a view, a blank row taller than a spacer is an unused list row: left out, as your Hub does. A laid-out page (an
    // agreement) keeps every row: its signature lines are blank rows too.
    const hide = new Set();
    if (d) for (let r = 1; r <= nR; r++) if (!used[r - 1] && sh.getRowHeight(r) > 19) hide.add(r);
    const { colW, hiddenCols, rowH } = sizesOf(sh, nR, nC, hide);
    const rules = rulesOf(sh, d && !d.custom ? d.spec.cf : null, nR);
    const { fmts, cells } = cellsOf(ctx, sh, nR, nC, rowH, hiddenCols, rules, {});
    // rows whose height your Hub never set grow to fit wrapped words, as in Sheets (the app measures them: actions.js)
    const autoRows = []; for (let r = 1; r <= nR; r++) if (!sh.rowH[r] && rowH[r - 1]) autoRows.push(r);
    return { view: view || '', title: sh.getName(), tab: sh.getName(), print: true, landscape: !!landscape, nR, nC, colW, hiddenCols, rowH, autoRows, frozenR: 0,
      merges: sh.merges.filter(m => m[1] <= nC && m[0] <= nR), fmts, cells, pickers: [], buttons: [], formulas: { worked: 0, ms: 0, unknown: [], internal: [], missing: [] }, pageMs: 0, notes: [] };
  }

  /** What the app draws for a view: sizes, merges, each cell's words and look (conditional formats applied), pickers, charts. */
  function page(ctx, name) {
    const V = VIEWS[name];
    if (V.family && !ctx.family) return { view: name, title: V.title, locked: 'family', nR: 0, nC: 0, colW: [], hiddenCols: [], rowH: [], frozenR: 0, merges: [], fmts: [], cells: [], pickers: [], buttons: [], formulas: { worked: 0, ms: 0, unknown: [], internal: [], missing: [] }, pageMs: 0, notes: [] };
    const d = ensure(ctx, name), sh = d.sh, spec = d.spec;
    const t0 = Date.now();
    let nC = Math.max(1, spec.widths.length);
    if (d.custom) { nC = 1; for (const k in sh.colW) nC = Math.max(nC, +k); for (const k in sh.cells) { const c = +k.slice(k.indexOf(',') + 1); if (hasLook(sh.cells[k])) nC = Math.max(nC, c); } nC = Math.min(nC, 26); }
    let nR = 1;
    for (const k in sh.cells) {
      const i = k.indexOf(','), r = +k.slice(0, i), c = +k.slice(i + 1);
      if (c > nC || r <= nR) continue;
      const x = sh.cells[k];
      if ((x.v !== '' && x.v !== null && x.v !== undefined) || x.fmt.bg || x.fmt.bt || x.fmt.bb || (x.fmt.dv && x.fmt.dv.type === 'checkbox')) nR = r;
    }
    sh.merges.forEach(m => { if (m[1] <= nC) nR = Math.max(nR, m[0] + m[2] - 1); });
    nR = Math.min(nR + 1, sh.maxR, 1500);
    const { colW, hiddenCols, rowH } = sizesOf(sh, nR, nC);
    const rules = rulesOf(sh, d.custom ? null : spec.cf, nR);
    const picks = d.custom ? sheetPickers(ctx, sh) : pickersOf(ctx, name, d);
    const locked = lockedOf(d), hush = new Set();
    locked.forEach(L => { const g = L.a.region; if (g) for (let r = g.r1; r <= g.r2; r++) for (let c = g.c1; c <= g.c2; c++) if (r !== L.a.r || c !== L.a.c) hush.add(r + ',' + c); });
    const { fmts, cells } = cellsOf(ctx, sh, nR, nC, rowH, hiddenCols, rules, { picks, locked, hush, edit: V.edit || null });
    const last = d.last || {};
    return { view: name, title: VIEWS[name].title, tab: sh.name, nR, nC, colW, hiddenCols, rowH, frozenR: Math.min(sh.frozenR || 0, nR), merges: sh.merges.filter(m => m[1] <= nC && m[0] <= nR),
      fmts, cells, pickers: Object.values(picks).map(p => ({ id: p.id, a1: p.a1, r: p.r, c: p.c, kind: p.kind, options: p.options, value: p.value, who: !!p.who })),
      buttons: buttonsOf(sh), family: !!ctx.family,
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
  // 1.5: tabs the app brings only by your App Settings (Family emails, Photos in the app), or never
  const KEPT_OUT = ['Family Contacts', 'Parent Email Log', 'Email Wording', 'Staff', 'Photos', 'Hall Pass Photos', 'Parent Email'];
  function check(ctx, name) {
    const V = VIEWS[name];
    if (!V.formulas) return null;
    const tab = V.tab();
    const storedNow = ctx.stored[tab] !== undefined ? ctx.stored[tab] : ctx.book.sheets.find(s => s.name === tab);
    if (!storedNow) return null;
    const d = draw(ctx, name);
    d.sh.fresh_();
    const st = d.stored, tz = ctx.book.tz, res = { view: name, title: V.title, checked: 0, same: 0, clock: 0, other: 0, kept: 0, differ: [] };
    // 1.4: a formula that reads a tab the app doesn't bring (Staff while Family emails in the app is off…) can't come out
    // the same here: it isn't compared, and the line says how many
    // (1.5: only tabs the app keeps out by your settings; a tab it reads but your Hub doesn't have is missing in Google too)
    const gone = Array.from(new Set([...(d.last.missing || []), ...Array.from(ctx.missingTabs || [])])).filter(t => t && KEPT_OUT.indexOf(t) >= 0 && !ctx.book.getSheetByName(t));
    const readsGone = f => gone.some(t => f.indexOf("'" + t.replace(/'/g, "''") + "'!") >= 0 || (/^[A-Za-z_][\w.]*$/.test(t) && new RegExp('(^|[^\\w.\'])' + t.replace(/\./g, '\\.') + '!').test(f)));
    for (const a of d.last.anchors) {
      const sx = st.peek(a.r, a.c);
      if (!sx || sx.f !== a.f) { res.other++; continue; }
      if (a.flags.indexOf('now') >= 0) { res.clock++; continue; }
      if (gone.length && readsGone(a.f)) { res.kept++; continue; }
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

  TK.views = { VIEWS, session, ensureNames, draw, ensure, pick, page, printPage, check, watch, notes, family, changed, stale, buttonsOf,
    parts: { sizesOf, rulesOf, cellsOf, sheetPickers, hasLook } };   // 0.9: (engine/planner.js draws the Lesson Planner's tabs with these)
})(typeof self !== 'undefined' ? self : globalThis);
