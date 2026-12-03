// Toolkit App · worker.js
// Runs a tool's own code on a copy of its tabs, away from the page (so the window never freezes).
// One worker per run: the tool's code is loaded fresh each time, then the worker is closed.
importScripts('engine/sheets.js', 'engine/services.js', 'engine/grid.js', 'engine/run.js');

// Tests only: a fixed "now", so a run can be checked against a known answer (the app itself never sends one)
function fixClock(ms) {
  const Real = Date;
  self.Date = class extends Real { constructor(...a) { super(...(a.length ? a : [ms])); } static now() { return ms; } };
}

self.onmessage = function (e) {
  const job = e.data || {};
  const out = {};
  if (typeof job.now === 'number' && job.now > 0) fixClock(job.now);
  const now = () => performance.now();
  try {
    let t = now();
    const ctx = TK.run.prepare(job.grid, { email: job.email || '' });
    out.copyMs = now() - t; out.cells = ctx.cells; out.tabs = ctx.tabs;
    t = now();
    const url = URL.createObjectURL(new Blob([job.code], { type: 'text/javascript' }));
    try { importScripts(url); } finally { URL.revokeObjectURL(url); }
    out.loadMs = now() - t;
    t = now();
    Object.assign(out, TK.run.task(job.task, ctx));
    out.workMs = now() - t;
    out.macTz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch (err) {
    out.error = String(err && err.message || err);
  }
  self.postMessage(out);
};
