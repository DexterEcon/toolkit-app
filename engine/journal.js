// Toolkit App · engine/journal.js
// 0.5: an action of your Hub's (a save in one of its windows, a button, a menu item) runs on the in-memory copy as one
// change. The first time it changes a tab, the tab's state is kept (engine/sheets.js touch_). Afterwards the action's
// changes are listed tab by tab and turned into a patch: what the Toolkit Helper may write to your Hub, with each row
// it changes described by what that row held (so the helper finds it again even if rows moved), new rows added at the
// end of the tab as the Hub adds them, and nothing else. Or the action is undone on the copy.
// A patch never holds a formula, a picture, or a change to a tab that isn't on the list the app may save.
(function (G) {
  'use strict';
  const TK = G.TK = G.TK || {};
  const isDate = v => Object.prototype.toString.call(v) === '[object Date]';
  const blank = v => v === '' || v === null || v === undefined;

  function cloneCell(x) {
    const y = { v: isDate(x.v) ? new Date(x.v.getTime()) : x.v, f: x.f, fmt: Object.assign({}, x.fmt) };
    for (const k of ['d', 'rv', 'nt', 'err', 'sp']) if (x[k] !== undefined) y[k] = x[k];
    return y;
  }
  /** A tab as it is now (kept the first time an action changes it). */
  function snap(sh) {
    const cells = {};
    for (const k in sh.cells) cells[k] = cloneCell(sh.cells[k]);
    return { cells, name: sh.name, maxR: sh.maxR, maxC: sh.maxC, merges: sh.merges.map(m => m.slice()), colW: Object.assign({}, sh.colW), rowH: Object.assign({}, sh.rowH),
      frozenR: sh.frozenR, frozenC: sh.frozenC, hidden: sh.hidden, hiddenCols: Object.assign({}, sh.hiddenCols), hiddenRows: Object.assign({}, sh.hiddenRows),
      cf: sh.cf.slice(), images: sh.images.slice(), stale: sh.stale };
  }

  /** Starts an action on the book: from now on, each tab's first change keeps how it was. */
  function begin(book) {
    if (book.tx) throw new Error('Another action is still running on this copy.');
    const tx = { book, snaps: new Map(), added: new Set(), removed: new Set(), rows: new Map(), cols: new Set(), moved: false,
      sorts: new Map(),   // 0.9: tabs the action sorted (sheets.js Range.sort): the last sort of each
      order: book.sheets.slice(), active: book.active, named: Object.assign({}, book.named),
      sorted(sh, s) { this.sorts.set(sh, s); },
      rowOp(sh, op) { if (this.added.has(sh)) return; if (!this.rows.has(sh)) this.rows.set(sh, []); this.rows.get(sh).push(op); },
      colOp(sh) { this.cols.add(sh); } };
    book.tx = tx;
    return tx;
  }
  /** The action is over: its changes stay on the copy. */
  function end(tx) { if (tx.book.tx === tx) tx.book.tx = null; }
  /** The action is undone on the copy: every tab it changed is back as it was, tabs it added or removed too. */
  function rollback(tx) {
    const book = tx.book;
    end(tx);
    tx.snaps.forEach((s, sh) => {
      Object.assign(sh, { cells: s.cells, name: s.name, maxR: s.maxR, maxC: s.maxC, merges: s.merges, colW: s.colW, rowH: s.rowH, frozenR: s.frozenR, frozenC: s.frozenC,
        hidden: s.hidden, hiddenCols: s.hiddenCols, hiddenRows: s.hiddenRows, cf: s.cf, images: s.images, stale: s.stale });
      sh._lr = sh._lc = null;
    });
    book.sheets = tx.order.slice();
    book.active = tx.active;
    book.named = tx.named;
  }

  // ------------------------------------------------------------------------------------------ what changed
  const valOf = x => (x ? x.v : '');
  const fOf = x => (x && x.f) || '';
  const cbOf = x => !!(x && x.fmt && x.fmt.dv && x.fmt.dv.type === 'checkbox');
  const nfOf = x => (x && x.fmt && x.fmt.nf) || '';
  function same(a, b) {
    if (isDate(a) || isDate(b)) return isDate(a) && isDate(b) && a.getTime() === b.getTime();
    return a === b || (blank(a) && blank(b));
  }
  function changed(a, b) { return !same(valOf(a), valOf(b)) || fOf(a) !== fOf(b) || cbOf(a) !== cbOf(b) || nfOf(a) !== nfOf(b); }
  // 0.9: on the Lesson Planner's tabs (P.id), a number format put on a cell whose value didn't change isn't a change to
  // send (the planner sets formats on whole columns as it writes; your planner already has them)
  function valueChanged(a, b) { return !same(valOf(a), valOf(b)) || fOf(a) !== fOf(b) || cbOf(a) !== cbOf(b); }
  const hasContent = x => !!x && (!blank(x.v) || !!x.f);
  /** cells { "r,c": cell } → Map(row → Map(col → cell)) */
  function rowsOf(cells) {
    const m = new Map();
    for (const k in cells) {
      const i = k.indexOf(','), r = +k.slice(0, i), c = +k.slice(i + 1);
      let row = m.get(r); if (!row) m.set(r, row = new Map());
      row.set(c, cells[k]);
    }
    return m;
  }
  function lastCol(rows) { let w = 0; rows.forEach(row => row.forEach((x, c) => { if (hasContent(x)) w = Math.max(w, c); })); return w; }

  /**
   * One tab's changes: each row that changed (r: its row now, o: the row it was before the action, 0 for a row the
   * action inserted), and rows the action deleted (by the row they were).
   */
  function sheetDiff(tx, sh) {
    const s = tx.snaps.get(sh);
    const before = rowsOf(s.cells), after = rowsOf(sh.cells);
    const ops = tx.rows.get(sh) || [];
    let map = null; const gone = [];
    if (ops.length) {
      map = [0]; for (let r = 1; r <= s.maxR; r++) map.push(r);
      ops.forEach(o => {
        if (o.op === 'ins') map.splice(Math.min(o.after + 1, map.length), 0, ...new Array(o.n).fill(0));
        else map.splice(o.r, o.n).forEach(x => { if (x) gone.push(x); });
      });
    }
    const orig = r => (map ? (map[r] || 0) : r);
    const rows = [], seen = new Set();
    after.forEach((row, r) => {
      const o = orig(r), prev = o ? before.get(o) : null, ch = [];
      const cols = new Set(row.keys()); if (prev) prev.forEach((x, c) => cols.add(c));
      cols.forEach(c => { const a = prev ? prev.get(c) : null, b = row.get(c); if (changed(a, b)) ch.push({ c, a, b }); });
      if (o) seen.add(o);
      if (ch.length) rows.push({ r, o, ch: ch.sort((x, y) => x.c - y.c) });
    });
    // rows that had cells before and have none now (a tab cleared), other than rows the action deleted
    before.forEach((prev, o) => {
      if (seen.has(o) || gone.indexOf(o) >= 0) return;
      const r = map ? map.indexOf(o) : o;
      if (r > 0 && !after.has(r)) { const ch = []; prev.forEach((x, c) => { if (changed(x, null)) ch.push({ c, a: x, b: null }); }); if (ch.length) rows.push({ r, o, ch }); }
    });
    rows.sort((x, y) => x.r - y.r);
    const goneRows = gone.filter(o => { const p = before.get(o); return p && [...p.values()].some(hasContent); });
    return { s, before, after, map, rows, gone: goneRows, renamed: s.name !== sh.name, wider: sh.maxC > s.maxC ? sh.maxC : 0 };
  }

  /** A value as the patch carries it: a date as { $d: its time }, nothing else changed. */
  const enc = v => (isDate(v) ? { $d: v.getTime() } : blank(v) ? '' : v);

  class Refused extends Error { constructor(why) { super(why); this.refused = true; } }

  /**
   * 0.9 · a tab the action sorted, compared row by row by its ID column (P.uniq) instead of by where each row is: a
   * lesson that only moved isn't a change; a new lesson is a new row (added at the end, then sorted into place); a
   * lesson that's gone is removed. The patch ends with the same sort, which the Toolkit Helper repeats. Returns null to
   * fall back to the row-by-row way (an ID used twice, or a change above the sorted rows).
   */
  function keyedOps(d, sh, P, sorted, oldRow, idCols) {
    const name = d.s.name, max = P.max || 26, local = new Set(P.local || []), key = P.key || 1;
    const S = sorted || { r0: 2, c0: 1, nc: max };   // not sorted (P.keyed): the data columns move with their rows
    const keyCols = sorted ? [P.uniq] : P.keyed, u = keyCols[0];
    const kOf = v => (isDate(v) ? 'd' + v.getTime() : String(v));
    const byKey = rows => {
      const m = new Map(); let twice = false;
      rows.forEach((row, r) => {
        if (r < S.r0) return;
        const x = row.get(u); if (!x || blank(x.v) || x.v === false) return;
        const k = keyCols.map(c => { const y = row.get(c); return y ? kOf(y.v) : ''; }).join('\u0001');
        if (m.has(k)) twice = true; m.set(k, { r, row });
      });
      return twice ? null : m;
    };
    const B = byKey(d.before), A = byKey(d.after);
    if (!B || !A) return null;
    // above the sorted rows nothing moved: a change there goes the row-by-row way
    for (const R of d.rows) if (R.r < S.r0) return null;
    // only the sorted columns moved with their rows; a column beside them (a tab's guide) stayed where it was
    const inSort = c => c >= S.c0 && c < S.c0 + S.nc;
    const spots = new Set([...d.before.keys(), ...d.after.keys()].filter(r => r >= S.r0));
    for (const r of spots) {
      const was = d.before.get(r), now = d.after.get(r), cols = new Set([...(was ? was.keys() : []), ...(now ? now.keys() : [])]);
      for (const c of cols) if (!inSort(c) && changed(was ? was.get(c) : null, now ? now.get(c) : null)) { if (c > max) throw new Refused('writes past column ' + max + ' of ' + name); return null; }
    }
    // a row with something in it but no ID can't be found again
    d.after.forEach((row, r) => { if (r >= S.r0 && [...row].some(([c, x]) => inSort(c) && hasContent(x)) && !(row.get(u) && !blank(row.get(u).v))) {
      const prev = d.before.get(r); if (!prev || [...row].some(([c, x]) => inSort(c) && changed(prev.get(c), x))) throw new Refused('adds a row to ' + name + ' without an ID'); } });
    const check = (ch) => ch.forEach(x => {
      if (fOf(x.b)) throw new Refused('writes a formula into ' + name);
      const v = x.b ? x.b.v : '';
      if (v && typeof v === 'object' && !isDate(v)) throw new Refused('puts a picture or chip into ' + name);
      if (typeof v === 'number' && !isFinite(v)) throw new Refused('writes a number Sheets can\'t keep into ' + name);
      if (x.c > max) throw new Refused('writes past column ' + max + ' of ' + name);
    });
    const ops = [], app = [];
    A.forEach((a, k) => {
      const b = B.get(k), cols = new Set([...a.row.keys()].filter(inSort)); if (b) b.row.forEach((x, c) => { if (inSort(c)) cols.add(c); });
      const ch = [];
      cols.forEach(c => { if (local.has(c)) return; const was = b ? b.row.get(c) : null, now = a.row.get(c); if (valueChanged(was, now)) ch.push({ c, a: was, b: now }); });
      if (!ch.length) return;
      check(ch);
      if (!b) { app.push({ a, ch }); return; }
      ops.push({ op: 'row', tab: name, at: b.r, old: oldRow(b.r, idCols(ch)), set: ch.sort((x, y) => x.c - y.c).map(x => [x.c, enc(x.b ? x.b.v : '')]),
        cb: ch.filter(x => cbOf(x.b) && !cbOf(x.a)).map(x => x.c), nf: ch.filter(x => nfOf(x.b) && nfOf(x.b) !== nfOf(x.a)).map(x => [x.c, nfOf(x.b)]) });
    });
    if (app.length) {
      let c1 = key; app.forEach(x => x.ch.forEach(y => { c1 = Math.max(c1, y.c); }));
      const cb = [], nf = {};
      const rows = app.sort((x, y) => x.a.r - y.a.r).map(x => {
        const out = []; for (let c = 1; c <= c1; c++) { const y = inSort(c) ? x.a.row.get(c) : null; out.push(local.has(c) ? '' : enc(y ? y.v : '')); }
        x.ch.forEach(y => { if (cbOf(y.b) && cb.indexOf(y.c) < 0) cb.push(y.c); if (nfOf(y.b)) nf[y.c] = nfOf(y.b); });
        return out;
      });
      ops.push({ op: 'append', tab: name, key, c0: 1, rows, cb, nf });
    }
    B.forEach((b, k) => { if (!A.has(k)) ops.push({ op: 'delete', tab: name, at: b.r, old: oldRow(b.r) }); });
    if (d.wider) { if (d.wider > max) throw new Refused('adds columns to ' + name); ops.unshift({ op: 'cols', tab: name, n: d.wider }); }
    if (sorted) ops.push({ op: 'sort', tab: name, r0: S.r0, c0: S.c0, nc: S.nc, key, by: S.by.map(s => ({ column: s.column, ascending: s.ascending })) });
    return ops;
  }

  /**
   * One tab the app may save → its part of the patch.
   *   P: { key (the column whose last filled row is the tab's last row, as the Hub finds it), max (last column the app
   *        may write), local (columns your Hub works out itself: kept on this copy, never sent), localOnly }
   */
  function tabOps(d, sh, P, tx) {
    const name = d.s.name, ops = [];
    if (d.renamed) throw new Refused('renames your ' + name + ' tab');
    const local = new Set(P.local || []);
    const W = Math.max(lastCol(d.before), 1), key = P.key || 1;
    let lastKey = 0;
    d.before.forEach((row, r) => { const x = row.get(key); if (x && !blank(x.v) && x.v !== false) lastKey = Math.max(lastKey, r); });
    // the old row, to find it again in your Hub (columns your Hub works out itself aren't compared: null). 0.9: a tab
    // whose rows have an ID (P.id: the Lesson Planner's) sends only the ID columns and the cells that change; the rest
    // aren't compared (null), so a change made in Sheets to another cell of that row is kept, not a conflict.
    const oldRow = (o, only) => {
      const row = d.before.get(o), out = [];
      for (let c = 1; c <= W; c++) out.push(local.has(c) || (only && only.indexOf(c) < 0) ? null : enc(row && row.get(c) ? row.get(c).v : ''));
      return out;
    };
    const idCols = ch => (P.id ? P.id.concat(ch.map(x => x.c)) : null);
    // 0.9: a tab the action sorted (and whose rows have one ID each): matched by ID, so rows that only moved aren't changes
    if (tx && tx.sorts.has(sh) && P.uniq) { const k = keyedOps(d, sh, P, tx.sorts.get(sh), oldRow, idCols); if (k) return k; }
    // 0.9: a tab the planner writes back whole (Files: a lesson's files go to the end of the tab), by its keys, no sort
    if (P.keyed) { const k = keyedOps(d, sh, P, null, oldRow, idCols); if (k) return k; }
    const app = [];
    let lastExistingNow = 0;
    if (d.map) d.map.forEach((o, r) => { if (o >= 1 && o <= lastKey) lastExistingNow = Math.max(lastExistingNow, r); });
    else lastExistingNow = lastKey;
    for (const R of d.rows) {
      const ch = R.ch.filter(x => !local.has(x.c) && (!P.id || valueChanged(x.a, x.b)));
      if (!ch.length) continue;
      if (P.localOnly) throw new Refused('changes your ' + name + ' tab');
      for (const x of ch) {
        if (fOf(x.b)) throw new Refused('writes a formula into ' + name);
        const v = x.b ? x.b.v : '';
        if (v && typeof v === 'object' && !isDate(v)) throw new Refused('puts a picture or chip into ' + name);
        if (typeof v === 'number' && !isFinite(v)) throw new Refused('writes a number Sheets can\'t keep into ' + name);
        if (P.max && x.c > P.max) throw new Refused('writes past column ' + P.max + ' of ' + name);
      }
      if (!R.o || R.o > lastKey) {
        if (R.r < lastExistingNow) throw new Refused('adds a row in the middle of ' + name);
        app.push({ R, ch });
      } else {
        ops.push({ op: 'row', tab: name, at: R.o, old: oldRow(R.o, idCols(ch)), set: ch.map(x => [x.c, enc(x.b ? x.b.v : '')]),
          cb: ch.filter(x => cbOf(x.b) && !cbOf(x.a)).map(x => x.c), nf: ch.filter(x => nfOf(x.b) && nfOf(x.b) !== nfOf(x.a)).map(x => [x.c, nfOf(x.b)]) });
      }
    }
    if (app.length) {
      let c1 = 0; app.forEach(a => a.ch.forEach(x => { c1 = Math.max(c1, x.c); }));
      const c0 = 1;
      c1 = Math.max(c1, key);
      const rows = app.map(a => {
        const row = d.after.get(a.R.r), out = [];
        for (let c = c0; c <= c1; c++) { const x = row && row.get(c); out.push(local.has(c) ? '' : enc(x ? x.v : '')); }
        if (blank(out[key - c0]) || out[key - c0] === false) throw new Refused('adds a row to ' + name + ' the app can\'t place (its ' + key + 'th column is empty)');
        return out;
      });
      const cb = [], nf = {};
      app.forEach(a => a.ch.forEach(x => {
        if (cbOf(x.b) && !cbOf(x.a) && cb.indexOf(x.c) < 0) cb.push(x.c);
        if (nfOf(x.b) && nfOf(x.b) !== nfOf(x.a)) nf[x.c] = nfOf(x.b);
      }));
      ops.push({ op: 'append', tab: name, key, c0, rows, cb, nf });
    }
    d.gone.forEach(o => { if (P.localOnly) throw new Refused('removes a row from ' + name); ops.push({ op: 'delete', tab: name, at: o, old: oldRow(o) }); });
    if (d.wider && !P.localOnly) {
      if (P.max && d.wider > P.max) throw new Refused('adds columns to ' + name);
      ops.unshift({ op: 'cols', tab: name, n: d.wider });
    }
    return ops;
  }

  /**
   * The action's patch. policy: { write: { tab: P }, isLocal(tab) → true for tabs the app keeps to itself (its views,
   * the email being drafted, what your Hub works out on its own) }.
   * Returns { ops, tabs (saved), local (kept here), cells } or { refused: why }.
   */
  function patch(tx, policy) {
    try {
      const out = { ops: [], tabs: [], local: [], cells: 0 };
      for (const sh of tx.added) { if (tx.removed.has(sh)) continue; if (!policy.isLocal(sh.name)) throw new Refused('adds a tab (' + sh.name + ')'); out.local.push(sh.name); }
      for (const sh of tx.removed) if (!tx.added.has(sh) && !policy.isLocal(sh.name)) throw new Refused('removes your ' + sh.name + ' tab');
      tx.snaps.forEach((s, sh) => {
        if (tx.removed.has(sh)) return;
        const d = sheetDiff(tx, sh);
        if (!d.rows.length && !d.gone.length && !d.renamed && !d.wider && !tx.sorts.has(sh)) return;
        if (policy.isLocal(s.name) && policy.isLocal(sh.name)) { out.local.push(sh.name); return; }
        const P = policy.write[s.name];
        if (!P) throw new Refused('changes your ' + s.name + ' tab');
        const ops = tabOps(d, sh, P, tx);
        if (ops.length) { out.tabs.push(s.name); ops.forEach(o => { out.ops.push(o); out.cells += o.rows ? o.rows.length * o.rows[0].length : o.set ? o.set.length : 1; }); }
        else out.local.push(sh.name);
      });
      return out;
    } catch (e) {
      if (e && e.refused) return { refused: e.message };
      throw e;
    }
  }

  /** In a few words, what a patch does (for the save list): "Notes: 1 new row · To-Do: 1 row changed". */
  function summary(ops) {
    const by = new Map();
    (ops || []).forEach(o => {
      if (o.op === 'cols' || o.op === 'sort') return;
      const t = by.get(o.tab) || { add: 0, chg: 0, del: 0 }; by.set(o.tab, t);
      if (o.op === 'append') t.add += o.rows.length; else if (o.op === 'row') t.chg++; else if (o.op === 'delete') t.del++;
    });
    const n = (k, w) => k + ' ' + w + (k === 1 ? '' : 's');
    return [...by].map(([tab, t]) => tab + ': ' + [t.add ? n(t.add, 'new row') : '', t.chg ? n(t.chg, 'row') + ' changed' : '', t.del ? n(t.del, 'row') + ' removed' : ''].filter(Boolean).join(', ')).join(' · ');
  }

  // ------------------------------------------------------------------------------------------ an undo, on the copy
  // The Toolkit Helper answers each save with its undo (changes that put things back, each row described by what it
  // holds now). After your Hub has taken an undo, the same changes are made on the copy, the same way the helper
  // makes them (engine stand-ins for the same Sheets calls), so the app shows what your Hub holds.
  const dec = v => (v && typeof v === 'object' && '$d' in v ? new Date(v.$d) : v);
  function sameValue(want, got) {
    if (want === null) return true;
    if (blank(want) || blank(got)) return blank(want) && blank(got);
    if (typeof want === 'object') return isDate(got) && Math.abs(got.getTime() - want.$d) < 1000;
    if (isDate(got)) return false;
    const close = (a, b) => Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));
    if (typeof want === typeof got) return typeof want === 'number' ? close(want, got) : want === got;
    if (typeof want === 'string' && typeof got === 'number') return want.trim() !== '' && !isNaN(Number(want)) && close(Number(want), got);
    if (typeof want === 'number' && typeof got === 'string') return got.trim() !== '' && !isNaN(Number(got)) && close(want, Number(got));
    if (typeof got === 'boolean' && typeof want === 'string') return String(got).toUpperCase() === want.trim().toUpperCase();
    return false;
  }
  /** 0.9: a save's sort, made again: the rows from r0 to the last one with something in the key column. */
  function sortTab(sh, o) {
    const lr = sh.getLastRow(), keys = lr >= o.r0 ? sh.getRange(1, o.key || 1, lr, 1).getValues().map(r => r[0]) : [];
    let last = keys.length; while (last > 0 && (blank(keys[last - 1]) || keys[last - 1] === false)) last--;
    if (last > o.r0) sh.getRange(o.r0, o.c0, last - o.r0 + 1, o.nc).sort(o.by);
  }
  function applyOps(book, ops) {
    const found = [], conflicts = [];
    ops.forEach((o, i) => {
      const sh = book.getSheetByName(o.tab);
      if (!sh) { conflicts.push(i); return; }
      if (o.op === 'cols') { if (sh.getMaxColumns() < o.n) sh.insertColumnsAfter(sh.getMaxColumns(), o.n - sh.getMaxColumns()); return; }   // 0.6: (a save made again on a copy)
      if (o.op === 'sort') { found.push({ o, at: 0 }); return; }   // 0.9: done last
      if (o.op === 'append') {
        const lr = sh.getLastRow(), keys = lr ? sh.getRange(1, o.key, lr, 1).getValues().map(r => r[0]) : [];
        let last = keys.length; while (last > 0 && (blank(keys[last - 1]) || keys[last - 1] === false)) last--;
        found.push({ o, at: last + 1 });
        return;
      }
      const lr = sh.getLastRow(), w = Math.max(o.old.length, 1);
      const rows = lr ? sh.getRange(1, 1, lr, Math.max(w, sh.getLastColumn() || 1)).getValues() : [];
      const ok = r => r >= 1 && r <= rows.length && o.old.every((v, c) => sameValue(v, c < rows[r - 1].length ? rows[r - 1][c] : ''));
      let at = ok(o.at) ? o.at : 0;
      if (!at) for (let r = 1; r <= rows.length; r++) if (ok(r) && (!at || Math.abs(r - o.at) < Math.abs(at - o.at))) at = r;
      if (!at) conflicts.push(i); else found.push({ o, at });
    });
    found.filter(f => f.o.op === 'row').forEach(f => { const sh = book.getSheetByName(f.o.tab); f.o.set.forEach(x => sh.getRange(f.at, x[0]).setValue(dec(x[1]))); });
    found.filter(f => f.o.op === 'append').forEach(f => { const sh = book.getSheetByName(f.o.tab), n = f.o.rows.length, w = f.o.rows[0].length; if (sh.maxR < f.at + n - 1) sh.maxR = f.at + n - 1; sh.getRange(f.at, 1, n, w).setValues(f.o.rows.map(r => r.map(dec))); });
    found.filter(f => f.o.op === 'delete').sort((a, b) => b.at - a.at).forEach(f => book.getSheetByName(f.o.tab).deleteRow(f.at));
    found.filter(f => f.o.op === 'sort').forEach(f => sortTab(book.getSheetByName(f.o.tab), f.o));
    return { applied: found.length, conflicts };
  }

  TK.journal = { snap, begin, end, rollback, sheetDiff, patch, summary, enc, Refused, applyOps, sameValue };
})(typeof self !== 'undefined' ? self : globalThis);
