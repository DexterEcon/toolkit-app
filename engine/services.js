// Toolkit App · engine/services.js
// The Apps Script services a tool's code expects (SpreadsheetApp, Utilities, PropertiesService…), answered on
// this computer from the in-memory copy (engine/sheets.js). Anything that would reach outside the copy (another
// file, Drive, mail, the web) isn't done here: it's noted and stopped, so a read-only run can't change anything.
// 0.5: the Hub's windows (HtmlService dialogs and sidebars), its questions (ui.alert with Yes/No, ui.prompt) and its
// menu are kept for the app to show: a window's page is handed to the app as it is; a question stops the action
// (it's undone on the copy) until the app has your answer, then the action runs again with it.
(function (G) {
  'use strict';
  const TK = G.TK = G.TK || {};
  const S = () => TK.sheets;

  // MD5, as Utilities.computeDigest gives it (signed bytes)
  function md5Bytes(bytes) {
    const K = [], R = [7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
      4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21];
    for (let i = 0; i < 64; i++) K[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 4294967296) >>> 0;
    const len = bytes.length, nBlocks = ((len + 8) >> 6) + 1, w = new Uint32Array(nBlocks * 16);
    for (let i = 0; i < len; i++) w[i >> 2] |= bytes[i] << ((i % 4) * 8);
    w[len >> 2] |= 0x80 << ((len % 4) * 8);
    w[nBlocks * 16 - 2] = (len * 8) >>> 0; w[nBlocks * 16 - 1] = Math.floor(len / 536870912) >>> 0;
    let a0 = 0x67452301, b0 = 0xefcdab89, c0 = 0x98badcfe, d0 = 0x10325476;
    for (let b = 0; b < nBlocks; b++) {
      let A = a0, B = b0, C = c0, D = d0;
      for (let i = 0; i < 64; i++) {
        let F, g;
        if (i < 16) { F = (B & C) | (~B & D); g = i; } else if (i < 32) { F = (D & B) | (~D & C); g = (5 * i + 1) % 16; }
        else if (i < 48) { F = B ^ C ^ D; g = (3 * i + 5) % 16; } else { F = C ^ (B | ~D); g = (7 * i) % 16; }
        F = (F + A + K[i] + w[b * 16 + g]) >>> 0; A = D; D = C; C = B; B = (B + ((F << R[i]) | (F >>> (32 - R[i])))) >>> 0;
      }
      a0 = (a0 + A) >>> 0; b0 = (b0 + B) >>> 0; c0 = (c0 + C) >>> 0; d0 = (d0 + D) >>> 0;
    }
    const out = []; [a0, b0, c0, d0].forEach(v => { for (let i = 0; i < 4; i++) out.push((v >>> (i * 8)) & 255); });
    return out.map(x => x > 127 ? x - 256 : x);
  }
  const utf8 = s => (typeof TextEncoder !== 'undefined' ? Array.from(new TextEncoder().encode(String(s))) : Array.from(unescape(encodeURIComponent(String(s)))).map(c => c.charCodeAt(0)));
  const b64 = bytes => { let s = ''; bytes.forEach(b => { s += String.fromCharCode(b & 255); }); return typeof btoa !== 'undefined' ? btoa(s) : G.Buffer.from(s, 'binary').toString('base64'); };
  const unb64 = str => { const s = typeof atob !== 'undefined' ? atob(String(str).replace(/-/g, '+').replace(/_/g, '/')) : G.Buffer.from(String(str), 'base64').toString('binary'); return Array.from(s).map(c => { const n = c.charCodeAt(0); return n > 127 ? n - 256 : n; }); };
  function parseCsv(text, delim) {
    const d = delim || ',', rows = []; let row = [], cur = '', q = false; const t = String(text);
    for (let i = 0; i < t.length; i++) {
      const ch = t[i];
      if (q) { if (ch === '"') { if (t[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += ch; }
      else if (ch === '"') q = true; else if (ch === d) { row.push(cur); cur = ''; }
      else if (ch === '\n' || ch === '\r') { if (ch === '\r' && t[i + 1] === '\n') i++; row.push(cur); rows.push(row); row = []; cur = ''; }
      else cur += ch;
    }
    if (cur !== '' || row.length) { row.push(cur); rows.push(row); }
    return rows;
  }

  function store() {
    const m = {};
    return { getProperty: k => (k in m ? m[k] : null), setProperty(k, v) { m[k] = String(v); return this; }, deleteProperty(k) { delete m[k]; return this; },
      getProperties: () => Object.assign({}, m), setProperties(o, del) { if (del) for (const k in m) delete m[k]; for (const k in o) m[k] = String(o[k]); return this; },
      getKeys: () => Object.keys(m), deleteAllProperties() { for (const k in m) delete m[k]; return this; } };
  }
  function cache() {
    const m = {};
    return { get: k => (k in m ? m[k] : null), put(k, v) { m[k] = String(v); }, remove(k) { delete m[k]; }, getAll: ks => { const o = {}; ks.forEach(k => { if (k in m) o[k] = m[k]; }); return o; },
      putAll(o) { for (const k in o) m[k] = String(o[k]); }, removeAll(ks) { ks.forEach(k => { delete m[k]; }); } };
  }

  /**
   * Puts the Apps Script services on G for one run on `book`.
   *   o.tz: the spreadsheet's time zone · o.email: who is running it · o.docProps: the tool's document properties, if read
   * Returns what the run noted: { logs, outside (calls that would leave the copy), alerts }.
   */
  const BUTTONSETS = { OK: 'OK', OK_CANCEL: 'OK_CANCEL', YES_NO: 'YES_NO', YES_NO_CANCEL: 'YES_NO_CANCEL' };
  /** What your Hub showed or asked during one action (the app shows it): windows, messages, toasts, questions. */
  function newHost() { return { dialogs: [], alerts: [], toasts: [], answers: [], asked: null, menus: [], active: true, prints: [] }; }   // 0.6: prints, the pages a PDF would have been made from
  function asking(host, q) {
    host.asked = host.asked || q;
    const e = new Error('Your Hub is asking: ' + (q.title ? q.title + ' · ' : '') + q.text);
    e.tkAsk = host.asked;
    throw e;
  }
  /** ui.alert's three forms: (message), (message, buttons), (title, message, buttons). */
  function alertArgs(a, b, c) {
    if (b === undefined) return { title: '', text: String(a), buttons: 'OK' };
    if (BUTTONSETS[b] && c === undefined) return { title: '', text: String(a), buttons: b };
    return { title: String(a), text: String(b), buttons: BUTTONSETS[c] ? c : 'OK' };
  }

  // ---------------------------------------------------------------------------------------------- HtmlService
  const escHtml = v => String(v === null || v === undefined ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  function htmlOutput(content) {
    const st = { html: String(content === undefined || content === null ? '' : content), title: '', w: 0, h: 0 };
    const o = {
      getContent: () => st.html, setContent(h) { st.html = String(h); return o; }, append(h) { st.html += String(h); return o; }, appendUntrusted(h) { st.html += escHtml(h); return o; },
      clear() { st.html = ''; return o; }, setTitle(t) { st.title = String(t); return o; }, getTitle: () => st.title,
      setWidth(w) { st.w = Number(w) || 0; return o; }, setHeight(h) { st.h = Number(h) || 0; return o; }, getWidth: () => st.w, getHeight: () => st.h,
      setSandboxMode() { return o; }, setXFrameOptionsMode() { return o; }, addMetaTag() { return o; }, setFaviconUrl() { return o; }, getAs() { return G.Utilities.newBlob(st.html, 'text/html'); },
      getBlob() { return o.getAs(); }, asTemplate() { return template(st.html); }, _st: st
    };
    return o;
  }
  /** A template's scriptlets (<?= ?>, <?!= ?>, <? ?>), worked out with the template's own fields, as HtmlService does. */
  function template(text) {
    const t = {};
    Object.defineProperty(t, 'evaluate', { enumerable: false, value: () => {
      const parts = String(text).split(/(<\?!?=?[\s\S]*?\?>)/);
      let code = 'var __o=[];with(__t){';
      parts.forEach(p => {
        const m = /^<\?(!=|=)?([\s\S]*?)\?>$/.exec(p);
        if (!m) { if (p) code += '__o.push(' + JSON.stringify(p) + ');'; return; }
        if (m[1] === '=') code += '__o.push(__esc(' + m[2] + '));';
        else if (m[1] === '!=') code += '__o.push(String(' + m[2] + '));';
        else code += m[2] + '\n';
      });
      code += '}return __o.join("");';
      return htmlOutput(new Function('__t', '__esc', code)(t, escHtml));   // eslint-disable-line no-new-func
    } });
    Object.defineProperty(t, 'getRawContent', { enumerable: false, value: () => String(text) });
    return t;
  }

  function install(book, o) {
    o = o || {};
    const note = { logs: [], outside: [], alerts: [], host: newHost() };
    const where = o.where || 'your Hub';   // 0.9: or your Lesson Planner
    const outside = name => function () { note.outside.push(name); throw new Error(name + ' isn\'t available in the Toolkit App yet: use it in ' + where + ' in Sheets.'); };
    // 0.9: another of your sheets this tool opens, when the app has a copy of what it reads there (the Lesson Planner reads
    // your Teacher Hub's School Calendar for the A/B days): that copy, read-only (nothing done to it is ever sent)
    const others = o.others || {};
    const other = (what, how) => function (x) {
      const m = String(x || '').match(/[-\w]{25,}/), id = m ? m[0] : String(x || '');
      if (others[id]) return others[id];
      return outside(what)();
    };
    const deep = S().deep;
    const H = () => note.host;
    const ui = {
      // a message: kept for the app to show; a question (Yes/No, OK/Cancel): the answer the app got, or the action stops until it has one
      alert: (a, b, c) => {
        const q = alertArgs(a, b, c), h = H();
        if (h.asked) asking(h, h.asked);
        if (q.buttons === 'OK') { h.alerts.push((q.title ? q.title + ': ' : '') + q.text); note.alerts.push(String(q.text).slice(0, 300)); return 'OK'; }
        if (h.answers.length) return String(h.answers.shift().button || 'CANCEL');
        return asking(h, Object.assign({ kind: 'alert' }, q));
      },
      prompt: (a, b, c) => {
        const q = alertArgs(a, b, c), h = H();
        if (h.asked) asking(h, h.asked);
        if (h.answers.length) { const x = h.answers.shift(); return { getSelectedButton: () => String(x.button || 'CANCEL'), getResponseText: () => String(x.text || '') }; }
        return asking(h, Object.assign({ kind: 'prompt' }, q, { buttons: q.buttons === 'OK' && b === undefined ? 'OK' : q.buttons }));
      },
      showModalDialog: (out, title) => { H().dialogs.push({ kind: 'modal', title: String(title || (out && out.getTitle && out.getTitle()) || ''), html: out.getContent(), w: out.getWidth ? out.getWidth() : 0, h: out.getHeight ? out.getHeight() : 0 }); },
      showModelessDialog: (out, title) => { H().dialogs.push({ kind: 'modal', title: String(title || (out && out.getTitle && out.getTitle()) || ''), html: out.getContent(), w: out.getWidth ? out.getWidth() : 0, h: out.getHeight ? out.getHeight() : 0 }); },
      showSidebar: out => { H().dialogs.push({ kind: 'sidebar', title: String(out && out.getTitle && out.getTitle() || ''), html: out.getContent(), w: 300, h: 0 }); },
      // the Hub's menu, kept as a list (the app shows it as its Hub menu)
      createMenu(name) {
        const items = [], m = { addItem: (label, fn) => { items.push({ label: String(label), fn: String(fn) }); return m; }, addSeparator: () => { items.push({ sep: true }); return m; },
          addSubMenu: sub => { items.push({ sub: sub._menu }); return m; }, addToUi: () => { H().menus.push(m._menu); return m; }, _menu: { name: String(name), items } };
        return m;
      },
      createAddonMenu() { return this.createMenu('Add-on'); },
      ButtonSet: BUTTONSETS, Button: { OK: 'OK', CANCEL: 'CANCEL', YES: 'YES', NO: 'NO', CLOSE: 'CLOSE' }
    };
    book.toast = (m, t) => { H().toasts.push((t ? String(t) + ': ' : '') + String(m)); };
    const props = { doc: store(), script: store(), user: store() };
    if (o.docProps) props.doc.setProperties(o.docProps);
    const tz = o.tz || book.tz || 'America/Detroit';
    G.SpreadsheetApp = {
      getActive: () => book, getActiveSpreadsheet: () => book, getUi: () => ui, flush() {},
      getActiveSheet: () => book.getActiveSheet(), getActiveRange: () => book.getActiveRange(), getSelection: () => book.getSelection(), getCurrentCell: () => book.getActiveRange().getCell(1, 1),
      setActiveRange: r => book.setActiveRange(r), setActiveSheet: sh => book.setActiveSheet(sh),
      newDataValidation: S().dvBuilder, newConditionalFormatRule: S().cfBuilder, newRichTextValue: S().richBuilder, newTextStyle: S().textStyle,
      newFilterCriteria: () => deep('filter'), newColor: () => deep('color'),
      newCellImage: () => { const im = { image: true, url: '', alt: '' }; const b = { setSourceUrl: u => { im.url = String(u); return b; }, setAltTextTitle: t => { im.alt = String(t); return b; }, setAltTextDescription: () => b, build: () => Object.assign({ toBuilder: () => b, getUrl: () => im.url, getContentUrl: () => im.url, getAltTextTitle: () => im.alt, getAltTextDescription: () => '', toString: () => '' }, im) }; return b; },
      WrapStrategy: S().WrapStrategy, BorderStyle: S().BorderStyle, BandingTheme: S().BandingTheme,
      ProtectionType: { SHEET: 'SHEET', RANGE: 'RANGE' }, Dimension: { ROWS: 'ROWS', COLUMNS: 'COLUMNS' }, CopyPasteType: { PASTE_FORMAT: 'PASTE_FORMAT', PASTE_VALUES: 'PASTE_VALUES', PASTE_NORMAL: 'PASTE_NORMAL' },
      DataValidationCriteria: { VALUE_IN_LIST: 'VALUE_IN_LIST', VALUE_IN_RANGE: 'VALUE_IN_RANGE', CHECKBOX: 'CHECKBOX', DATE_IS_VALID_DATE: 'DATE_IS_VALID_DATE' },
      ColorType: { RGB: 'RGB', THEME: 'THEME' }, Direction: { UP: 'UP', DOWN: 'DOWN', PREVIOUS: 'PREVIOUS', NEXT: 'NEXT' },
      openById: other('Opening another file'), openByUrl: other('Opening another file'), open: outside('Opening another file'), create: outside('Making a new file')
    };
    G.Utilities = {
      formatDate: (d, z, p) => S().formatDate(d, z, p), sleep() {}, getUuid: () => (G.crypto && G.crypto.randomUUID ? G.crypto.randomUUID() : 'u' + Math.random().toString(36).slice(2)),
      computeDigest: (alg, v) => md5Bytes(Array.isArray(v) ? v.map(b => b & 255) : utf8(v)), DigestAlgorithm: { MD5: 'MD5', SHA_1: 'SHA_1', SHA_256: 'SHA_256' }, Charset: { UTF_8: 'UTF_8', US_ASCII: 'US_ASCII' },
      base64Encode: v => b64(Array.isArray(v) ? v : utf8(v)), base64EncodeWebSafe: v => b64(Array.isArray(v) ? v : utf8(v)).replace(/\+/g, '-').replace(/\//g, '_'),
      base64Decode: s => unb64(s), base64DecodeWebSafe: s => unb64(s),
      newBlob: (data, mime, name) => { const bytes = Array.isArray(data) ? data : utf8(data == null ? '' : data); const bl = { getBytes: () => bytes.slice(), getDataAsString: () => (typeof TextDecoder !== 'undefined' ? new TextDecoder().decode(new Uint8Array(bytes.map(b => b & 255))) : String(data)), getContentType: () => mime || 'text/plain', setName(n) { name = n; return bl; }, getName: () => name || '', setContentType(m) { mime = m; return bl; }, copyBlob: () => bl, getAs: outside('Making a PDF or a picture from a file') }; return bl; },
      parseCsv, formatString: (f, ...a) => String(f).replace(/%s/g, () => a.shift()), jsonStringify: JSON.stringify, jsonParse: JSON.parse,
      zip: outside('Making a zip file'), unzip: outside('Opening a zip file')
    };
    // 1.2: what a sheet keeps for you alone (Canvas's key, its course settings) is never on this Mac: asked for, the
    // action is done in the sheet itself, where your helper keeps it
    const yours = new Proxy({}, { get: (t, k) => typeof k === 'string' && k !== 'then' && k !== 'toJSON' ? outside('Your own saved settings (Canvas’s key)') : undefined });
    G.PropertiesService = { getDocumentProperties: () => props.doc, getScriptProperties: () => props.script, getUserProperties: () => yours };
    const c = cache();
    G.CacheService = { getScriptCache: () => c, getDocumentCache: () => c, getUserCache: () => c };
    const lock = { tryLock: () => true, waitLock() {}, releaseLock() {}, hasLock: () => true };
    G.LockService = { getDocumentLock: () => lock, getScriptLock: () => lock, getUserLock: () => lock };
    const trig = () => { const t = new Proxy({}, { get: (x, k) => k === 'create' ? () => ({ getHandlerFunction: () => '', getUniqueId: () => 't1' }) : () => t }); return t; };
    G.ScriptApp = { getProjectTriggers: () => [], getUserTriggers: () => [], newTrigger: trig, deleteTrigger() {}, getScriptId: () => 'toolkit-app', getOAuthToken: () => '',
      getService: () => ({ getUrl: () => '', isEnabled: () => false }), AuthMode: { FULL: 'FULL', LIMITED: 'LIMITED', NONE: 'NONE' },
      getAuthorizationInfo: () => ({ getAuthorizationStatus: () => 'NOT_REQUIRED', getAuthorizationUrl: () => '' }), AuthorizationStatus: { REQUIRED: 'REQUIRED', NOT_REQUIRED: 'NOT_REQUIRED' },
      EventType: {}, TriggerSource: {}, WeekDay: { MONDAY: 'MONDAY', TUESDAY: 'TUESDAY', WEDNESDAY: 'WEDNESDAY', THURSDAY: 'THURSDAY', FRIDAY: 'FRIDAY', SATURDAY: 'SATURDAY', SUNDAY: 'SUNDAY' } };
    const me = { getEmail: () => o.email || '' };
    G.Session = { getScriptTimeZone: () => tz, getActiveUser: () => me, getEffectiveUser: () => me, getTemporaryActiveUserKey: () => 'toolkit-app', getActiveUserLocale: () => 'en' };
    const away = name => new Proxy({}, { get: (t, k) => typeof k === 'string' && k !== 'then' ? outside(name + '.' + k) : undefined });
    G.UrlFetchApp = away('Reaching the web (UrlFetchApp)'); G.DriveApp = away('Google Drive (DriveApp)'); G.MailApp = away('Sending email (MailApp)'); G.GmailApp = away('Gmail (GmailApp)');
    G.CalendarApp = away('Google Calendar'); G.DocumentApp = away('Google Docs'); G.SlidesApp = away('Google Slides'); G.FormApp = away('Google Forms');
    ['ContentService', 'XmlService'].forEach(n => { G[n] = deep(n); });
    // 1.2: Google's own services (Tasks, the Sheets and Drive APIs, Gmail, People, Admin) answer only on Google: here,
    // whatever is asked of them stops the action at once (it's then done in the sheet itself, by your helper). Before
    // 1.2 they were do-nothing stand-ins, and a loop waiting on one (Sync my To-Do with Google Tasks) never ended.
    const far = (name, path) => new Proxy(function () {}, {
      get: (t, k) => typeof k === 'string' && k !== 'then' && k !== 'toJSON' ? far(name, path + '.' + k) : undefined,
      apply: () => outside(name + ' (' + path + ')')()
    });
    [['Tasks', 'Google Tasks'], ['Sheets', 'The Sheets API'], ['Drive', 'The Drive API'], ['Gmail', 'Gmail'], ['People', 'Google Contacts'], ['AdminDirectory', 'Google Admin']]
      .forEach(([n, words]) => { G[n] = far(words, n); });
    // 1.2: Google's file kinds, as Apps Script names them (a tool reads them before it reaches Drive)
    G.MimeType = { PDF: 'application/pdf', CSV: 'text/csv', PLAIN_TEXT: 'text/plain', HTML: 'text/html', JSON: 'application/json', ZIP: 'application/zip',
      JPEG: 'image/jpeg', PNG: 'image/png', GIF: 'image/gif', SVG: 'image/svg+xml', FOLDER: 'application/vnd.google-apps.folder',
      GOOGLE_DOCS: 'application/vnd.google-apps.document', GOOGLE_SHEETS: 'application/vnd.google-apps.spreadsheet', GOOGLE_SLIDES: 'application/vnd.google-apps.presentation',
      GOOGLE_FORMS: 'application/vnd.google-apps.form', GOOGLE_DRAWINGS: 'application/vnd.google-apps.drawing', SHORTCUT: 'application/vnd.google-apps.shortcut',
      MICROSOFT_WORD: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', MICROSOFT_EXCEL: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      MICROSOFT_POWERPOINT: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', MICROSOFT_WORD_LEGACY: 'application/msword',
      MICROSOFT_EXCEL_LEGACY: 'application/vnd.ms-excel', MICROSOFT_POWERPOINT_LEGACY: 'application/vnd.ms-powerpoint', OPENDOCUMENT_TEXT: 'application/vnd.oasis.opendocument.text' };
    G.HtmlService = { createHtmlOutput: h => htmlOutput(h), createTemplate: t => template(t),
      createHtmlOutputFromFile: outside('HtmlService files'), createTemplateFromFile: outside('HtmlService files'),
      SandboxMode: { IFRAME: 'IFRAME', NATIVE: 'NATIVE', EMULATED: 'EMULATED' }, XFrameOptionsMode: { ALLOWALL: 'ALLOWALL', DEFAULT: 'DEFAULT' } };
    G.Charts = charts();   // 0.4: a chart the tool draws is kept as what it shows (the app draws it), never sent anywhere
    const log = (...a) => { if (note.logs.length < 200) note.logs.push(a.map(x => x instanceof Error ? x.message : typeof x === 'object' ? JSON.stringify(x) : String(x)).join(' ').slice(0, 400)); };
    G.Logger = { log, clear() {}, getLog: () => note.logs.join('\n') };
    G.console = { log, info: log, warn: log, error: log, time() {}, timeEnd() {} };
    return note;
  }

  /**
   * 0.4: Charts, kept as data. A chart the tool builds (Charts.newLineChart()…build()) gives, from getAs(), "picture"
   * bytes that are really the chart's data and options (TKCHART:{json}); the tool puts them in a cell as usual, and
   * the app draws the chart from them.
   */
  function charts() {
    const kinds = { newLineChart: 'line', newColumnChart: 'column', newBarChart: 'bar', newAreaChart: 'area', newPieChart: 'pie', newScatterChart: 'scatter' };
    const C = {
      ColumnType: { NUMBER: 'number', STRING: 'string', DATE: 'date' }, Position: { TOP: 'top', BOTTOM: 'bottom', RIGHT: 'right', NONE: 'none' },
      ChartType: { LINE: 'line', COLUMN: 'column', BAR: 'bar', AREA: 'area', PIE: 'pie' }, CurveStyle: { NORMAL: 'normal', SMOOTH: 'smooth' }, PointStyle: { NONE: 'none', MEDIUM: 'medium' },
      newDataTable() {
        const t = { cols: [], rows: [] };
        const o = { addColumn: (type, label) => { t.cols.push({ type, label: String(label) }); return o; }, addRow: r => { t.rows.push(r.map(v => v instanceof Date ? v.getTime() : v)); return o; }, build: () => ({ table: t }) };
        return o;
      }
    };
    Object.keys(kinds).forEach(k => {
      C[k] = () => {
        const sp = { kind: kinds[k], options: {} };
        const o = new Proxy({}, { get: (x, m) => {
          if (m === 'build') return () => ({ getAs: () => { const bytes = utf8('TKCHART:' + JSON.stringify(sp)); return { getBytes: () => bytes.slice(), getContentType: () => 'image/png', setName() { return this; } }; }, getBlob() { return this.getAs(); } });
          if (m === 'setDataTable') return t => { sp.table = t && t.table ? t.table : t; return o; };
          if (m === 'setDimensions') return (w, h) => { sp.w = w; sp.h = h; return o; };
          if (m === 'setTitle') return t => { sp.title = String(t); return o; };
          if (m === 'setColors') return c => { sp.colors = c.slice(); return o; };
          if (m === 'setRange') return (a, b) => { sp.range = [a, b]; return o; };
          if (m === 'setLegendPosition') return p => { sp.legend = p; return o; };
          if (m === 'setStacked') return () => { sp.stacked = true; return o; };
          if (m === 'setOption') return (k2, v) => { sp.options[k2] = v; return o; };
          if (m === 'setXAxisTitle' || m === 'setYAxisTitle') return t => { sp.options[m] = t; return o; };
          return () => o;
        } });
        return o;
      };
    });
    return C;
  }

  TK.services = { install, md5Bytes, parseCsv, newHost, htmlOutput, template };
})(typeof self !== 'undefined' ? self : globalThis);
