// Toolkit App · engine/planner.js
// 0.9 · the Lesson Planner on this Mac. Its Home and views (Day, Week, Month, Semester), and any tab it puts on screen,
// are drawn by its own code on the copy, as Sheets would draw them, and the app shows the tab the planner made active
// (as Sheets does). A click on a lesson goes through its own onSelectionChange; its dropdowns and tick boxes through its
// own onEdit; its buttons, menu and windows through engine/act.js. What it keeps about lessons and links is in its
// Planner State tab (Lesson Planner 2.35), which the copy has and saves like the other tabs; what's on screen (the day,
// the week, the lesson you're on) stays on this Mac, as it stays with each place in Sheets.
// Snappy: a view drawn once is kept with what it was drawn from (the copy's changes so far, the day, the week, the month,
// the lesson you're on); going back to it while none of that changed shows it at once (the planner would draw the same
// page again). Any change to the copy lets every kept view go. warm() draws a view ahead, while you're not clicking.
(function (G) {
  'use strict';
  const TK = G.TK = G.TK || {};
  const VIEW_FN = { Home: 'goHome', Day: 'viewDay', Week: 'viewWeek', Month: 'viewMonth', Semester: 'viewSemester' };
  // what's on screen: carried to a new copy, and kept with the copy on this Mac (never sent to your planner)
  const SCREEN = ['DAY', 'WEEK_START', 'MONTH', 'currentLesson', 'lastView'];
  const MIN = '2.35';   // the first planner whose shared data the app can read and save (its Planner State tab)
  const vnum = v => String(v || '').split('.').map(Number);
  const older = (a, b) => { const x = vnum(a), y = vnum(b); for (let i = 0; i < Math.max(x.length, y.length); i++) { const d = (x[i] || 0) - (y[i] || 0); if (d) return d < 0; } return false; };

  /**
   * The session, once the planner's code is loaded: it was set up in Sheets (its setup never runs here, so nothing on
   * your planner's tabs is restyled or moved by the app), and the screen starts where the app last left it.
   * Returns what the app must know first: the code's version, and whether this planner can be worked on here.
   */
  function session(ctx, o) {
    o = o || {};
    if (typeof G.TOOL_VERSION === 'undefined' || typeof G.drawHome_ !== 'function' || typeof G.docProp_ !== 'function') throw new Error('That isn\'t the Lesson Planner\'s code.');
    ctx.version = String(G.TOOL_VERSION);
    const P = G.PropertiesService.getDocumentProperties();
    P.setProperty('lpStyled', ctx.version);
    if (typeof G.CE_VERSION !== 'undefined') P.setProperty('ceStyled', String(G.CE_VERSION));
    Object.keys(o.screen || {}).forEach(k => { if (SCREEN.indexOf(k) >= 0 && o.screen[k] !== null && o.screen[k] !== undefined && o.screen[k] !== '') P.setProperty(k, String(o.screen[k])); });
    ctx.stateTab = !!ctx.book.getSheetByName(G.STATE_TAB_ || 'Planner State');
    ctx.blocked = older(ctx.version, MIN) ? 'needs Lesson Planner ' + MIN + ' or later' : !ctx.stateTab ? 'has no Planner State tab yet' : '';
    return { version: ctx.version, blocked: ctx.blocked };
  }
  // ---- views kept once drawn (see the top) ----
  const P_ = () => G.PropertiesService.getDocumentProperties();
  // what each view is drawn from besides the copy and the day: the lesson you're on (every view marks it), and its own
  // place (the day, the week, the month), as the planner reads it (an empty one is today's)
  const VIEW_KEYS = { Home: [], Day: ['DAY'], Week: ['WEEK_START', 'DAY'], Month: ['MONTH', 'DAY'], Semester: ['DAY'] };
  function place(k) {
    const v = P_().getProperty(k);
    if (v) return v;
    try { if (k === 'DAY') return G.defaultDay_(); if (k === 'WEEK_START') return G.weekStart_(new Date()); if (k === 'MONTH') return G.todayKey_().slice(0, 7); } catch (e) { /* the planner's own words for today aren't there */ }
    return '';
  }
  function viewKey(ctx, tab) { return [ctx.changes || 0, new Date().toDateString(), P_().getProperty('currentLesson') || ''].concat((VIEW_KEYS[tab] || []).map(place)).join('|'); }
  function remember(ctx, tab, pg) { if (VIEW_FN[tab] && pg && pg.tab === tab) (ctx.pages = ctx.pages || {})[tab] = { key: viewKey(ctx, tab), page: pg }; }
  /** The copy changed (a save, an undo, a read's changes made again): every kept view goes. */
  function changed(ctx) { ctx.changes = (ctx.changes || 0) + 1; ctx.pages = {}; }
  function kept(ctx, tab) { const hit = ctx.pages && ctx.pages[tab]; return hit && hit.key === viewKey(ctx, tab) && ctx.book.getSheetByName(tab) ? hit.page : null; }
  function screen() { const P = G.PropertiesService.getDocumentProperties(), out = {}; SCREEN.forEach(k => { const v = P.getProperty(k); if (v !== null && v !== undefined) out[k] = v; }); return out; }
  function setScreen(s) { const P = G.PropertiesService.getDocumentProperties(); Object.keys(s || {}).forEach(k => { if (SCREEN.indexOf(k) >= 0 && s[k] !== null && s[k] !== undefined) P.setProperty(k, String(s[k])); }); }
  function activeTab(ctx) { const a = ctx.book.getActiveSheet(); return a ? a.getName() : 'Home'; }

  /** A tab as the planner drew it: sizes, merges, each cell's words and look, its tick boxes and dropdowns, its buttons. */
  function page(ctx, tab) {
    const V = TK.views, X = V.parts, sh = ctx.book.getSheetByName(tab);
    if (!sh) throw new Error('Your Lesson Planner has no ' + tab + ' tab.');
    const t0 = Date.now();
    let nC = 1;
    for (const k in sh.colW) nC = Math.max(nC, +k);
    for (const k in sh.cells) { const c = +k.slice(k.indexOf(',') + 1); if (X.hasLook(sh.cells[k])) nC = Math.max(nC, c); }
    nC = Math.min(nC, 40);
    let nR = 1;
    for (const k in sh.cells) {
      const i = k.indexOf(','), r = +k.slice(0, i), c = +k.slice(i + 1);
      if (c > nC || r <= nR) continue;
      const x = sh.cells[k];
      if ((x.v !== '' && x.v !== null && x.v !== undefined) || x.fmt.bg || x.fmt.bt || x.fmt.bb || (x.fmt.dv && x.fmt.dv.type === 'checkbox')) nR = r;
    }
    sh.merges.forEach(m => { if (m[1] <= nC) nR = Math.max(nR, m[0] + m[2] - 1); });
    (sh.images || []).forEach(im => { if (im.row) nR = Math.max(nR, im.row + 1); });
    nR = Math.min(nR + 1, sh.maxR, 2500);
    const { colW, hiddenCols, rowH } = X.sizesOf(sh, nR, nC);
    const rules = X.rulesOf(sh, null, nR);
    const picks = X.sheetPickers(ctx, sh);
    const { fmts, cells } = X.cellsOf(ctx, sh, nR, nC, rowH, hiddenCols, rules, { picks });
    // the cells a click selects a lesson in (the view's own map of where each lesson is drawn); Home has none
    let clicks = false;
    if (VIEW_FN[tab] && tab !== 'Home') { try { clicks = Object.keys(JSON.parse(G.PropertiesService.getDocumentProperties().getProperty('map_' + tab) || '{}')); } catch (e) { clicks = []; } }
    else if (!VIEW_FN[tab] && tab !== 'Home') clicks = true;   // 1.2: a data tab: a click picks the cell (Records ▸ Mark the selected Lessons rows taught works on it)
    return { view: tab, title: tab, tab, tool: 'planner', nR, nC, colW, hiddenCols, rowH, frozenR: Math.min(sh.frozenR || 0, nR),
      merges: sh.merges.filter(m => m[1] <= nC && m[0] <= nR), fmts, cells,
      pickers: Object.values(picks).map(p => ({ id: p.id, a1: p.a1, r: p.r, c: p.c, kind: p.kind, options: p.options, value: p.value })),
      buttons: V.buttonsOf(sh), clicks, screen: screen(), version: ctx.version, blocked: ctx.blocked || '',
      formulas: { worked: 0, ms: 0, unknown: [], internal: [], missing: [] }, pageMs: Date.now() - t0, notes: [] };
  }

  /** One of the planner's tabs on screen: its own code draws it (it redraws only what's out of date), then the tab it made active. */
  function show(ctx, tab) {
    const fn = VIEW_FN[tab], again = fn ? kept(ctx, tab) : null;
    if (again) {   // drawn already, from the same things: as it is (the tab on screen, as the planner's own view would leave it)
      ctx.book.setActiveSheet(ctx.book.getSheetByName(tab));
      if (tab !== 'Home') P_().setProperty('lastView', tab);
      return { ok: true, patch: null, dialogs: [], alerts: [], toasts: [], page: again, kept: true };
    }
    let r = null;
    if (fn) r = TK.act.run(ctx, { fn });
    else { const sh = ctx.book.getSheetByName(tab); if (sh) ctx.book.setActiveSheet(sh); }
    const out = r && !r.ok ? r : { ok: true, patch: (r && r.patch) || null, dialogs: r ? r.dialogs : [], alerts: r ? r.alerts : [], toasts: r ? r.toasts : [] };
    if (out.patch) changed(ctx);
    out.page = page(ctx, ctx.book.getSheetByName(activeTab(ctx)) ? activeTab(ctx) : tab);
    if (out.ok) remember(ctx, out.page.tab, out.page);
    return out;
  }
  /** A view drawn ahead, while you're not clicking; what's on screen (the tab, the last view) stays as it was. */
  function warm(ctx, tab) {
    if (!VIEW_FN[tab] || kept(ctx, tab)) return { warmed: false };
    const on = activeTab(ctx), last = P_().getProperty('lastView');
    const r = show(ctx, tab);
    const sh = ctx.book.getSheetByName(on); if (sh) ctx.book.setActiveSheet(sh);
    if (last !== null && last !== undefined) P_().setProperty('lastView', last);
    return { warmed: true, patch: r.patch || null, error: r.error || r.refused || '' };
  }

  /** A click on a cell of one of its tabs: the planner's own onSelectionChange (a lesson becomes the one you're on). */
  function select(ctx, tab, a1) {
    const sh = ctx.book.getSheetByName(tab);
    if (!sh) throw new Error('Your Lesson Planner has no ' + tab + ' tab.');
    TK.act.fresh(ctx);
    const host = ctx.note.host = TK.services.newHost();
    const tx = TK.journal.begin(ctx.book);
    try {
      ctx.book.setActiveSheet(sh);
      try { ctx.book.selRange = sh.getRange(a1); } catch (e) { ctx.book.selRange = null; }   // 1.2: the cell picked, for what asks for the selection
      if (typeof G.onSelectionChange === 'function') G.onSelectionChange({ range: sh.getRange(a1), source: ctx.book, user: G.Session.getActiveUser(), authMode: 'LIMITED' });
    } catch (e) { /* a click the planner can't use: nothing happens, as in Sheets */ }
    const p = TK.journal.patch(tx, TK.act.policy(ctx));
    if (p.refused) { TK.journal.rollback(tx); return { refused: p.refused, page: page(ctx, tab) }; }
    TK.journal.end(tx);
    if (p.ops.length) changed(ctx);
    const pg = page(ctx, activeTab(ctx));
    remember(ctx, pg.tab, pg);
    return { page: pg, patch: TK.act.patchOf(ctx, p), toasts: host.toasts, alerts: host.alerts };
  }

  /** A dropdown or tick box the planner put on a tab: the value goes in, then its own onEdit runs, as in Sheets. */
  function pick(ctx, tab, a1, value, answers) {
    const sh = ctx.book.getSheetByName(tab);
    if (!sh) throw new Error('Your Lesson Planner has no ' + tab + ' tab.');
    TK.act.fresh(ctx);
    const host = ctx.note.host = TK.services.newHost();
    host.answers = (answers || []).slice();
    const tx = TK.journal.begin(ctx.book);
    let p;
    try {
      ctx.book.setActiveSheet(sh);
      const rg = sh.getRange(a1), old = rg.getValue();
      rg.setValue(value);
      // Sheets hands onEdit the value as text (a ticked box is "TRUE")
      const e = { range: rg, value: value === true ? 'TRUE' : value === false ? 'FALSE' : value, oldValue: old, source: ctx.book, user: G.Session.getActiveUser(), authMode: 'FULL', triggerUid: 'toolkit-app' };
      if (typeof G.onEdit === 'function') G.onEdit(e);
      p = host.asked ? null : TK.journal.patch(tx, TK.act.policy(ctx));
    } catch (err) {
      TK.journal.rollback(tx);
      return { error: String(err && err.message || err), page: page(ctx, tab) };
    }
    if (host.asked || p.refused) {
      TK.journal.rollback(tx);
      return host.asked ? { ask: host.asked } : { refused: p.refused, page: page(ctx, tab) };
    }
    TK.journal.end(tx);
    changed(ctx);   // (a pick can change what other views show: they're drawn again)
    const pg = page(ctx, activeTab(ctx));
    remember(ctx, pg.tab, pg);
    return { page: pg, patch: TK.act.patchOf(ctx, p), dialogs: host.dialogs, alerts: host.alerts, toasts: host.toasts };
  }

  TK.planner = { session, page, show, select, pick, warm, screen, setScreen, activeTab, changed, remember, VIEW_FN, SCREEN, MIN };
})(typeof self !== 'undefined' ? self : globalThis);
