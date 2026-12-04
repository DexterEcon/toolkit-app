// Toolkit App · worker.js
// Runs your Hub's own code on a copy of its tabs, away from the page (so the window never freezes). 0.4: one worker
// for the session: it holds the copy and the Hub's code until the app reads again, hides, or closes, and answers the
// views (Dashboard, Student Overview, MTSS Planning) and picks as you make them. Nothing it holds is kept anywhere.
importScripts('engine/sheets.js', 'engine/services.js', 'engine/grid.js', 'engine/run.js', 'engine/formula.js', 'engine/views.js');

let ctx = null;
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
  out.copyMs = now() - t; out.cells = ctx.cells; out.tabs = ctx.tabs; out.tz = ctx.tz;
  t = now();
  const url = URL.createObjectURL(new Blob([m.code], { type: 'text/javascript' }));
  try { importScripts(url); } finally { URL.revokeObjectURL(url); }
  out.loadMs = now() - t;
  TK.views.session(ctx);
  out.namesAdded = TK.views.ensureNames(ctx);
  if (typeof m.now === 'number' && m.now > 0) { const tz = ctx.book.tz; ctx.now = TK.grid.dateToSerial(new Date(m.now), tz); }
  // the check: the views' formulas worked out here, with your Hub's own picks, against what Google shows in your Hub
  t = now();
  out.check = ['student', 'dashboard'].map(v => { try { return TK.views.check(ctx, v); } catch (e) { return { view: v, error: String(e && e.message || e) }; } }).filter(Boolean);
  out.checkMs = now() - t;
  // Students to Watch, as the Hub works it out (the views show this list from now on)
  t = now();
  const w = (() => { try { return TK.views.watch(ctx); } catch (e) { return { error: String(e && e.message || e) }; } })();
  out.watch = Object.assign({}, w, { runMs: now() - t, missingTabs: Array.from(ctx.missingTabs), outside: ctx.note.outside.slice(0, 20), alerts: ctx.note.alerts.slice(0, 10) });
  out.views = {};
  Object.keys(TK.views.VIEWS).forEach(k => { const tab = TK.views.VIEWS[k].tab(), sh = ctx.book.sheets.find(s => s.name === tab); out.views[k] = { tab, gid: sh ? sh.sheetId : null, there: !!sh || !!ctx.stored[tab] }; });
  out.macTz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return out;
}

self.onmessage = function (e) {
  const m = e.data || {}, reply = o => self.postMessage(Object.assign({ id: m.id }, o));
  try {
    if (m.op === 'load') return reply(Object.assign({ op: 'loaded' }, load(m)));
    if (!ctx) return reply({ op: 'error', error: 'Nothing has been read yet.' });
    const t = now();
    if (m.op === 'view') return reply({ op: 'page', page: TK.views.page(ctx, m.name), ms: now() - t });
    if (m.op === 'pick') return reply({ op: 'page', page: TK.views.pick(ctx, m.name, m.a1, m.value), ms: now() - t });
    reply({ op: 'error', error: 'Unknown request: ' + m.op });
  } catch (err) {
    reply({ op: 'error', error: String(err && err.message || err), where: String(err && err.stack || '').split('\n').slice(0, 3).join(' < ') });
  }
};
