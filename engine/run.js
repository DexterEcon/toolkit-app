// Toolkit App · engine/run.js
// Runs one job of a tool's own code on the in-memory copy, and hands back what it worked out.
// Order of a run (worker.js, or the tests in Node):  prepare(grid) → load the tool's code → task(name)
(function (G) {
  'use strict';
  const TK = G.TK = G.TK || {};

  // What a read-only run must never do: reach other files, schedule timers, or rebuild tabs it doesn't need.
  // (A job here only works something out; nothing is written back to Google.)
  const QUIET = {
    watch: ['importNoPassNotes_', 'importTeacherPassNotes_', 'importDepartureNotes_', 'updateHallShift_', 'writeHallRoster_',
      'writeGradeChartData_', 'writePickerList_', 'fillCounselorsByLastName_', 'buildMtssPlanning_', 'watchSoon_', 'reportToolkitFeed_']
  };

  /** Builds the copy from Google's grid data and puts the Apps Script services in place. */
  function prepare(grid, o) {
    o = o || {};
    const made = TK.grid.toBook(grid);
    const ctx = { book: made.book, tabs: made.tabs, cells: made.cells, missingTabs: new Set(), tz: made.book.tz, tool: o.tool || 'hub' };
    ctx.hubTabs = new Set(made.book.sheets.map(s => s.name));   // 0.6: the tabs your Hub has (as read), before its code adds any here
    made.book.onMissingTab = n => { ctx.missingTabs.add(n); if (ctx.runMissing) ctx.runMissing.push(n); };   // 1.2: and during one action (act.js)
    made.book.onNewTab = n => { ctx.missingTabs.delete(n); };   // 1.5
    // 0.9: the Lesson Planner's session: what it opens of your other sheets (the Hub's School Calendar), copies too
    const others = {};
    (o.others || []).forEach(x => { try { const b = TK.grid.toBook(x.grid).book; b.id = x.id; others[x.id] = b; } catch (e) { /* not there: the planner says it couldn't open it */ } });
    ctx.note = TK.services.install(made.book, { tz: made.book.tz, email: o.email, docProps: o.docProps, others, where: ctx.tool === 'planner' ? 'your Lesson Planner' : 'your Hub' });
    TK.sheets.missing.clear();
    return ctx;
  }

  const has = n => typeof G[n] === 'function';
  /** Replaces the tool's functions named in `names` with ones that do nothing (only those the code has). */
  function quiet(names) { names.forEach(n => { if (has(n)) G[n] = function () { return 0; }; }); }

  function tabRows(book, name, width) {
    const sh = book.sheets.find(s => s.name === name);
    if (!sh || sh.getLastRow() < 2) return [];
    return sh.getRange(2, 1, sh.getLastRow() - 1, width || sh.getLastColumn()).getValues();
  }

  const TASKS = {
    /** Students to Watch, as the Teacher Hub works it out (computeWatch_), without the imports and other tabs. */
    watch(ctx) {
      quiet(QUIET.watch);
      if (!has('computeWatch_')) throw new Error('This code has no Students to Watch (computeWatch_): is it the Teacher Hub\'s code?');
      /* global SH, HEADERS, WATCH_HOLD_ */
      const tab = (typeof SH !== 'undefined' && SH && SH.WATCH) || 'Students to Watch';
      const headers = (typeof HEADERS !== 'undefined' && HEADERS && HEADERS.Watch) || null;
      try { if (typeof WATCH_HOLD_ !== 'undefined') WATCH_HOLD_ = false; } catch (e) { /* a const in some versions */ }
      const ss = G.SpreadsheetApp.getActive();
      const flagged = G.computeWatch_(ss);
      const sh = ctx.book.sheets.find(s => s.name === tab);
      const width = headers ? headers.length : (sh ? sh.getLastColumn() : 0);
      const hdr = headers || (sh && sh.getLastColumn() ? sh.getRange(1, 1, 1, width).getValues()[0] : []);
      return { flagged, headers: hdr.map(String), rows: tabRows(ctx.book, tab, width) };
    }
  };

  /** Runs a job; never throws (a problem comes back as { error }). */
  function task(name, ctx) {
    const t0 = Date.now();
    let out;
    try {
      if (!TASKS[name]) throw new Error('No job called ' + name);
      out = TASKS[name](ctx);
    } catch (e) {
      out = { error: String(e && e.message || e), where: String(e && e.stack || '').split('\n').slice(0, 4).join(' < ') };
    }
    out.runMs = Date.now() - t0;
    out.missingTabs = Array.from(ctx.missingTabs);
    out.missingMethods = Array.from(TK.sheets.missing);
    out.outside = ctx.note.outside.slice(0, 20);
    out.logs = ctx.note.logs.slice(0, 50);
    out.alerts = ctx.note.alerts.slice(0, 10);
    out.tz = ctx.tz;
    return out;
  }

  TK.run = { prepare, task, quiet, TASKS, QUIET };
})(typeof self !== 'undefined' ? self : globalThis);
