// Toolkit App · engine/act.js
// 0.5: runs one of your Hub's own actions on the copy, the way Sheets would run it: a button or menu item (a function
// with no arguments), or a call from one of its windows (google.script.run). The action runs as one change
// (engine/journal.js): if it finishes, its patch is what the Toolkit Helper may save to your Hub; if it asks a
// question, stops, or changes a tab the app doesn't save, it's undone on the copy and nothing is sent.
// 0.6: a PDF your Hub would make in your Drive (a grade intervention's agreement, the PDFs for a meeting) opens on this
// Mac instead, to print or save as a PDF: the page your Hub laid out is drawn here (TK.views.printPage). Nothing goes
// to Drive. Your Intervention Wording is saved to your Hub like the other tabs.
(function (G) {
  'use strict';
  const TK = G.TK = G.TK || {};

  // The tabs the app may save to (the Toolkit Helper keeps its own copy of this list and checks every save against it).
  //   key: the column whose last filled row is the tab's last row (as your Hub finds it); max: the last column written;
  //   local: columns your Hub works out by itself (kept on this Mac only: your Hub works them out again within 2 hours)
  const WRITE = {
    'Notes': { key: 1, max: 16 },
    'To-Do': { key: 3, max: 9 },
    'Supports': { key: 1, max: 14 },
    'Flag Changes': { key: 1, max: 8 },
    'Interventions': { key: 1, max: 22 },
    'MTSS Log': { key: 2, max: 9 },
    'MTSS Added': { key: 1, max: 7 },
    'MTSS Notes': { key: 1, max: 5 },
    'Intervention Wording': { key: 1, max: 7 },   // 0.6: the words of each kind of grade intervention
    'Accommodations': { key: 1, localOnly: true, local: [12, 13, 14, 15, 16, 17] },
    // 1.2: what your Hub works out on Grades when Students to Watch changes (not flagged by your choice, the 2-week
    // change, the summary line): kept on this Mac (your Hub works them out again itself); nothing else of Grades changes
    'Grades': { key: 1, localOnly: true, local: [11, 12, 13] }
  };
  // 1.2: on the copy, a Hub action never brings in hall pass or departure notes, or writes what your Hub keeps for the
  // hall pass and the grade chart: those depend on what your Hub remembers (which notes it brought in already), so on
  // the copy they'd add notes twice. Your Hub does them itself, in Sheets or in a run done in the sheet (below).
  const HUB_QUIET = ['importNoPassNotes_', 'importTeacherPassNotes_', 'importDepartureNotes_', 'updateHallShift_', 'writeHallRoster_',
    'writeGradeChartData_', 'reportToolkitFeed_'];
  // only when "Family emails in the app" is on in your Toolkit Helper
  const FAMILY_WRITE = { 'Parent Email Log': { key: 1, max: 16 },
    'Email Wording': { key: 1, max: 4 } };   // 1.2: saved too (Keep this email's class-supports words), with the words your Hub adds itself, as in Sheets
  // tabs the app keeps to itself: its views, the email being drafted, and what your Hub works out on its own (Email
  // Wording: the default words your Hub adds for a kind or class it hasn't seen, as it does itself in Sheets)
  // (0.6: Intervention Contract, the page an agreement is laid out on before it's printed)
  const LOCAL = ['Dashboard', 'Student Overview', 'MTSS Planning', 'Students to Watch', 'Parent Email', 'Accommodation Use', 'Seat Lists', 'Seating Chart', 'Email Wording', 'Intervention Contract',
    'Toolkit State',   // 1.2: what Hub 74 remembers (its tkProps_): on the copy, this session's only, as document properties were
    'MTSS Suggestions'];   // 1.5: Hub 75 works out its MTSS suggestions itself (from the numbers), as it does Students to Watch
  // 0.6: tabs saved to your Hub when it has them; if it doesn't yet, your Hub's starting words stay on this Mac (your
  // Hub adds the tab with the same words the first time it opens in Sheets)
  const LOCAL_IF_NEW = ['Intervention Wording'];
  // actions that change something the app keeps to itself, so they'd look saved and not be: use them in Sheets
  const IN_SHEETS = {};   // (1.2: none left: Keep this email's class-supports words saves to Email Wording)
  // 1.2: the app's own views and the email it drafts: what the app has is what counts here, so an action that stops
  // for want of one of them stops here (it isn't sent to the sheet, whose views show what was last done in Sheets)
  const APP_VIEWS = ['Dashboard', 'Student Overview', 'MTSS Planning', 'Students to Watch', 'Parent Email'];
  const FAMILY_ONLY = ['Family Contacts', 'Parent Email Log', 'Email Wording', 'Staff'], PHOTO_TABS = ['Photos', 'Hall Pass Photos'];
  /** 1.2: may this be done in the sheet itself? '' yes; else why not (a tab that only comes with a setting that's off). */
  function sheetBlock(ctx, tab) {
    if (!tab) return '';
    if (ctx.tool === 'planner') return '';
    if (APP_VIEWS.indexOf(tab) >= 0 || tab === 'Toolkit State') return 'view';
    if (FAMILY_ONLY.indexOf(tab) >= 0 && !ctx.family) return 'That uses your family contacts, which come to the app only with Family emails in the app on (your Toolkit Helper\'s Settings).';
    if (PHOTO_TABS.indexOf(tab) >= 0 && !ctx.book.sheets.some(x => x.name === 'Photos')) return 'That uses your students\' photos, which come to the app only with Photos in the app on (your Toolkit Helper\'s Settings).';
    return '';
  }
  const tabIn = words => { const m = /\(([^)]+)\)$/.exec(words || '') || /your (.+?) tab$/.exec(words || '') || /from (.+)$/.exec(words || '') || /into (.+)$/.exec(words || ''); return m ? m[1] : ''; };

  // ------------------------------------------------------------------------------------------ 0.9 · the Lesson Planner
  // The Lesson Planner's tabs the app may save to (the Toolkit Helper keeps its own copy of this list). Besides key and
  // max (as above): id, the columns that tell one row from another (a save sends them and the cells that change, not
  // the whole row), and uniq, the one column that holds a different ID on every row (Lessons: the planner sorts that tab,
  // and its rows are matched by ID; journal.js keyedOps).
  const PLANNER_WRITE = {
    'Lessons': { key: 1, max: 13, id: [1], uniq: 1 },
    'Files': { key: 1, max: 7, id: [1, 5, 6], keyed: [1, 5, 6] },   // (a lesson's files are written back at the end of the tab)
    'Units': { key: 1, max: 7, id: [1, 3] },
    'Standards': { key: 1, max: 3, id: [1, 2] },
    'Calendar': { key: 1, max: 6, id: [1] },
    'Settings': { key: 1, max: 2, id: [1] },
    'Sections': { key: 1, max: 6, id: [1, 2] },
    'Section Notes': { key: 1, max: 5, id: [1, 4] },
    'Bell Schedules': { key: 1, max: 7, id: [1, 2, 3] },
    'Reflections': { key: 1, max: 5, id: [1, 2] },
    'History': { key: 1, max: 8 },
    'Workflow Note': { key: 1, max: 3, id: [1, 2] },
    'Planner State': { key: 1, max: 3, id: [1] }   // Lesson Planner 2.35: what it keeps about lessons and links
  };
  // what the planner draws (its Home and views) and works out by itself, and its backups: kept on this Mac only. A backup
  // of Lessons made here is made again in your planner by the Toolkit Helper before it saves (patch.backup).
  const PLANNER_LOCAL = ['Home', 'Day', 'Week', 'Month', 'Semester', 'Standards Tracker', 'Unit Timeline', 'Student Page', 'Calendar Sync', 'Next Term Setup'];
  const PLANNER_LOCAL_RX = [/^Lessons Backup /, /^Archive · /];
  // what reaches past the planner (the Lesson Plans calendar, the Teacher Hub's lesson card, the Teacher Toolkit's names):
  // done in Google by your planner itself (2.35 checks every 15 minutes for changes made here)
  const PLANNER_QUIET = ['calSync_', 'hubSync_', 'hubAfterChange_', 'appSyncTrigger_', 'writeToolkitNames_'];
  // each action starts the way a click starts in Sheets: nothing kept from the one before
  const PLANNER_FRESH = () => ({ PROPS_: null, STATE_: null, CACHE_: null, SETTINGS_: null, BACKED_UP_: false, HIST_: null, HIST_N_: 0, BTN_Q_: {}, BUTTON_MISSES_: [] });

  function policy(ctx) {
    if (ctx.tool === 'planner') return { write: PLANNER_WRITE, isLocal: t => PLANNER_LOCAL.indexOf(t) >= 0 || PLANNER_LOCAL_RX.some(rx => rx.test(t)) };
    const write = Object.assign({}, WRITE, ctx.family ? FAMILY_WRITE : {});
    return { write, isLocal: t => (LOCAL.indexOf(t) >= 0 && !write[t]) || (LOCAL_IF_NEW.indexOf(t) >= 0 && !(ctx.hubTabs && ctx.hubTabs.has(t))) };
  }
  /** 0.9: before each of the planner's actions (and picks, clicks and views): fresh globals, and its outside steps quiet. */
  function fresh(ctx) {
    if (ctx.tool !== 'planner') return;
    const f = PLANNER_FRESH(); for (const k in f) { if (k in G) G[k] = f[k]; }
    if (!ctx.quieted) { PLANNER_QUIET.forEach(n => { if (typeof G[n] === 'function') G[n] = function () { return ''; }; }); ctx.quieted = true; }
  }

  // ------------------------------------------------------------------------------------------ PDFs open on this Mac
  // Your Hub makes a PDF in three steps: the folder in your Drive (pdfFolder_), the page as a PDF (exportPagePdf_),
  // then the file (savePdf_). Here: the page is drawn as your Hub laid it out and kept with the action's answer, and
  // the file step says why there's no file. Your Hub's own code handles that as it handles any PDF that wasn't made
  // (a plan is still saved; its window says the PDF wasn't made and why).
  const ON_MAC = 'The app can\'t reach your Google Drive, so the page opened on this Mac for you to print or save as a PDF. ' +
    'For a copy in your Drive, do this in your Hub in Sheets.';
  let cur = null;   // the copy the action in hand runs on
  // functions that make several PDFs at once: each page is drawn, then the action stops (nothing saved, nothing in Drive)
  const MANY = ['makeStudentPdfs'];
  function installPdf() {
    if (typeof G.exportPagePdf_ !== 'function' || G.exportPagePdf_.tkMac) return;
    let many = 0;
    const host = () => (cur && cur.note && cur.note.host) || null;
    G.pdfFolder_ = function () { return 'on-this-mac'; };
    G.exportPagePdf_ = function (ss, sh, lastCol, landscape) {
      const h = host(), entry = { name: sh.getName() + '.pdf', title: sh.getName(), landscape: !!landscape, page: null, error: '' };
      try { entry.page = TK.views.printPage(cur, sh, lastCol, landscape); } catch (e) { entry.error = words(e); }
      const i = h ? h.prints.push(entry) - 1 : -1;
      const blob = { tkPrint: i, setName() { return blob; }, setContentType() { return blob; }, getBytes() { return []; }, getName() { return entry.name; } };
      return blob;
    };
    G.savePdf_ = function (blob, name) {
      const h = host();
      if (h && blob && h.prints[blob.tkPrint]) h.prints[blob.tkPrint].name = String(name || h.prints[blob.tkPrint].name);
      if (many) return { name: String(name || ''), url: '' };   // the next page too; the action stops at the end
      throw new Error(ON_MAC);
    };
    G.exportPagePdf_.tkMac = true;
    MANY.forEach(n => {
      const f = G[n];
      if (typeof f !== 'function') return;
      G[n] = function () { many++; try { f.apply(this, arguments); } finally { many--; } throw new Error(ON_MAC); };
    });
  }

  // what a window's call may send back: plain data, as google.script.run carries it (dates as their text)
  function plain(v, depth) {
    if (v === undefined || v === null) return null;
    if (Object.prototype.toString.call(v) === '[object Date]') return isNaN(v.getTime()) ? null : v.toISOString();
    if (typeof v === 'function') return null;
    if (typeof v !== 'object') return typeof v === 'number' && !isFinite(v) ? null : v;
    if ((depth || 0) > 40) return null;
    if (Array.isArray(v)) return v.map(x => plain(x, (depth || 0) + 1));
    const o = {}; for (const k in v) { if (Object.prototype.hasOwnProperty.call(v, k)) o[k] = plain(v[k], (depth || 0) + 1); }
    return o;
  }
  const words = e => String(e && e.message || e).replace(/^(Exception|Error):\s*/, '').slice(0, 600);

  /**
   * Runs one action. req: { fn, args, answers }  (answers: the app's answers to the Hub's questions, in order)
   * Returns { ok, value, dialogs, alerts, toasts, active, patch, local } — or { ask } (the Hub asked something:
   * nothing kept), { refused } (it changes a tab the app doesn't save: nothing kept), { error } (it stopped: nothing kept).
   */
  function run(ctx, req) {
    const fname = String(req.fn || ''), whose = ctx.tool === 'planner' ? 'your Lesson Planner\'s' : 'your Hub\'s';
    if (!/^[A-Za-z_$][\w$]*$/.test(fname)) return { error: 'That isn\'t one of ' + whose + ' actions.' };
    const f = G[fname];
    if (typeof f !== 'function') return { error: whose.charAt(0).toUpperCase() + whose.slice(1) + ' code has no ' + fname + '.' };
    if (ctx.tool !== 'planner' && IN_SHEETS[fname]) return { refused: IN_SHEETS[fname] + ' is saved in your Hub itself' };
    if (ctx.tool !== 'planner') installPdf();
    fresh(ctx);
    cur = ctx;
    const host = ctx.note.host = TK.services.newHost();
    host.answers = (req.answers || []).slice();
    const book = ctx.book, wasActive = book.getActiveSheet() ? book.getActiveSheet().name : '';
    const t0 = Date.now();
    const tx = TK.journal.begin(book);
    const quiet = {};
    if (ctx.tool !== 'planner') HUB_QUIET.forEach(n => { if (typeof G[n] === 'function') { quiet[n] = G[n]; G[n] = function () { return 0; }; } });
    const reached = ctx.note.outside.length;
    ctx.runMissing = [];
    let value, err = null;
    try { value = f.apply(G, Array.isArray(req.args) ? req.args : []); }
    catch (e) { err = e; }
    finally { Object.keys(quiet).forEach(n => { G[n] = quiet[n]; }); }
    const ms = Date.now() - t0;
    const prints = host.prints.filter(x => x.page);   // 0.6: pages to print on this Mac (kept even when the action stops)
    // 1.2: what the copy can't do is done in the sheet itself (your helper runs the same function there): it reached
    // Google (Drive, Canvas, another sheet…), or stopped because the copy hasn't a tab your sheet has, or changes a tab
    // the app doesn't save. Nothing of it is kept here; the app sends it to your helper with the same answers.
    const far = ctx.note.outside.slice(reached), missing = ctx.runMissing.slice(); ctx.runMissing = null;
    if (host.asked) { TK.journal.rollback(tx); return { ask: host.asked, ms }; }
    if (far.length) { TK.journal.rollback(tx); return { error: words(err || new Error(far[0] + ' needs Google')), sheet: far[0], ms, prints }; }
    if (err) {
      TK.journal.rollback(tx);
      // (only when the code itself stopped for want of the tab, not when it said what's missing in your words)
      const broke = err && (err.name === 'TypeError' || /Cannot read propert|is not a function|of null|of undefined/.test(String(err.message)));
      const miss = broke ? missing.find(t => sheetBlock(ctx, t) !== 'view') : '', why = miss ? sheetBlock(ctx, miss) : '';
      if (why) return { error: why, ms, alerts: host.alerts, prints };
      return Object.assign({ error: words(err), ms, alerts: host.alerts, prints }, miss ? { sheet: 'the ' + miss + ' tab' } : {});
    }
    const p = TK.journal.patch(tx, policy(ctx));
    if (p.refused) {
      TK.journal.rollback(tx);
      const why = sheetBlock(ctx, tabIn(p.refused));
      return why && why !== 'view' ? { refused: p.refused, error: why, ms } : { refused: p.refused, sheet: p.refused, ms };
    }
    TK.journal.end(tx);
    const active = book.getActiveSheet() ? book.getActiveSheet().name : '';
    return { ok: true, value: plain(value), dialogs: host.dialogs, alerts: host.alerts, toasts: host.toasts, active: active !== wasActive ? active : '', ms,
      patch: patchOf(ctx, p), local: p.local, prints };
  }

  /** What an action sends to the Toolkit Helper (null: nothing). 0.9: which sheet, and a backup of Lessons first if the planner made one. */
  function patchOf(ctx, p) {
    if (!p.ops.length) return null;
    const out = { ops: p.ops, tabs: p.tabs, cells: p.cells, what: TK.journal.summary(p.ops) };
    if (ctx.tool === 'planner') { out.sheet = 'planner'; if ((p.local || []).some(n => /^Lessons Backup /.test(n))) out.backup = 'Lessons'; }
    return out;
  }

  /** Your Hub's menu (its onOpen, run on the copy and undone): [{ name, items: [{ label, fn } | { sep } | { sub }] }]. */
  function menu(ctx) {
    if (typeof G.onOpen !== 'function') return [];
    fresh(ctx);
    const host = ctx.note.host = TK.services.newHost();
    const tx = TK.journal.begin(ctx.book);
    try { G.onOpen({ source: ctx.book, authMode: 'FULL' }); } catch (e) { /* the menu is made first; anything after it doesn't matter here */ }
    finally { TK.journal.rollback(tx); }
    return host.menus;
  }

  TK.act = { run, menu, policy, fresh, patchOf, WRITE, FAMILY_WRITE, LOCAL, LOCAL_IF_NEW, IN_SHEETS, PLANNER_WRITE, PLANNER_LOCAL, PLANNER_QUIET, HUB_QUIET, plain, ON_MAC };
})(typeof self !== 'undefined' ? self : globalThis);
