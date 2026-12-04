// Toolkit App · engine/grid.js
// Turns what Google sends for a spreadsheet (the Sheets API's grid data: each cell's value, what it shows, its
// formula and whether it's a date) into the in-memory copy the tool's code runs on, the way Apps Script would read
// it: dates become Date objects in the spreadsheet's time zone, checkboxes true/false, errors their text.
// The same reply comes from the Toolkit Helper and from signing in with Google, so there is one reader.
(function (G) {
  'use strict';
  const TK = G.TK = G.TK || {};
  const DAY = 86400000, EPOCH = 25569;   // 12/30/1899 is serial 0; 1/1/1970 is 25569
  const DATEY = { DATE: 1, TIME: 1, DATE_TIME: 1 };

  /** A Sheets serial number (days since 12/30/1899 on the wall clock in tz) → the Date Apps Script would give. */
  function serialToDate(serial, tz) {
    const w = new Date(Math.round((serial - EPOCH) * DAY));
    return new Date(TK.sheets.wallToInstant(tz, w.getUTCFullYear(), w.getUTCMonth() + 1, w.getUTCDate(), w.getUTCHours(), w.getUTCMinutes(), w.getUTCSeconds(), w.getUTCMilliseconds()));
  }
  /** The reverse: a Date → its serial number on the wall clock in tz. */
  function dateToSerial(d, tz) {
    const t = d.getTime(), wall = t + TK.sheets.tzOffset(tz, t) * 60000;
    return wall / DAY + EPOCH;
  }

  function cellValue(cd, tz) {
    const ev = cd.effectiveValue;
    if (!ev) return '';
    if ('numberValue' in ev) {
      const type = cd.effectiveFormat && cd.effectiveFormat.numberFormat && cd.effectiveFormat.numberFormat.type;
      return DATEY[type] ? serialToDate(ev.numberValue, tz) : ev.numberValue;
    }
    if ('stringValue' in ev) return ev.stringValue;
    if ('boolValue' in ev) return ev.boolValue;
    if ('errorValue' in ev) return cd.formattedValue || '#ERROR!';
    return '';
  }

  /**
   * 0.3: several replies for pieces of the same spreadsheet (the Toolkit Helper sends a big Hub in pieces) → one
   * reply. A tab's pieces become its data blocks, each with its start row; tabs keep the order they first came in.
   */
  function merge(parts) {
    const list = (parts || []).filter(Boolean);
    if (list.length === 1) return list[0];
    const base = list[0] || {}, by = new Map();
    list.forEach(ss => (ss.sheets || []).forEach(s => {
      const t = s.properties && s.properties.title;
      if (t === undefined) return;
      if (!by.has(t)) by.set(t, { properties: s.properties, data: [] });
      (s.data || []).forEach(g => by.get(t).data.push(g));
    }));
    const names = new Map(); list.forEach(ss => (ss.namedRanges || []).forEach(n => names.set(n.name, n)));
    return { spreadsheetId: base.spreadsheetId, spreadsheetUrl: base.spreadsheetUrl, properties: base.properties, sheets: [...by.values()], namedRanges: [...names.values()] };
  }

  /**
   * The Sheets API's spreadsheet (spreadsheets.get with includeGridData) → a TK.sheets.Book. 0.3: or a list of
   * replies for pieces of it (merged first). Returns { book, tabs: names read, cells: how many }.
   */
  function toBook(ss) {
    if (Array.isArray(ss)) ss = merge(ss);
    const P = ss.properties || {}, tz = P.timeZone || 'America/Detroit';
    const book = new TK.sheets.Book(P.title || 'Sheet');
    book.tz = tz; book.id = ss.spreadsheetId || book.id; book.url = ss.spreadsheetUrl || '';
    let cells = 0;
    (ss.sheets || []).forEach(s => {
      const sp = s.properties || {}, gp = sp.gridProperties || {};
      const sh = new TK.sheets.Sheet(book, sp.title);
      book.sheets.push(sh);
      if (sp.sheetId !== undefined) sh.sheetId = sp.sheetId;
      sh.hidden = !!sp.hidden; sh.maxR = gp.rowCount || 1000; sh.maxC = gp.columnCount || 26;
      sh.frozenR = gp.frozenRowCount || 0; sh.frozenC = gp.frozenColumnCount || 0;
      (s.data || []).forEach(g => {
        const r0 = (g.startRow || 0) + 1, c0 = (g.startColumn || 0) + 1;
        (g.rowData || []).forEach((rd, i) => {
          (rd.values || []).forEach((cd, j) => {
            if (!cd) return;
            const f = cd.userEnteredValue && cd.userEnteredValue.formulaValue || '';
            const has = cd.effectiveValue || f || (cd.formattedValue !== undefined && cd.formattedValue !== '');
            if (!has) return;
            const x = sh.cell(r0 + i, c0 + j);
            x.v = cellValue(cd, tz); x.f = f;
            if (cd.formattedValue !== undefined) x.d = cd.formattedValue;
            // 0.4: what kind of date it is, and errors, for working out formulas that read it
            const nt = cd.effectiveFormat && cd.effectiveFormat.numberFormat && cd.effectiveFormat.numberFormat.type;
            if (DATEY[nt]) x.nt = nt;
            if (cd.effectiveValue && cd.effectiveValue.errorValue) x.err = String(cd.formattedValue || '#ERROR!').replace(/^(#[A-Z/0!?]+).*$/, '$1');
            cells++;
          });
        });
      });
      sh.dirty();
    });
    book.active = book.sheets[0] || null;
    // 0.4: named ranges (the Dashboard's formulas use the Hub's HUB_PERIODS and HUB_CALC), from Google's reply or the helper's
    named(book, ss.namedRanges || [], ss.sheets || []);
    return { book, tabs: book.sheets.map(s => s.name), cells };
  }
  /** Named ranges into the book: Google's form ({ name, range: { sheetId, startRowIndex… } }) or the helper's ({ name, tab, r1, c1, r2, c2 }). */
  function named(book, list, sheets) {
    const byId = {}; (sheets || []).forEach(s => { if (s.properties) byId[s.properties.sheetId] = s.properties.title; });
    (list || []).forEach(n => {
      let tab = n.tab, r1 = n.r1, c1 = n.c1, r2 = n.r2, c2 = n.c2;
      if (n.range) { const g = n.range; tab = byId[g.sheetId]; r1 = (g.startRowIndex || 0) + 1; c1 = (g.startColumnIndex || 0) + 1; r2 = g.endRowIndex; c2 = g.endColumnIndex; }
      const sh = tab !== undefined && book.sheets.find(s => s.name === tab);
      if (!sh || !n.name) return;
      r2 = r2 || sh.maxR; c2 = c2 || sh.maxC;
      book.named[n.name] = new TK.sheets.Range(sh, r1, c1, Math.max(1, r2 - r1 + 1), Math.max(1, c2 - c1 + 1));
    });
  }

  /**
   * For tests and the stand-in helper: a book in the Look checks' format ({ name, tz, sheets: [{ name, cells, maxR,
   * maxC, hidden }] }) → the reply Google would give. display(v) is what Sheets would show for a value.
   */
  function fromBook(bk, opts) {
    opts = opts || {};
    const tz = bk.tz || opts.tz || 'America/Detroit', want = opts.tabs ? new Set(opts.tabs) : null;
    const display = opts.display || (v => TK.sheets.isDate(v) ? TK.sheets.formatDate(v, tz, 'M/d/yyyy') : v === true ? 'TRUE' : v === false ? 'FALSE' : String(v));
    const sheets = (bk.sheets || []).filter(s => !want || want.has(s.name)).map((s, k) => {
      let lr = 0, lc = 0;
      for (const key in s.cells) { const x = s.cells[key]; if ((x.v !== '' && x.v != null) || x.f) { const [r, c] = key.split(',').map(Number); lr = Math.max(lr, r); lc = Math.max(lc, c); } }
      const rowData = [];
      for (let r = 1; r <= lr; r++) {
        const values = [];
        for (let c = 1; c <= lc; c++) {
          const x = s.cells[r + ',' + c], cd = {};
          if (x && ((x.v !== '' && x.v != null) || x.f)) {
            const v = x.v;
            if (TK.sheets.isDate(v)) { cd.effectiveValue = { numberValue: dateToSerial(v, tz) }; cd.effectiveFormat = { numberFormat: { type: 'DATE_TIME' } }; }
            else if (typeof v === 'number') cd.effectiveValue = { numberValue: v };
            else if (typeof v === 'boolean') cd.effectiveValue = { boolValue: v };
            else if (v !== '' && v != null) cd.effectiveValue = { stringValue: String(v) };
            if (x.f) cd.userEnteredValue = { formulaValue: x.f };
            cd.formattedValue = x.d !== undefined && x.d !== null ? String(x.d) : v === '' || v == null ? '' : display(v);   // what Sheets shows, when the book knows it
          }
          values.push(cd);
        }
        rowData.push({ values });
      }
      return { properties: { title: s.name, sheetId: s.sheetId !== undefined ? s.sheetId : 1000 + k, hidden: !!s.hidden, gridProperties: { rowCount: Math.max(s.maxR || 1000, lr), columnCount: Math.max(s.maxC || 26, lc) } },
        data: [{ startRow: 0, startColumn: 0, rowData }] };
    });
    return { spreadsheetId: opts.id || 'made-up-hub', properties: { title: bk.name || 'Teacher Hub', timeZone: tz }, sheets };
  }

  /** The fields to ask Google for: enough to read cells the way Apps Script does, and nothing else. */
  const FIELDS = 'spreadsheetId,properties(title,timeZone),namedRanges(name,range),sheets(properties(title,sheetId,hidden,gridProperties(rowCount,columnCount,frozenRowCount,frozenColumnCount)),' +
    'data(startRow,startColumn,rowData(values(effectiveValue,formattedValue,userEnteredValue/formulaValue,effectiveFormat/numberFormat/type))))';

  TK.grid = { toBook, merge, fromBook, named, serialToDate, dateToSerial, FIELDS };
})(typeof self !== 'undefined' ? self : globalThis);
