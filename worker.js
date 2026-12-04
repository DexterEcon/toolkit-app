// Toolkit App · worker.js
// Runs your Hub's own code on a copy of its tabs, away from the page (so the window never freezes). 0.4: one worker
// for the session: it holds the copy and the Hub's code until the app reads again, hides, or closes, and answers the
// views (Dashboard, Student Overview, MTSS Planning) and picks as you make them. Nothing it holds is kept anywhere.
// 0.5: it also runs your Hub's actions (its buttons, its menu, the saves in its windows) on the copy, at once, and
// hands the app each action's patch: what the Toolkit Helper then saves to your Hub, in the background.
// 0.6: a copy can also come from this Mac (vault.js): the tabs as last read, then the changes made since, made again
// here in order (the way the Toolkit Helper makes them in your Hub), before anything is worked out.
importScripts('engine/sheets.js', 'engine/services.js', 'engine/grid.js', 'engine/run.js', 'engine/formula.js', 'engine/views.js', 'engine/journal.js', 'engine/act.js');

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
  ctx = TK.run.prepare(m.grid, { email: m.email || '' });
  ctx.family = !!m.family;
  out.copyMs = now() - t; out.cells = ctx.cells; out.tabs = ctx.tabs; out.tz = ctx.tz;
  t = now();
  const url = URL.createObjectURL(new Blob([m.code], { type: 'text/javascript' }));
  try { importScripts(url); } finally { URL.revokeObjectURL(url); }
  out.loadMs = now() - t;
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
    if (m.op === 'people') {   // who gets a copy of a student's family email (names only: their emails come with the family rows)
      let p = {}; try { p = self.interventionPeople_(ctx.book, m.student) || {}; } catch (err) { p = {}; }
      return reply({ op: 'people', staff: [p.counselor, p.admin].filter(Boolean) });
    }
    reply({ op: 'error', error: 'Unknown request: ' + m.op });
  } catch (err) {
    reply({ op: 'error', error: String(err && err.message || err), where: String(err && err.stack || '').split('\n').slice(0, 3).join(' < ') });
  }
};
