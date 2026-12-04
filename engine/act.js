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
    'Accommodations': { key: 1, localOnly: true, local: [12, 13, 14, 15, 16, 17] }
  };
  // only when "Family emails in the app" is on in your Toolkit Helper
  const FAMILY_WRITE = { 'Parent Email Log': { key: 1, max: 16 } };
  // tabs the app keeps to itself: its views, the email being drafted, and what your Hub works out on its own (Email
  // Wording: the default words your Hub adds for a kind or class it hasn't seen, as it does itself in Sheets)
  // (0.6: Intervention Contract, the page an agreement is laid out on before it's printed)
  const LOCAL = ['Dashboard', 'Student Overview', 'MTSS Planning', 'Students to Watch', 'Parent Email', 'Accommodation Use', 'Seat Lists', 'Seating Chart', 'Email Wording', 'Intervention Contract'];
  // 0.6: tabs saved to your Hub when it has them; if it doesn't yet, your Hub's starting words stay on this Mac (your
  // Hub adds the tab with the same words the first time it opens in Sheets)
  const LOCAL_IF_NEW = ['Intervention Wording'];
  // actions that change something the app keeps to itself, so they'd look saved and not be: use them in Sheets
  const IN_SHEETS = { peKeepSupports: 'Keeping a class\'s supports wording' };

  function policy(ctx) {
    const write = Object.assign({}, WRITE, ctx.family ? FAMILY_WRITE : {});
    return { write, isLocal: t => LOCAL.indexOf(t) >= 0 || (LOCAL_IF_NEW.indexOf(t) >= 0 && !(ctx.hubTabs && ctx.hubTabs.has(t))) };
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
    const fname = String(req.fn || '');
    if (!/^[A-Za-z_$][\w$]*$/.test(fname)) return { error: 'That isn\'t one of your Hub\'s actions.' };
    const f = G[fname];
    if (typeof f !== 'function') return { error: 'Your Hub\'s code has no ' + fname + '.' };
    if (IN_SHEETS[fname]) return { refused: IN_SHEETS[fname] + ' is saved in your Hub itself' };
    installPdf();
    cur = ctx;
    const host = ctx.note.host = TK.services.newHost();
    host.answers = (req.answers || []).slice();
    const book = ctx.book, wasActive = book.getActiveSheet() ? book.getActiveSheet().name : '';
    const t0 = Date.now();
    const tx = TK.journal.begin(book);
    let value, err = null;
    try { value = f.apply(G, Array.isArray(req.args) ? req.args : []); }
    catch (e) { err = e; }
    const ms = Date.now() - t0;
    const prints = host.prints.filter(x => x.page);   // 0.6: pages to print on this Mac (kept even when the action stops)
    if (host.asked) { TK.journal.rollback(tx); return { ask: host.asked, ms }; }
    if (err) { TK.journal.rollback(tx); return { error: words(err), ms, alerts: host.alerts, prints }; }
    const p = TK.journal.patch(tx, policy(ctx));
    if (p.refused) { TK.journal.rollback(tx); return { refused: p.refused, ms }; }
    TK.journal.end(tx);
    const active = book.getActiveSheet() ? book.getActiveSheet().name : '';
    return { ok: true, value: plain(value), dialogs: host.dialogs, alerts: host.alerts, toasts: host.toasts, active: active !== wasActive ? active : '', ms,
      patch: p.ops.length ? { ops: p.ops, tabs: p.tabs, cells: p.cells, what: TK.journal.summary(p.ops) } : null, local: p.local, prints };
  }

  /** Your Hub's menu (its onOpen, run on the copy and undone): [{ name, items: [{ label, fn } | { sep } | { sub }] }]. */
  function menu(ctx) {
    if (typeof G.onOpen !== 'function') return [];
    const host = ctx.note.host = TK.services.newHost();
    const tx = TK.journal.begin(ctx.book);
    try { G.onOpen({ source: ctx.book, authMode: 'FULL' }); } catch (e) { /* the menu is made first; anything after it doesn't matter here */ }
    finally { TK.journal.rollback(tx); }
    return host.menus;
  }

  TK.act = { run, menu, policy, WRITE, FAMILY_WRITE, LOCAL, LOCAL_IF_NEW, IN_SHEETS, plain, ON_MAC };
})(typeof self !== 'undefined' ? self : globalThis);
