// Toolkit App · engine/sheets.js
// A stand-in for Google Sheets that holds a copy of a tool's tabs in memory, so the tool's own Apps Script code
// can run on this computer. Started from Shared/Look/Checks/sheetmock.js and the Teacher Hub's stand-in
// (Teacher Hub/Build and tests/look/hub_run.js); this copy also keeps what Google shows in each cell (display
// text) and formulas, as read from Google. Formatting calls are kept but never sent anywhere.
// Runs in the app's worker (browser) and in Node for the tests. No network, no storage.
// 0.5: while an action runs (engine/journal.js), the first change to a tab keeps a copy of how it was, so the action's
// changes can be listed (and sent to your Hub) or undone on the copy. touch_() is that first-change hook.
(function (G) {
  'use strict';
  const TK = G.TK = G.TK || {};
  let N = 0;
  const missing = new Set();
  const isDate = v => Object.prototype.toString.call(v) === '[object Date]';

  const COLS = l => { let n = 0; for (const ch of l) n = n * 26 + ch.charCodeAt(0) - 64; return n; };
  const LET = n => { let s = ''; while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = (n - m - 1) / 26; } return s; };
  // A1 → [row, col, rows, cols]; open-ended column ranges (A2:K, A:C) run to the last row of the tab
  function a1(s, maxR) {
    const m = String(s).replace(/\$/g, '').toUpperCase().match(/^([A-Z]+)?(\d+)?(?::([A-Z]+)?(\d+)?)?$/);
    if (!m || (!m[1] && !m[2])) throw new Error('Range not found');
    const c1 = m[1] ? COLS(m[1]) : 1, r1 = m[2] ? +m[2] : 1;
    if (m[3] === undefined && m[4] === undefined) return [r1, c1, 1, 1];
    const c2 = m[3] ? COLS(m[3]) : c1;
    const r2 = m[4] ? +m[4] : (maxR || 1000);
    return [Math.min(r1, r2), Math.min(c1, c2), Math.abs(r2 - r1) + 1, Math.abs(c2 - c1) + 1];
  }

  const WrapStrategy = { WRAP: 'WRAP', CLIP: 'CLIP', OVERFLOW: 'OVERFLOW' };
  const BorderStyle = { SOLID: 'SOLID', SOLID_MEDIUM: 'SOLID_MEDIUM', SOLID_THICK: 'SOLID_THICK', DOTTED: 'DOTTED', DASHED: 'DASHED', DOUBLE: 'DOUBLE' };
  const BandingTheme = { LIGHT_GREY: 'LIGHT_GREY', CYAN: 'CYAN', GREEN: 'GREEN', YELLOW: 'YELLOW', ORANGE: 'ORANGE', BLUE: 'BLUE', TEAL: 'TEAL', GREY: 'GREY', BROWN: 'BROWN', LIGHT_GREEN: 'LIGHT_GREEN', INDIGO: 'INDIGO', PINK: 'PINK' };

  // Java-style date patterns, as Utilities.formatDate takes them, in the given time zone
  const DAY = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const MON = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const fmts = {};
  function partsIn(d, tz) {
    const t = d.getTime();
    if (!tz) return { y: d.getFullYear(), mo: d.getMonth() + 1, d: d.getDate(), h: d.getHours(), mi: d.getMinutes(), s: d.getSeconds(), ms: d.getMilliseconds(), wd: d.getDay(), off: -d.getTimezoneOffset() };
    let f = fmts[tz];
    if (!f) f = fmts[tz] = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric', weekday: 'short' });
    const p = {}; for (const x of f.formatToParts(d)) p[x.type] = x.value;
    const o = { y: +p.year, mo: +p.month, d: +p.day, h: +p.hour % 24, mi: +p.minute, s: +p.second, ms: ((t % 1000) + 1000) % 1000, wd: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday) };
    o.off = Math.round((Date.UTC(o.y, o.mo - 1, o.d, o.h, o.mi, o.s, o.ms) - t) / 60000);
    return o;
  }
  /** Minutes east of UTC that the wall clock in tz shows at instant t. */
  function tzOffset(tz, t) { return partsIn(new Date(t), tz).off; }
  /** The instant at which the wall clock in tz reads y-mo-d h:mi:s.ms (as Sheets does when it turns a cell into a date). */
  function wallToInstant(tz, y, mo, d, h, mi, s, ms) {
    const w = Date.UTC(y, mo - 1, d, h || 0, mi || 0, s || 0, ms || 0);
    if (!tz) return new Date(y, mo - 1, d, h || 0, mi || 0, s || 0, ms || 0).getTime();
    const t1 = w - tzOffset(tz, w) * 60000;
    const t2 = w - tzOffset(tz, t1) * 60000;
    return t2;
  }
  function formatDate(d, tz, p) {
    d = isDate(d) ? d : new Date(d);
    if (isNaN(d.getTime())) throw new Error('Invalid argument: date');
    const q = partsIn(d, tz);
    const two = n => (n < 10 ? '0' : '') + n, three = n => (n < 10 ? '00' : n < 100 ? '0' : '') + n;
    const h12 = q.h % 12 || 12;
    const offs = (sep) => { const a = Math.abs(q.off), sg = q.off < 0 ? '-' : '+'; return sg + two(Math.floor(a / 60)) + sep + two(a % 60); };
    return String(p).replace(/'([^']*)'|yyyy|yy|y|MMMM|MMM|MM|M|dd|d|EEEE|EEE|EE|E|u|HH|H|hh|h|kk|k|mm|m|ss|s|SSS|S|a|XXX|XX|X|ZZZ|Z|zzzz|z/g, (t, lit) => {
      if (lit !== undefined) return lit === '' ? "'" : lit;
      switch (t) {
        case 'yyyy': case 'y': return q.y; case 'yy': return String(q.y).slice(2);
        case 'MMMM': return MON[q.mo - 1]; case 'MMM': return MON[q.mo - 1].slice(0, 3); case 'MM': return two(q.mo); case 'M': return q.mo;
        case 'dd': return two(q.d); case 'd': return q.d;
        case 'EEEE': return DAY[q.wd]; case 'EEE': case 'EE': case 'E': return DAY[q.wd].slice(0, 3);
        case 'u': return q.wd === 0 ? 7 : q.wd;
        case 'HH': return two(q.h); case 'H': return q.h; case 'kk': return two(q.h || 24); case 'k': return q.h || 24;
        case 'hh': return two(h12); case 'h': return h12;
        case 'mm': return two(q.mi); case 'm': return q.mi; case 'ss': return two(q.s); case 's': return q.s;
        case 'SSS': return three(q.ms); case 'S': return q.ms;
        case 'a': return q.h < 12 ? 'AM' : 'PM';
        case 'XXX': return q.off === 0 ? 'Z' : offs(':'); case 'XX': case 'X': return q.off === 0 ? 'Z' : offs('');
        case 'ZZZ': case 'Z': return offs('');
        case 'zzzz': case 'z': return tz || 'GMT';
      }
      return t;
    });
  }

  class Book {
    constructor(name) { this.name = name; this.id = 'bk' + (++N); this.sheets = []; this.tz = 'America/Detroit'; this.named = {}; this.active = null; this.url = ''; this.tx = null; }
    getName() { return this.name; } getId() { return this.id; } getUrl() { return this.url || 'https://docs.google.com/spreadsheets/d/' + this.id + '/edit'; }
    getSpreadsheetTimeZone() { return this.tz; } setSpreadsheetTimeZone(tz) { this.tz = tz; }
    insertSheet(name, i) {
      if (name && this.getSheetByName(name)) throw new Error('A sheet with the name "' + name + '" already exists. Please enter another name.');
      const s = new Sheet(this, name || 'Sheet' + (this.sheets.length + 1)); s.created = true;
      if (this.onNewTab) this.onNewTab(s.name);   // 1.5: a tab your Hub's code makes itself (MTSS Suggestions) isn't missing any more
      if (this.tx) this.tx.added.add(s);
      if (i == null) this.sheets.push(s); else this.sheets.splice(i, 0, s); return s;
    }
    getSheetByName(n) { const s = this.sheets.find(x => x.name === n) || null; if (!s && this.onMissingTab) this.onMissingTab(n); return s; }
    getSheets() { return this.sheets.slice(); }
    getSheetById(id) { return this.sheets.find(s => s.sheetId === id) || null; }
    deleteSheet(s) { if (this.tx) this.tx.removed.add(s); this.sheets = this.sheets.filter(x => x !== s); }
    setActiveSheet(s) { this.active = s; return s; } getActiveSheet() { return this.active || this.sheets[0]; }
    moveActiveSheet(pos) { const s = this.getActiveSheet(); if (this.tx) this.tx.moved = true; this.sheets = this.sheets.filter(x => x !== s); this.sheets.splice(pos - 1, 0, s); }
    getRange(a) { const p = String(a).split('!'); const sh = this.getSheetByName(p[0].replace(/^'|'$/g, '').replace(/''/g, "'")); if (!sh) throw new Error('Range not found'); return sh.getRange(p[1]); }
    getRangeByName(n) { return this.named[n] || null; }
    setNamedRange(n, r) { this.named[n] = r; } removeNamedRange(n) { delete this.named[n]; }
    getNamedRanges() { const me = this; return Object.keys(this.named).map(k => ({ getName: () => k, getRange: () => me.named[k], setRange: r => { me.named[k] = r; }, remove: () => { delete me.named[k]; } })); }
    getEditors() { return []; } getOwner() { return null; } getViewers() { return []; }
    toast() {}
    // 1.2: the cell picked (a click on a page): what a function asking for the selection gets, as in Sheets
    getActiveRange() { const s = this.getActiveSheet(); return this.selRange && this.selRange.sh === s ? this.selRange : s.getRange(1, 1); }
    setActiveRange(r) { if (r && r.sh) { this.active = r.sh; this.selRange = r; } return r; }
    setActiveSelection(r) { if (typeof r === 'string') r = this.getActiveSheet().getRange(r); return this.setActiveRange(r); }
    getSelection() { const me = this; return { getActiveSheet: () => me.getActiveSheet(), getActiveRange: () => me.getActiveRange(), getCurrentCell: () => me.getActiveRange().getCell(1, 1),
      getActiveRangeList: () => ({ getRanges: () => [me.getActiveRange()] }) }; }
  }

  class Sheet {
    constructor(book, name) {
      Object.assign(this, { book, name, cells: {}, colW: {}, rowH: {}, maxR: 1000, maxC: 26, merges: [], frozenR: 0, frozenC: 0, gridHidden: false,
        tabColor: null, hidden: false, hiddenCols: {}, hiddenRows: {}, cf: [], images: [], bandings: [], sheetId: ++N, _lr: null, _lc: null, auto: null, stale: false, calcing: false });
    }
    cell(r, c) { if (this.book.tx) this.touch_(); const k = r + ',' + c; return this.cells[k] || (this.cells[k] = { v: '', f: '', fmt: {} }); }
    touch_() { const tx = this.book.tx; if (tx && !tx.snaps.has(this) && !tx.added.has(this)) tx.snaps.set(this, TK.journal.snap(this)); }
    peek(r, c) { return this.cells[r + ',' + c]; }
    dirty() { this._lr = this._lc = null; if (!this.calcing) this.stale = true; }
    /** 0.4: a tab whose formulas the app works out (a view) is brought up to date before anything reads it, as in Sheets. */
    fresh_() { if (this.auto && this.stale && !this.calcing) { this.calcing = true; try { this.auto(); } finally { this.calcing = false; this.stale = false; } } }
    getName() { return this.name; } setName(n) { this.touch_(); this.name = n; return this; } getParent() { return this.book; } getSheetId() { return this.sheetId; }
    getRange(a, b, c, d) {
      const p = typeof a === 'string' ? a1(a, this.maxR) : [a, b, c == null ? 1 : c, d == null ? 1 : d];
      if (typeof a !== 'string' && (p[2] < 1 || p[3] < 1)) throw new Error('The number of ' + (p[2] < 1 ? 'rows' : 'columns') + ' in the range must be at least 1.');
      if (!(p[0] >= 1 && p[1] >= 1) || p[0] + p[2] - 1 > this.maxR || p[1] + p[3] - 1 > this.maxC)
        throw new Error('The coordinates of the range are outside the dimensions of the sheet.');
      return new Range(this, p[0], p[1], p[2], p[3]);
    }
    getRangeList(list) { const rs = list.map(x => this.getRange(x)); const o = new Proxy({}, { get: (t, m) => m === 'getRanges' ? () => rs : (...a) => { rs.forEach(r => r[m](...a)); return o; } }); return o; }
    getIndex() { return this.book.sheets.indexOf(this) + 1; }
    getDataRange() { return this.getRange(1, 1, Math.max(1, this.getLastRow()), Math.max(1, this.getLastColumn())); }
    lastRC_() {
      if (this._lr !== null) return; let mr = 0, mc = 0;
      for (const k in this.cells) { const x = this.cells[k]; if ((x.v !== '' && x.v != null) || x.f) { const i = k.indexOf(','), r = +k.slice(0, i), c = +k.slice(i + 1); if (r > mr) mr = r; if (c > mc) mc = c; } }
      this._lr = mr; this._lc = mc;
    }
    getLastRow() { this.lastRC_(); return this._lr; }
    getLastColumn() { this.lastRC_(); return this._lc; }
    getMaxRows() { return this.maxR; } getMaxColumns() { return this.maxC; }
    insertRowsAfter(a, n) { this.touch_(); if (this.book.tx) this.book.tx.rowOp(this, { op: 'ins', after: a, n }); this.shiftRows_(a + 1, n); this.maxR += n; this.dirty(); return this; }
    insertColumnsAfter(a, n) { this.touch_(); this.maxC += n; return this; } insertColumnsBefore(a, n) { this.touch_(); this.maxC += n; return this; } insertColumnAfter(a) { this.touch_(); this.maxC += 1; return this; }
    insertRowsBefore(a, n) { return this.insertRowsAfter(a - 1, n); } insertRowBefore(a) { return this.insertRowsAfter(a - 1, 1); }
    insertRowAfter(r) { return this.insertRowsAfter(r, 1); }
    shiftRows_(from, n) {
      const mv = (o) => { const x = {}; for (const k of Object.keys(o)) { const p = k.split(','), r = +p[0]; x[(r >= from ? r + n : r) + (p.length > 1 ? ',' + p.slice(1).join(',') : '')] = o[k]; } return x; };
      this.cells = mv(this.cells); this.rowH = mv(this.rowH); if (this.hiddenRows) this.hiddenRows = mv(this.hiddenRows);
      this.merges = this.merges.map(m => m[0] >= from ? [m[0] + n, m[1], m[2], m[3]] : m); this.dirty();
    }
    deleteColumns(c, n) { this.touch_(); if (this.book.tx) this.book.tx.colOp(this); for (const k of Object.keys(this.cells)) { const cc = +k.split(',')[1]; if (cc >= c && cc < c + n) delete this.cells[k]; } this.maxC -= n; this.dirty(); return this; }
    deleteColumn(c) { return this.deleteColumns(c, 1); }
    deleteRows(r, n) {
      this.touch_(); if (this.book.tx) this.book.tx.rowOp(this, { op: 'del', r, n });
      for (const k of Object.keys(this.cells)) { const rr = +k.split(',')[0]; if (rr >= r && rr < r + n) delete this.cells[k]; }
      for (const k of Object.keys(this.rowH)) if (+k >= r && +k < r + n) delete this.rowH[k];
      if (this.hiddenRows) for (const k of Object.keys(this.hiddenRows)) if (+k >= r && +k < r + n) delete this.hiddenRows[k];
      this.merges = this.merges.filter(m => m[0] + m[2] - 1 < r || m[0] >= r + n); this.shiftRows_(r + n, -n); this.maxR -= n; this.dirty(); return this;
    }
    deleteRow(r) { return this.deleteRows(r, 1); }
    setColumnWidth(c, w) { this.colW[c] = w; return this; } setColumnWidths(c, n, w) { for (let i = 0; i < n; i++) this.colW[c + i] = w; return this; }
    getColumnWidth(c) { return this.colW[c] || 100; } getRowHeight(r) { return this.rowH[r] || 21; }
    setRowHeight(r, h) { this.rowH[r] = h; return this; } setRowHeights(r, n, h) { for (let i = 0; i < n; i++) this.rowH[r + i] = h; return this; }
    setRowHeightsForced(r, n, h) { return this.setRowHeights(r, n, h); }
    autoResizeRows(r, n) { for (let i = 0; i < n; i++) delete this.rowH[r + i]; return this; } autoResizeColumns() { return this; } autoResizeColumn() { return this; }
    setFrozenRows(n) { this.frozenR = n; return this; } setFrozenColumns(n) { this.frozenC = n; return this; } getFrozenRows() { return this.frozenR; } getFrozenColumns() { return this.frozenC; }
    setHiddenGridlines(b) { this.gridHidden = !!b; return this; } hasHiddenGridlines() { return this.gridHidden; }
    setTabColor(c) { this.tabColor = c; return this; } getTabColor() { return this.tabColor; }
    hideSheet() { this.touch_(); this.hidden = true; return this; } showSheet() { this.touch_(); this.hidden = false; return this; } isSheetHidden() { return !!this.hidden; }
    isColumnHiddenByUser(c) { return !!this.hiddenCols[c]; } isRowHiddenByUser(r) { return !!this.hiddenRows[r]; } isRowHiddenByFilter() { return false; }
    hideColumns(c, n) { for (let i = 0; i < (n || 1); i++) this.hiddenCols[c + i] = true; return this; } showColumns(c, n) { for (let i = 0; i < (n || 1); i++) delete this.hiddenCols[c + i]; return this; }
    hideRows(r, n) { for (let i = 0; i < (n || 1); i++) this.hiddenRows[r + i] = true; return this; } showRows(r, n) { for (let i = 0; i < (n || 1); i++) delete this.hiddenRows[r + i]; return this; }
    hideColumn(r) { return this.hideColumns(r.getColumn ? r.getColumn() : r, r.getNumColumns ? r.getNumColumns() : 1); } hideRow(r) { return this.hideRows(r.getRow ? r.getRow() : r, r.getNumRows ? r.getNumRows() : 1); }
    setConditionalFormatRules(rules) { this.touch_(); this.cf = rules.slice(); return this; } getConditionalFormatRules() { return this.cf.slice(); }
    clearConditionalFormatRules() { this.touch_(); this.cf = []; return this; }
    getBandings() { return this.bandings.slice(); }
    insertImage(blob, col, row, dx, dy) {
      this.touch_();
      const img = { col, row, dx: dx || 0, dy: dy || 0, w: 0, h: 0, script: '', alt: '', blob };
      const o = { setWidth: w => { img.w = w; return o; }, setHeight: h => { img.h = h; return o; }, assignScript: s => { img.script = s; return o; }, setAltTextTitle: t => { img.alt = t; return o; },
        setAltTextDescription: () => o, remove: () => { this.images = this.images.filter(i => i !== img); }, getAnchorCell: () => this.getRange(row, col), getAltTextTitle: () => img.alt };
      this.images.push(img); return o;
    }
    getImages() { return this.images.map(img => ({ remove: () => { this.images = this.images.filter(i => i !== img); }, getAltTextTitle: () => img.alt, getAltTextDescription: () => '' })); }
    clear() { this.touch_(); this.cells = {}; this.merges = []; this.cf = []; this.bandings = []; this.dirty(); return this; }
    clearContents() { this.touch_(); for (const k in this.cells) { const x = this.cells[k]; x.v = ''; x.f = ''; delete x.d; delete x.rv; delete x.sp; delete x.err; } this.dirty(); return this; }
    clearFormats() { this.touch_(); for (const k in this.cells) this.cells[k].fmt = {}; return this; }
    clearNotes() { this.touch_(); for (const k in this.cells) delete this.cells[k].fmt.note; return this; }
    activate() { this.book.active = this; return this; }
    getFilter() { return null; } getCharts() { return []; } getProtections() { return []; } protect() { return deep('protection'); }
    getRowGroupDepth() { return 0; } getRowGroup() { return null; } getColumnGroupDepth() { return 0; }
    getSelection() { return this.book.getSelection(); } getActiveCell() { return this.getActiveRange().getCell(1, 1); } getActiveRange() { const b = this.book; return b && b.selRange && b.selRange.sh === this ? b.selRange : this.getRange(1, 1); }   // (1.2: the cell picked)
    getDeveloperMetadata() { return []; } addDeveloperMetadata() { return this; }
    copyTo(bk) { const s = bk.insertSheet('Copy of ' + this.name); s.cells = JSON.parse(JSON.stringify(this.cells)); s.maxR = this.maxR; s.maxC = this.maxC; return s; }
    getType() { return 'GRID'; }
  }

  function displayOf(x, sh) {
    if (x.d !== undefined) return x.d;
    const v = x.v;
    if (TK.formula && (x.fmt.nf || typeof v === 'number')) return TK.formula.display(TK.formula.cellValue(x, sh.book.tz), x.fmt.nf);
    if (isDate(v)) return formatDate(v, sh.book.tz, 'M/d/yyyy');
    if (v === true) return 'TRUE'; if (v === false) return 'FALSE';
    return v == null ? '' : String(v);
  }
  function put(x, v) {
    if (typeof v === 'string' && v[0] === '=') { x.f = v; x.v = ''; }
    else if (typeof v === 'string' && v[0] === "'") { x.v = v.slice(1); x.f = ''; delete x.fmt.rich; }   // 0.5: as Sheets does, the ' only says "keep this as text"
    else { x.v = v == null ? '' : v; x.f = ''; delete x.fmt.rich; }
    delete x.d; delete x.rv; delete x.err; delete x.sp;   // (0.5: a value typed over part of a formula's spill is a value, not the spill)
  }

  class Range {
    constructor(sh, r, c, nr, nc) { Object.assign(this, { sh, r, c, nr, nc }); }
    each(fn) { for (let i = 0; i < this.nr; i++) for (let j = 0; j < this.nc; j++) fn(this.sh.cell(this.r + i, this.c + j), i, j); return this; }
    fmt(k, v) { return this.each(x => { if (v === null || v === undefined) delete x.fmt[k]; else x.fmt[k] = v; }); }
    grid(fn) {
      const out = [], E = { v: '', f: '', fmt: {} };
      for (let i = 0; i < this.nr; i++) { const row = new Array(this.nc); for (let j = 0; j < this.nc; j++) row[j] = fn(this.sh.peek(this.r + i, this.c + j) || E); out.push(row); }
      return out;
    }
    sameShape_(vals, what) {
      if (!Array.isArray(vals) || vals.length !== this.nr || vals.some(r => !Array.isArray(r) || r.length !== this.nc))
        throw new Error('The number of ' + (Array.isArray(vals) && vals.length !== this.nr ? 'rows' : 'columns') + ' in the data does not match the number of ' + (Array.isArray(vals) && vals.length !== this.nr ? 'rows' : 'columns') + ' in the range.' + (what ? ' (' + what + ')' : ''));
    }
    // values
    getValue() { this.sh.fresh_(); const x = this.sh.peek(this.r, this.c); return x ? x.v : ''; }
    getValues() { this.sh.fresh_(); return this.grid(x => isDate(x.v) ? new Date(x.v.getTime()) : x.v); }
    getDisplayValue() { this.sh.fresh_(); const x = this.sh.peek(this.r, this.c); return x ? displayOf(x, this.sh) : ''; }
    getDisplayValues() { this.sh.fresh_(); return this.grid(x => displayOf(x, this.sh)); }
    getFormula() { const x = this.sh.peek(this.r, this.c); return x ? x.f : ''; } getFormulas() { return this.grid(x => x.f); }
    getFormulaR1C1() { return this.getFormula(); } getFormulasR1C1() { return this.getFormulas(); }
    setValue(v) { this.each(x => put(x, v)); this.sh.dirty(); return this; }
    setValues(vals) { this.sameShape_(vals); vals.forEach((row, i) => row.forEach((v, j) => put(this.sh.cell(this.r + i, this.c + j), v))); this.sh.dirty(); return this; }
    setFormula(f) { this.each(x => { x.f = f; x.v = ''; delete x.d; }); this.sh.dirty(); return this; }
    setFormulas(fs) { this.sameShape_(fs); fs.forEach((row, i) => row.forEach((f, j) => { const x = this.sh.cell(this.r + i, this.c + j); x.f = f; x.v = ''; delete x.d; })); this.sh.dirty(); return this; }
    setFormulaR1C1(f) { return this.setFormula(f); }
    setRichTextValue(rt) { this.each(x => { x.v = rt.text; x.f = ''; delete x.d; x.fmt.rich = rt.runs; }); this.sh.dirty(); return this; }
    setRichTextValues(rts) { rts.forEach((row, i) => row.forEach((rt, j) => { const x = this.sh.cell(this.r + i, this.c + j); x.v = rt.text; x.f = ''; delete x.d; x.fmt.rich = rt.runs; })); this.sh.dirty(); return this; }
    getRichTextValue() { const v = this.getDisplayValue(); return { getText: () => v, getLinkUrl: () => null, getRuns: () => [] }; }
    getRichTextValues() { return this.getDisplayValues().map(r => r.map(v => ({ getText: () => v, getLinkUrl: () => null, getRuns: () => [] }))); }
    setNote(n) { return this.fmt('note', n || null); } setNotes(ns) { ns.forEach((row, i) => row.forEach((n, j) => { this.sh.cell(this.r + i, this.c + j).fmt.note = n; })); return this; }
    getNote() { const x = this.sh.peek(this.r, this.c); return x && x.fmt.note || ''; } clearNote() { return this.fmt('note', null); }
    getNotes() { return this.grid(x => x.fmt.note || ''); }
    isBlank() { return this.getValues().every(r => r.every(v => v === '' || v === null)) && this.getFormulas().every(r => r.every(f => !f)); }
    clear(opts) { this.each(x => { x.v = ''; x.f = ''; delete x.d; delete x.rv; delete x.sp; delete x.err; if (!opts || opts.formatOnly !== false) x.fmt = x.fmt.note ? { note: x.fmt.note } : {}; }); this.sh.dirty(); return this; }
    clearContent() { this.each(x => { x.v = ''; x.f = ''; delete x.d; delete x.rv; delete x.sp; delete x.err; delete x.fmt.rich; }); this.sh.dirty(); return this; }
    clearFormat() { return this.each(x => { x.fmt = x.fmt.note ? { note: x.fmt.note } : {}; }); } clearDataValidations() { return this.fmt('dv', null); }
    clearNote() { return this.fmt('note', null); }
    // formats (kept, never sent)
    getWraps() { return this.grid(x => x.fmt.wrap === 'WRAP'); } getWrapStrategies() { return this.grid(x => x.fmt.wrap || 'OVERFLOW'); }
    getWrap() { const x = this.sh.peek(this.r, this.c); return !!(x && x.fmt.wrap === 'WRAP'); } getWrapStrategy() { const x = this.sh.peek(this.r, this.c); return x && x.fmt.wrap || 'OVERFLOW'; }
    getFontSizes() { return this.grid(x => x.fmt.size || 10); } getFontWeights() { return this.grid(x => x.fmt.weight || 'normal'); }
    getFontColors() { return this.grid(x => x.fmt.color || '#000000'); } getBackgrounds() { return this.grid(x => x.fmt.bg || '#ffffff'); }
    getFontColorObjects() { return this.grid(x => colorObj(x.fmt.color || '#000000')); } getBackgroundObjects() { return this.grid(x => colorObj(x.fmt.bg || '#ffffff')); }
    getNumberFormats() { return this.grid(x => x.fmt.nf || 'General'); } getHorizontalAlignments() { return this.grid(x => x.fmt.ha || 'general'); }
    getVerticalAlignments() { return this.grid(x => x.fmt.va || 'bottom'); } getFontFamilies() { return this.grid(x => x.fmt.family || 'Arial'); }
    getFontStyles() { return this.grid(x => x.fmt.style || 'normal'); } getFontLines() { return this.grid(x => x.fmt.line || 'none'); }
    getBackground() { const x = this.sh.peek(this.r, this.c); return x && x.fmt.bg || '#ffffff'; }
    getFontColor() { const x = this.sh.peek(this.r, this.c); return x && x.fmt.color || '#000000'; }
    getFontColorObject() { return colorObj(this.getFontColor()); } getBackgroundObject() { return colorObj(this.getBackground()); }
    getDataValidations() { return this.grid(x => x.fmt.dv ? dvRead(x.fmt.dv) : null); }
    getDataValidation() { const x = this.sh.peek(this.r, this.c); return x && x.fmt.dv ? dvRead(x.fmt.dv) : null; }
    getMergedRanges() { const r2 = this.r + this.nr - 1, c2 = this.c + this.nc - 1; return this.sh.merges.filter(m => !(m[0] > r2 || m[0] + m[2] - 1 < this.r || m[1] > c2 || m[1] + m[3] - 1 < this.c)).map(m => new Range(this.sh, m[0], m[1], m[2], m[3])); }
    setBackground(c) { return this.fmt('bg', c); } setBackgrounds(cs) { cs.forEach((row, i) => row.forEach((c, j) => { const x = this.sh.cell(this.r + i, this.c + j); if (c) x.fmt.bg = c; else delete x.fmt.bg; })); return this; }
    setBackgroundRGB(r, g, b) { return this.setBackground('#' + [r, g, b].map(n => (n < 16 ? '0' : '') + n.toString(16)).join('')); }
    setFontColor(c) { return this.fmt('color', c); } setFontColors(cs) { cs.forEach((row, i) => row.forEach((c, j) => { const x = this.sh.cell(this.r + i, this.c + j); if (c) x.fmt.color = c; else delete x.fmt.color; })); return this; }
    setFontFamily(f) { return this.fmt('family', f); } setFontFamilies(fs) { fs.forEach((row, i) => row.forEach((f, j) => { this.sh.cell(this.r + i, this.c + j).fmt.family = f; })); return this; }
    setFontSize(s) { return this.fmt('size', s); } setFontSizes(ss) { ss.forEach((row, i) => row.forEach((s, j) => { this.sh.cell(this.r + i, this.c + j).fmt.size = s; })); return this; }
    setFontWeight(w) { return this.fmt('weight', w); } setFontWeights(ws) { ws.forEach((row, i) => row.forEach((w, j) => { this.sh.cell(this.r + i, this.c + j).fmt.weight = w; })); return this; }
    setFontStyle(s) { return this.fmt('style', s); } setFontStyles(ss) { ss.forEach((row, i) => row.forEach((s, j) => { this.sh.cell(this.r + i, this.c + j).fmt.style = s; })); return this; }
    setFontLine(l) { return this.fmt('line', l); } setFontLines(ls) { ls.forEach((row, i) => row.forEach((l, j) => { this.sh.cell(this.r + i, this.c + j).fmt.line = l; })); return this; }
    setHorizontalAlignment(a) { return this.fmt('ha', a); } setHorizontalAlignments(as) { as.forEach((row, i) => row.forEach((a, j) => { this.sh.cell(this.r + i, this.c + j).fmt.ha = a; })); return this; }
    setVerticalAlignment(a) { return this.fmt('va', a); } setVerticalAlignments(as) { as.forEach((row, i) => row.forEach((a, j) => { this.sh.cell(this.r + i, this.c + j).fmt.va = a; })); return this; }
    setWrap(b) { return this.fmt('wrap', b ? 'WRAP' : 'OVERFLOW'); } setWrapStrategy(s) { return this.fmt('wrap', s); }
    setWraps(bs) { bs.forEach((row, i) => row.forEach((b, j) => { this.sh.cell(this.r + i, this.c + j).fmt.wrap = b ? 'WRAP' : 'OVERFLOW'; })); return this; }
    setWrapStrategies(ss) { ss.forEach((row, i) => row.forEach((s, j) => { this.sh.cell(this.r + i, this.c + j).fmt.wrap = s; })); return this; }
    setNumberFormat(f) { return this.fmt('nf', f); } setNumberFormats(fs) { fs.forEach((row, i) => row.forEach((f, j) => { this.sh.cell(this.r + i, this.c + j).fmt.nf = f; })); return this; }
    setTextRotation(d) { return this.fmt('rot', d); } setTextStyle() { return this; } setTextStyles() { return this; } setShowHyperlink() { return this; }
    setBorder(top, left, bottom, right, vert, horiz, color, style) {
      const b = { color: color || '#000000', style: style || 'SOLID' };
      const put = (x, side, on) => { if (on === null || on === undefined) return; if (on) x.fmt[side] = b; else delete x.fmt[side]; };
      const r2 = this.r + this.nr - 1, c2 = this.c + this.nc - 1;
      return this.each((x, i, j) => {
        const r = this.r + i, c = this.c + j;
        if (r === this.r) put(x, 'bt', top); if (r === r2) put(x, 'bb', bottom); if (c === this.c) put(x, 'bl', left); if (c === c2) put(x, 'br', right);
        if (c < c2) put(x, 'br', vert); if (c > this.c) put(x, 'bl', vert); if (r < r2) put(x, 'bb', horiz); if (r > this.r) put(x, 'bt', horiz);
      });
    }
    merge() { this.sh.touch_(); this.breakApart(); if (this.nr > 1 || this.nc > 1) this.sh.merges.push([this.r, this.c, this.nr, this.nc]); return this; }
    mergeAcross() { for (let i = 0; i < this.nr; i++) new Range(this.sh, this.r + i, this.c, 1, this.nc).merge(); return this; }
    mergeVertically() { for (let j = 0; j < this.nc; j++) new Range(this.sh, this.r, this.c + j, this.nr, 1).merge(); return this; }
    breakApart() { this.sh.touch_(); const r2 = this.r + this.nr - 1, c2 = this.c + this.nc - 1; this.sh.merges = this.sh.merges.filter(m => m[0] > r2 || m[0] + m[2] - 1 < this.r || m[1] > c2 || m[1] + m[3] - 1 < this.c); return this; }
    isPartOfMerge() { return this.sh.merges.some(m => this.r >= m[0] && this.r < m[0] + m[2] && this.c >= m[1] && this.c < m[1] + m[3]); }
    setDataValidation(dv) { return this.fmt('dv', dv ? dv.json : null); }
    setDataValidations(dvs) { dvs.forEach((row, i) => row.forEach((dv, j) => { this.sh.cell(this.r + i, this.c + j).fmt.dv = dv ? dv.json : undefined; })); return this; }
    insertCheckboxes() { return this.fmt('dv', { type: 'checkbox' }); } removeCheckboxes() { return this.fmt('dv', null); }
    check() { return this.setValue(true); } uncheck() { return this.setValue(false); }
    applyRowBanding() { const b = { setHeaderRowColor: () => b, setFirstRowColor: () => b, setSecondRowColor: () => b, setFooterRowColor: () => b, remove: () => { this.sh.bandings = this.sh.bandings.filter(x => x !== b); }, getRange: () => this }; this.sh.bandings.push(b); return b; }
    getBandings() { return this.sh.bandings.slice(); }
    copyTo(dest, a, b) {
      const vals = this.getValues(), fs = this.getFormulas(), opts = typeof a === 'object' ? a : {};
      if (a === 'PASTE_FORMAT' || opts.formatOnly) return this;
      const d = dest; for (let i = 0; i < this.nr; i++) for (let j = 0; j < this.nc; j++) { const x = d.sh.cell(d.r + i, d.c + j); x.v = vals[i][j]; x.f = opts.contentsOnly === false ? '' : fs[i][j]; delete x.d; }
      d.sh.dirty(); return this;
    }
    copyValuesToRange(sheet, c1, c2, r1) { const vals = this.getValues(); for (let i = 0; i < this.nr; i++) for (let j = 0; j < this.nc && c1 + j <= c2; j++) { const x = sheet.cell(r1 + i, c1 + j); x.v = vals[i][j]; x.f = ''; delete x.d; } sheet.dirty(); return this; }
    copyFormatToRange() { return this; }
    createFilter() { return { remove() {}, getRange: () => this }; } getFilter() { return null; }
    /**
     * 0.9: sorts the range's rows the way Sheets does: numbers and dates first, then text (case doesn't matter), then
     * true/false, and blanks last whichever way; rows that tie keep their order. Only the range's own columns move.
     * Inside an action the journal notes it (tx.sorted), so a save can say "sort" instead of listing every row that moved
     * (the Lesson Planner sorts its Lessons tab after a new lesson or a move).
     */
    sort(spec) {
      const by = (Array.isArray(spec) ? spec : [spec]).filter(s => s !== undefined && s !== null)
        .map(s => (typeof s === 'number' ? { column: s, ascending: true } : { column: Number(s.column), ascending: s.ascending !== false }));
      if (!by.length || this.nr < 2) return this;
      const sh = this.sh; sh.touch_();
      const rank = v => (v === '' || v === null || v === undefined ? 3 : typeof v === 'number' || isDate(v) ? 0 : typeof v === 'boolean' ? 2 : 1);
      const rows = [];
      for (let i = 0; i < this.nr; i++) { const row = []; for (let j = 0; j < this.nc; j++) row.push(sh.cells[(this.r + i) + ',' + (this.c + j)] || null); rows.push({ i, row }); }
      rows.sort((a, b) => {
        for (const s of by) {
          const j = s.column - this.c, x = a.row[j], y = b.row[j], va = x ? x.v : '', vb = y ? y.v : '', ra = rank(va), rb = rank(vb);
          if (ra !== rb) return ra === 3 || rb === 3 ? ra - rb : (s.ascending ? ra - rb : rb - ra);
          if (ra === 3) continue;
          const d = ra === 0 ? (+va) - (+vb) : ra === 1 ? String(va).localeCompare(String(vb), undefined, { sensitivity: 'base' }) : (va === vb ? 0 : va ? 1 : -1);
          if (d) return s.ascending ? d : -d;
        }
        return a.i - b.i;
      });
      rows.forEach((x, k) => { for (let j = 0; j < this.nc; j++) { const at = (this.r + k) + ',' + (this.c + j); if (x.row[j]) sh.cells[at] = x.row[j]; else delete sh.cells[at]; } });
      if (sh.book.tx && sh.book.tx.sorted) sh.book.tx.sorted(sh, { r0: this.r, c0: this.c, nc: this.nc, by });
      sh.dirty();
      return this;
    }
    activate() { return this; } activateAsCurrentCell() { return this; } trimWhitespace() { return this; }
    // where
    getRow() { return this.r; } getColumn() { return this.c; } getNumRows() { return this.nr; } getNumColumns() { return this.nc; }
    getLastRow() { return this.r + this.nr - 1; } getLastColumn() { return this.c + this.nc - 1; }
    getSheet() { return this.sh; } getGridId() { return this.sh.sheetId; }
    getA1Notation() { return LET(this.c) + this.r + (this.nr > 1 || this.nc > 1 ? ':' + LET(this.c + this.nc - 1) + (this.r + this.nr - 1) : ''); }
    offset(dr, dc, nr, nc) { return new Range(this.sh, this.r + dr, this.c + dc, nr || this.nr, nc || this.nc); }
    getCell(i, j) { return new Range(this.sh, this.r + i - 1, this.c + j - 1, 1, 1); }
    getNextDataCell() { return this; } getDataRegion() { return this; }
  }

  function colorObj(hex) { return { asRgbColor: () => ({ asHexString: () => hex }), getColorType: () => 'RGB' }; }
  function dvRead(json) { return { getCriteriaType: () => json.type === 'checkbox' ? 'CHECKBOX' : 'VALUE_IN_LIST', getCriteriaValues: () => [json.values || []], getAllowInvalid: () => json.allowInvalid !== false, getHelpText: () => json.help || '', copy: () => dvBuilder(), json }; }
  function dvBuilder() {
    const json = { type: 'list', values: [], allowInvalid: true, help: '' };
    const o = { requireValueInList: (v, show) => { json.type = 'list'; json.values = v.slice(); json.arrow = show !== false; return o; }, requireValueInRange: (r, show) => { json.type = 'list'; json.values = []; json.arrow = show !== false; if (r && r.sh) json.range = { tab: r.sh.name, r: r.r, c: r.c, nr: r.nr, nc: r.nc }; return o; },
      requireCheckbox: () => { json.type = 'checkbox'; return o; }, requireDate: () => { json.type = 'date'; return o; }, requireNumberBetween: () => o, requireNumberGreaterThanOrEqualTo: () => o,
      requireFormulaSatisfied: () => o, requireTextIsEmail: () => o, requireTextIsUrl: () => o, requireDateOnOrAfter: () => o,
      setAllowInvalid: b => { json.allowInvalid = b; return o; }, setHelpText: t => { json.help = t; return o; }, build: () => ({ json }) };
    return o;
  }
  function cfBuilder() {
    const json = { ranges: [] };
    const o = new Proxy({}, { get: (t, k) => {
      if (k === 'build') return () => ({ json, getRanges: () => [], getBooleanCondition: () => null });
      if (k === 'setRanges') return rs => { json.ranges = rs.map(r => r && r.sh ? [r.r, r.c, r.nr, r.nc] : r); return o; };
      if (k === 'whenFormulaSatisfied') return f => { json.when = 'formula'; json.value = f; return o; };
      if (k === 'setBackground') return c => { json.bg = c; return o; };
      if (k === 'setFontColor') return c => { json.color = c; return o; };
      if (k === 'setBold') return b => { json.bold = !!b; return o; };
      return () => o;
    } });
    return o;
  }
  function richBuilder() {
    const st = { text: '', runs: [] };
    const o = { setText: t => { st.text = String(t); return o; },
      setLinkUrl: (a, b, c) => { if (c === undefined) st.runs.push({ s: 0, e: st.text.length, url: a }); else st.runs.push({ s: a, e: b, url: c }); return o; },
      setTextStyle: (a, b, c) => { if (c === undefined) st.runs.push(Object.assign({ s: 0, e: st.text.length }, a && a.json)); else st.runs.push(Object.assign({ s: a, e: b }, c && c.json)); return o; },
      build: () => ({ text: st.text, runs: st.runs, getText: () => st.text }) };
    return o;
  }
  function textStyle() {
    const json = {};
    const o = { setBold: b => { json.weight = b ? 'bold' : 'normal'; return o; }, setItalic: b => { json.style = b ? 'italic' : 'normal'; return o; },
      setForegroundColor: c => { json.color = c; return o; }, setFontSize: n => { json.size = n; return o; }, setUnderline: b => { json.underline = b; return o; },
      setFontFamily: f => { json.family = f; return o; }, setStrikethrough: () => o, build: () => ({ json }) };
    return o;
  }

  // Anything the tool asks for that this stand-in doesn't have: noted, and answered with a do-nothing stand-in
  function deep(name) { return new Proxy(function () {}, { get: (t, k) => k === Symbol.toPrimitive ? () => '' : k === 'then' ? undefined : (k === 'hasNext' ? () => false : deep(name + '.' + String(k))), apply: () => deep(name + '()') }); }
  const noop = function () { return this; };
  for (const C of [Book, Sheet, Range]) {
    const proto = C.prototype, base = Object.getPrototypeOf(proto);
    Object.setPrototypeOf(proto, new Proxy(base, { get(t, k, r) {
      if (k in t || typeof k !== 'string' || k === 'then' || k === 'toJSON' || k === 'inspect' || k === 'constructor' || !/^[a-z]/.test(k) || /_$/.test(k)) return Reflect.get(t, k, r);
      missing.add(C.name + '.' + k); return noop;
    } }));
  }

  TK.sheets = { isDate, Book, Sheet, Range, a1, LET, COLS, formatDate, partsIn, tzOffset, wallToInstant, dvBuilder, cfBuilder, richBuilder, textStyle, deep, missing, WrapStrategy, BorderStyle, BandingTheme };
})(typeof self !== 'undefined' ? self : globalThis);
