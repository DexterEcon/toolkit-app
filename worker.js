// Toolkit App · worker.js
// Runs your Hub's own code on a copy of its tabs, away from the page (so the window never freezes). 0.4: one worker
// for the session: it holds the copy and the Hub's code until the app reads again, hides, or closes, and answers the
// views (Dashboard, Student Overview, MTSS Planning) and picks as you make them. Nothing it holds is kept anywhere.
// 0.5: it also runs your Hub's actions (its buttons, its menu, the saves in its windows) on the copy, at once, and
// hands the app each action's patch: what the Toolkit Helper then saves to your Hub, in the background.
// 0.6: a copy can also come from this Mac (vault.js): the tabs as last read, then the changes made since, made again
// here in order (the way the Toolkit Helper makes them in your Hub), before anything is worked out.
// 0.9: one worker per sheet: your Teacher Hub's, and your Lesson Planner's (engine/planner.js), each with its own copy and code.
importScripts('engine/sheets.js', 'engine/services.js', 'engine/grid.js', 'engine/run.js', 'engine/formula.js', 'engine/views.js', 'engine/journal.js', 'engine/act.js', 'engine/planner.js');

let ctx = null, watchTimer = null;
// Tests only: a fixed "now", so a run can be checked against a known answer (the app itself never sends one)
function fixClock(ms) {
  const Real = Date;
  self.Date = class extends Real { constructor(...a) { super(...(a.length ? a : [ms])); } static now() { return ms; } };
}
const now = () => performance.now();

function load(m) {
  const out = {};
  if (typeof m.now === 'number' && m.now > 0) fixClock(m.now);
  let t = now();
  ctx = TK.run.prepare(m.grid, { email: m.email || '', tool: m.tool || 'hub', others: m.others || [] });
  ctx.family = !!m.family;
  out.copyMs = now() - t; out.cells = ctx.cells; out.tabs = ctx.tabs; out.tz = ctx.tz;
  t = now();
  const url = URL.createObjectURL(new Blob([m.code], { type: 'text/javascript' }));
  try { importScripts(url); } finally { URL.revokeObjectURL(url); }
  out.loadMs = now() - t;
  if (ctx.tool === 'planner') return loadPlanner(m, out);
  if (m.photos) out.photos = putPhotos(m.photos);   // 1.0: your students' photos (kept on this Mac), before anything is worked out
  TK.views.session(ctx);
  out.namesAdded = TK.views.ensureNames(ctx);
  if (typeof m.now === 'number' && m.now > 0) { const tz = ctx.book.tz; ctx.now = TK.grid.dateToSerial(new Date(m.now), tz); }
  if (m.wording) TK.views.family(ctx, m.wording);   // 0.5: your Email Wording, with Family emails in the app on
  // 0.6: the changes made since this copy was read (a copy kept on this Mac), made again in order
  if (m.ops && m.ops.length) { t = now(); out.replayed = replay(m.ops); out.replayMs = now() - t; }
  // the check: the views' formulas worked out here, with your Hub's own picks, against what Google shows in your Hub
  // (0.6: not for a copy from this Mac: it was checked when it was read)
  t = now();
  out.check = m.quick ? [] : ['student', 'dashboard'].map(v => { try { return TK.views.check(ctx, v); } catch (e) { return { view: v, error: String(e && e.message || e) }; } }).filter(Boolean);
  out.checkMs = now() - t;
  // Students to Watch, as the Hub works it out (the views show this list from now on)
  t = now();
  out.watch = watch();
  out.watch.runMs = now() - t;
  out.views = {};
  Object.keys(TK.views.VIEWS).forEach(k => { const tab = TK.views.VIEWS[k].tab(), sh = ctx.book.sheets.find(s => s.name === tab); out.views[k] = { tab, gid: sh ? sh.sheetId : null, there: !!sh || !!ctx.stored[tab] || !!TK.views.VIEWS[k].custom }; });
  out.menu = (() => { try { return TK.act.menu(ctx); } catch (e) { return []; } })();   // 0.5: your Hub's menu, to run from the app
  out.macTz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return out;
}
/**
 * 1.0: your students' photos in the copy's Photos tab, the way your Hub keeps them (Student ID · Student Name · Photo, a
 * picture in the cell), so Student Overview and the Dashboard's windows show them as in Sheets. Never saved anywhere: the
 * tab isn't one the app saves to, and the pictures came from your Hub.
 */
function putPhotos(rows) {
  const ss = ctx.book, old = ss.sheets.find(x => x.name === 'Photos'), list = Array.isArray(rows) ? rows : [];
  if (old) ss.deleteSheet(old);
  const sh = ss.insertSheet('Photos'); sh.hidden = true; sh.maxR = Math.max(1000, list.length + 1);
  if (ctx.missingTabs) ctx.missingTabs.delete('Photos');   // (insertSheet looks for it first: it's here now)
  const txt = v => { const t = String(v == null ? '' : v); return /^[='+@-]/.test(t) ? "'" + t : t; };
  const img = (url, alt) => self.SpreadsheetApp.newCellImage().setSourceUrl(url).setAltTextTitle(alt).build();
  sh.getRange(1, 1, 1, 3).setValues([['Student ID', 'Student Name', 'Photo']]);
  if (list.length) sh.getRange(2, 1, list.length, 3).setValues(list.map(r => [txt(r[0]), txt(r[1]), img(String(r[2] || ''), String(r[1] || ''))]));
  return list.length;
}
/** 0.9: the Lesson Planner's session: set up as in Sheets, the changes made since made again, then the tab on screen. */
function loadPlanner(m, out) {
  let t = now();
  const s = TK.planner.session(ctx, { screen: m.screen || {} });
  out.version = s.version; out.blocked = s.blocked;
  if (m.ops && m.ops.length) { out.replayed = replay(m.ops); out.replayMs = now() - t; }
  out.menu = (() => { try { return TK.act.menu(ctx); } catch (e) { return []; } })();
  t = now();
  const first = TK.planner.show(ctx, m.view || 'Home');
  out.page = first.page; out.firstError = first.error || first.refused || ''; out.showMs = now() - t;
  out.patch = first.patch || null;   // (what its code saved the first time it drew the tab, as it would in Sheets: the app sends it)
  out.check = []; out.watch = { flagged: [], rows: [], missingTabs: Array.from(ctx.missingTabs) };
  out.macTz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return out;
}
/** Changes made again on the copy, batch by batch (each one save, as the helper made it): { applied, conflicts }. */
function replay(batches) {
  let applied = 0, conflicts = 0;
  (batches || []).forEach(ops => { const r = TK.journal.applyOps(ctx.book, ops || []); applied += r.applied; conflicts += r.conflicts.length; });
  return { applied, conflicts };
}
/**
 * 0.7: what this copy holds besides your Hub's data, carried to the new copy when a background read takes over: the
 * picks in the views (the student you're on), the tab the app keeps to itself that you may be working in (a family
 * email being drafted) and your Hub's document properties on this copy (that email's state).
 */
const carryTabs = () => [(typeof SH !== 'undefined' && SH && SH.PEMAIL) || 'Parent Email'];
function stateOut() {
  if (ctx.tool === 'planner') return { screen: TK.planner.screen() };   // 0.9
  const tabs = [];
  carryTabs().forEach(n => {
    const sh = ctx.book.getSheetByName(n); if (!sh) return;
    const x = TK.journal.snap(sh);
    x.images = [];
    try { x.cf = JSON.parse(JSON.stringify(x.cf)); } catch (e) { x.cf = []; }
    tabs.push(x);
  });
  let props = {}; try { props = self.PropertiesService.getDocumentProperties().getProperties(); } catch (e) { props = {}; }
  return { picks: ctx.picks || {}, tabs, props };
}
function stateIn(st) {
  if (!st) return 0;
  if (ctx.tool === 'planner') { TK.planner.setScreen(st.screen || {}); TK.planner.changed(ctx); return 0; }   // 0.9: what's on screen only
  try { if (st.props && Object.keys(st.props).length) self.PropertiesService.getDocumentProperties().setProperties(st.props); } catch (e) { /* none */ }
  if (st.picks) ctx.picks = st.picks;
  (st.tabs || []).forEach(x => {
    let sh = ctx.book.getSheetByName(x.name);
    if (!sh) { sh = new TK.sheets.Sheet(ctx.book, x.name); ctx.book.sheets.push(sh); }
    Object.assign(sh, { cells: x.cells, maxR: x.maxR, maxC: x.maxC, merges: x.merges, colW: x.colW, rowH: x.rowH, frozenR: x.frozenR, frozenC: x.frozenC,
      hidden: x.hidden, hiddenCols: x.hiddenCols, hiddenRows: x.hiddenRows, cf: x.cf || [], images: [] });
    sh._lr = sh._lc = null;
  });
  TK.views.changed(ctx, null);
  return (st.tabs || []).length;
}
function watch() {
  const w = (() => { try { return TK.views.watch(ctx); } catch (e) { return { error: String(e && e.message || e) }; } })();
  return Object.assign({}, w, { missingTabs: Array.from(ctx.missingTabs), outside: ctx.note.outside.slice(0, 20), alerts: ctx.note.alerts.slice(0, 10) });
}
/** After a save: Students to Watch worked out again a moment later (once, however many saves come in a row). */
function watchSoon() {
  clearTimeout(watchTimer);
  watchTimer = setTimeout(() => { if (!ctx) return; const t = now(); const w = watch(); w.runMs = now() - t; self.postMessage({ op: 'watch', watch: w }); }, 1500);
}
const viewOfTab = tab => Object.keys(TK.views.VIEWS).find(k => TK.views.VIEWS[k].tab() === tab) || '';

/** One of your Hub's actions (a button, a menu item, a call from one of its windows), on the copy. */
function act(m) {
  const r = TK.act.run(ctx, { fn: m.fn, args: m.args || [], answers: m.answers || [] });
  if (ctx.tool === 'planner') {   // 0.9: the tab the planner has on screen now, as it is now (only when something on it may have changed)
    if (r.ok && (r.patch || (r.local && r.local.length) || r.active)) {
      TK.planner.changed(ctx);   // (what the views are drawn from changed: each is drawn again when it's next shown)
      try { r.page = TK.planner.page(ctx, TK.planner.activeTab(ctx)); r.view = r.page.tab; TK.planner.remember(ctx, r.page.tab, r.page); } catch (e) { r.pageError = String(e && e.message || e); }
    }
    return r;
  }
  if (r.ok && (r.patch || (r.local && r.local.length))) { TK.views.changed(ctx, null); watchSoon(); }
  else if (!r.ok) TK.views.stale(ctx);
  if (r.ok && r.active) r.view = viewOfTab(r.active);
  // the view in hand, as it is now (so a button's result shows without another round)
  if (r.ok && m.view && (r.patch || (r.local && r.local.length) || r.view)) { try { r.page = TK.views.page(ctx, r.view || m.view); } catch (e) { r.pageError = String(e && e.message || e); } }
  return r;
}

self.onmessage = function (e) {
  const m = e.data || {}, reply = o => self.postMessage(Object.assign({ id: m.id }, o));
  try {
    if (m.op === 'load') return reply(Object.assign({ op: 'loaded' }, load(m)));
    if (!ctx) return reply({ op: 'error', error: 'Nothing has been read yet.' });
    const t = now();
    if (ctx.tool === 'planner') {   // 0.9: the Lesson Planner
      if (m.op === 'view') { const r = TK.planner.show(ctx, m.name); return reply(Object.assign({ op: 'page', ms: now() - t }, r)); }
      if (m.op === 'select') return reply(Object.assign({ op: 'selected', ms: now() - t }, TK.planner.select(ctx, m.name, m.a1)));
      if (m.op === 'pick') return reply(Object.assign({ op: 'picked', ms: now() - t }, TK.planner.pick(ctx, m.name, m.a1, m.value, m.answers)));
      if (m.op === 'warm') return reply(Object.assign({ op: 'warmed', ms: now() - t }, TK.planner.warm(ctx, m.name)));
      if (m.op === 'apply') {
        TK.planner.changed(ctx);
        const r = m.batches ? replay(m.batches) : TK.journal.applyOps(ctx.book, m.ops || []);
        let pg = null; if (!m.batches) { try { pg = TK.planner.show(ctx, TK.planner.activeTab(ctx)).page; } catch (e) { pg = null; } }
        return reply({ op: 'applied', applied: r.applied, conflicts: r.conflicts, page: pg });
      }
      if (m.op === 'gid') { const sh = ctx.book.sheets.find(x => String(x.sheetId) === String(m.gid)); return reply({ op: 'gid', tab: sh ? sh.name : '' }); }   // a link to one of its tabs
    }
    if (m.op === 'view') return reply({ op: 'page', page: TK.views.page(ctx, m.name), ms: now() - t });
    if (m.op === 'pick') {
      const r = TK.views.pick(ctx, m.name, m.a1, m.value, m.answers);
      if (r.patch) watchSoon();
      return reply(Object.assign({ op: 'picked', ms: now() - t }, r));
    }
    if (m.op === 'act') return reply(Object.assign({ op: 'acted', ms: now() - t }, act(m)));
    if (m.op === 'family') { const added = TK.views.family(ctx, m.data); return reply({ op: 'family', added, page: m.view ? TK.views.page(ctx, m.view) : null }); }
    if (m.op === 'apply') {   // an undo your Hub has taken, made on the copy too (0.6: or saves made during a read, batch by batch)
      const r = m.batches ? replay(m.batches) : TK.journal.applyOps(ctx.book, m.ops || []);
      if (r.applied) { TK.views.changed(ctx, null); watchSoon(); }
      return reply({ op: 'applied', applied: r.applied, conflicts: r.conflicts, page: m.view ? TK.views.page(ctx, m.view) : null });
    }
    if (m.op === 'state') return reply(m.state ? { op: 'state', carried: stateIn(m.state) } : { op: 'state', state: stateOut() });   // 0.7
    if (m.op === 'photos') {   // 1.0: new photos from your Hub, into this copy (the view in hand drawn again)
      const n = putPhotos(m.rows); TK.views.changed(ctx, null);
      return reply({ op: 'photos', n, page: m.view ? TK.views.page(ctx, m.view) : null });
    }
    if (m.op === 'feed') {   // 1.0: every sheet your Teacher Toolkit knows (the Hub's Toolkit Feed tab), for the ⋮⋮⋮ waffle
      const sh = ctx.book.sheets.find(x => x.name === 'Toolkit Feed');
      if (!sh || sh.getLastRow() < 2) return reply({ op: 'feed', rows: [] });
      const v = sh.getRange(2, 1, sh.getLastRow() - 1, Math.min(7, Math.max(1, sh.getLastColumn()))).getDisplayValues();
      return reply({ op: 'feed', rows: v.filter(r => String(r[0] || '').trim()).map(r => r.slice(0, 7)) });
    }
    if (m.op === 'people') {   // who gets a copy of a student's family email (names only: their emails come with the family rows)
      let p = {}; try { p = self.interventionPeople_(ctx.book, m.student) || {}; } catch (err) { p = {}; }
      return reply({ op: 'people', staff: [p.counselor, p.admin].filter(Boolean) });
    }
    reply({ op: 'error', error: 'Unknown request: ' + m.op });
  } catch (err) {
    reply({ op: 'error', error: String(err && err.message || err), where: String(err && err.stack || '').split('\n').slice(0, 3).join(' < ') });
  }
};
