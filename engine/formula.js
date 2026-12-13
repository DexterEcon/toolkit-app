// Toolkit App · engine/formula.js
// Works out Google Sheets formulas on the in-memory copy, the way Sheets does, so the views a tool draws with
// formulas (the Teacher Hub's Student Overview and Dashboard) can be shown on this computer for any student.
// Covers the functions the Toolkit's tools write (LET, LAMBDA/MAP, FILTER, SORT, UNIQUE, XLOOKUP, COUNTIFS, TEXT,
// REGEX…, array literals, open ranges, named ranges, INDIRECT) with Sheets' rules for arrays, blanks, text and dates.
// A function it doesn't know comes back as #NAME? and is listed, so a gap shows up instead of a wrong answer.
// Runs in the app's worker and in Node for the tests. No network, no storage.
(function (G) {
  'use strict';
  const TK = G.TK = G.TK || {};
  const DAY = 86400000, EPOCH = 25569;

  // ---------------------------------------------------------------------------------------------- values
  class Err { constructor(code, msg) { this.code = code; this.msg = msg || ''; } toString() { return this.code; } }
  /** A date or time as Sheets keeps it (a serial number) that Sheets would also show as one: k = 'd', 't' or 'dt'. */
  class SD { constructor(n, k) { this.n = n; this.k = k || 'd'; } valueOf() { return this.n; } }
  /** HYPERLINK's result: shows text, opens url. */
  class HL { constructor(text, url) { this.text = text; this.url = url; } toString() { return this.text; } }
  class Arr { constructor(d) { this.d = d; this.r = d.length; this.c = d.length ? d[0].length : 0; } }
  class Ref { constructor(sh, r1, c1, r2, c2) { this.sh = sh; this.r1 = r1; this.c1 = c1; this.r2 = r2; this.c2 = c2; } get r() { return this.r2 - this.r1 + 1; } get c() { return this.c2 - this.c1 + 1; } }
  class Fn { constructor(params, body, scope) { this.params = params; this.body = body; this.scope = scope; } }

  const isE = v => v instanceof Err;
  const isM = v => v instanceof Arr || v instanceof Ref;          // more than a single value (maybe)
  const isNum = v => typeof v === 'number' || v instanceof SD;
  const isStr = v => typeof v === 'string' || v instanceof HL;
  const E = (code, msg) => new Err(code, msg);
  const NA = msg => E('#N/A', msg);
  const VAL = msg => E('#VALUE!', msg);

  // ---------------------------------------------------------------------------------------------- coercion
  const NUMRE = /^[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?$/;
  function numFromText(t) {
    let s = String(t).trim();
    if (s === '') return 0;
    let pct = false;
    if (/%$/.test(s)) { pct = true; s = s.slice(0, -1).trim(); }
    s = s.replace(/^\$/, '').replace(/^([+-])\$/, '$1');
    if (/^[+-]?\d{1,3}(,\d{3})+(\.\d*)?$/.test(s)) s = s.replace(/,/g, '');
    if (NUMRE.test(s)) return pct ? Number(s) / 100 : Number(s);
    const d = dateFromText(String(t).trim());
    if (d !== null) return d;
    return null;
  }
  /** "12/3/2026", "12/3/2026 8:30 AM", "8:30", "8:30:15 PM", "2026-12-03" → a serial number; null if it isn't one. */
  function dateFromText(s) {
    let m = /^(\d{1,2})\/(\d{1,2})\/(\d{2,4})(?:\s+(.+))?$/.exec(s), day = null, rest = '';
    if (m) { let y = +m[3]; if (y < 100) y += y < 30 ? 2000 : 1900; day = serialOf(y, +m[1], +m[2]); rest = m[4] || ''; }
    else if ((m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T](.+))?$/.exec(s))) { day = serialOf(+m[1], +m[2], +m[3]); rest = m[4] || ''; }
    else rest = s;
    if (day !== null && isNaN(day)) return null;
    if (!rest) return day;
    const t = /^(\d{1,2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?\s*([AaPp][Mm])?$/.exec(rest.trim());
    if (!t) return null;
    let h = +t[1]; const mi = +t[2], se = +(t[3] || 0);
    if (t[4]) { const pm = /p/i.test(t[4]); if (h === 12) h = pm ? 12 : 0; else if (pm) h += 12; }
    if (h > 23 && !t[4] && day === null) { /* elapsed hours are fine */ } else if (h > 23 || mi > 59 || se > 59) return null;
    return (day || 0) + (h * 3600 + mi * 60 + se) / 86400;
  }
  function serialOf(y, mo, d) {   // days since 12/30/1899 (month and day may overflow, as DATE() allows)
    return Math.round((Date.UTC(y, mo - 1, d) - Date.UTC(1899, 11, 30)) / DAY);
  }
  function partsOf(serial) {     // a serial → wall-clock parts
    let days = Math.floor(serial), secs = Math.round((serial - days) * 86400 * 1000) / 1000;
    if (secs >= 86400) { days += 1; secs -= 86400; }
    const dt = new Date(Date.UTC(1899, 11, 30) + days * DAY);
    const whole = Math.floor(secs + 1e-6);
    return { y: dt.getUTCFullYear(), mo: dt.getUTCMonth() + 1, d: dt.getUTCDate(), wd: dt.getUTCDay(), h: Math.floor(whole / 3600), mi: Math.floor(whole / 60) % 60, s: whole % 60, ms: secs - whole, days, secs };
  }
  const isImg = v => !!v && typeof v === 'object' && v.image === true;   // 1.0: a picture in a cell (it passes through lookups; as text it's empty)
  function num(v) {
    if (typeof v === 'number') return v;
    if (isImg(v)) return 0;
    if (v instanceof SD) return v.n;
    if (v === null || v === undefined) return 0;
    if (typeof v === 'boolean') return v ? 1 : 0;
    if (v instanceof Err) return v;
    const t = v instanceof HL ? v.text : String(v);
    const n = numFromText(t);
    return n === null ? VAL('Function expects number values. But \'' + t.slice(0, 40) + '\' is a text and cannot be coerced to a number.') : n;
  }
  function fmtGeneral(n) {
    if (!isFinite(n)) return n > 0 ? 'Infinity' : '-Infinity';
    if (Number.isInteger(n) && Math.abs(n) < 1e15) return String(n);
    const s = parseFloat(n.toPrecision(15));
    const a = Math.abs(s);
    if (a !== 0 && (a < 1e-9 || a >= 1e15)) return s.toExponential().replace(/e\+?/, 'E').replace(/E(-?)(\d)$/, 'E$10$2').replace(/^(-?\d)E/, '$1E');
    return String(s);
  }
  function str(v) {
    if (typeof v === 'string') return v;
    if (isImg(v)) return '';
    if (v === null || v === undefined) return '';
    if (typeof v === 'number') return fmtGeneral(v);
    if (v instanceof SD) return fmtGeneral(v.n);
    if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
    if (v instanceof HL) return v.text;
    if (v instanceof Err) return v;
    return String(v);
  }
  /** IF and FILTER: TRUE/FALSE, numbers (0 is false), blank is false. strict: text other than TRUE/FALSE is #VALUE! */
  function bool(v, strict) {
    if (typeof v === 'boolean') return v;
    if (v === null || v === undefined) return false;
    if (typeof v === 'number') return v !== 0;
    if (v instanceof SD) return v.n !== 0;
    if (v instanceof Err) return v;
    const t = str(v).trim().toUpperCase();
    if (t === 'TRUE') return true; if (t === 'FALSE') return false;
    if (t === '') return false;
    return strict ? VAL('Function expects boolean values. But \'' + str(v).slice(0, 40) + '\' is a text and cannot be coerced to a boolean.') : false;
  }
  const rank = v => v === null || v === undefined ? -1 : isNum(v) ? 0 : isStr(v) ? 1 : typeof v === 'boolean' ? 2 : 3;
  const blankLike = v => isNum(v) ? 0 : isStr(v) ? '' : typeof v === 'boolean' ? false : 0;
  const lower = s => String(s).toLowerCase();
  function near(x, y) { return x === y || Math.abs(x - y) <= 1e-12 * Math.max(1, Math.abs(x), Math.abs(y)); }
  /** Sheets' order for comparisons: numbers (and dates) < text < TRUE/FALSE; blank counts as 0, "" or FALSE; text ignores case. */
  function compare(a, b) {
    if ((a === null || a === undefined) && (b === null || b === undefined)) return 0;
    if (a === null || a === undefined) a = blankLike(b);
    if (b === null || b === undefined) b = blankLike(a);
    const ta = rank(a), tb = rank(b);
    if (ta !== tb) return ta < tb ? -1 : 1;
    if (ta === 0) { const x = +a, y = +b; return near(x, y) ? 0 : x < y ? -1 : 1; }
    if (ta === 1) { const x = lower(str(a)), y = lower(str(b)); return x === y ? 0 : x < y ? -1 : 1; }
    return a === b ? 0 : a ? 1 : -1;
  }

  // ---------------------------------------------------------------------------------------------- arrays
  const A1COL = s => { let n = 0; for (const ch of s.toUpperCase()) n = n * 26 + ch.charCodeAt(0) - 64; return n; };
  const COLA1 = n => { let s = ''; while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = (n - m - 1) / 26; } return s; };
  const a1Of = (r, c) => COLA1(c) + r;
  function grid(r, c, fill) { const d = new Array(r); for (let i = 0; i < r; i++) { d[i] = new Array(c).fill(fill === undefined ? null : fill); } return d; }

  /** A reference or array → an Arr of values; a single value → a 1×1 Arr. */
  function arr(x, env) {
    if (x instanceof Arr) return x;
    if (x instanceof Ref) return readRef(x, env);
    return new Arr([[x === undefined ? null : x]]);
  }
  /** A single value: a reference or array gives its top-left value. */
  function one(x, env) {
    if (x instanceof Ref) { if (x.r === 1 && x.c === 1) return readRef(x, env).d[0][0]; return readRef(new Ref(x.sh, x.r1, x.c1, x.r1, x.c1), env).d[0][0]; }
    if (x instanceof Arr) return x.r && x.c ? x.d[0][0] : null;
    return x === undefined ? null : x;
  }
  /** An Arr that is 1×1 → its value (what a cell shows). */
  const unbox = x => x instanceof Arr && x.r === 1 && x.c === 1 ? x.d[0][0] : x;
  function flat(x, env) { if (!isM(x)) return [x]; const a = arr(x, env), out = []; for (const row of a.d) for (const v of row) out.push(v); return out; }

  // ---------------------------------------------------------------------------------------------- the copy's cells
  function dateToSerial(d, tz) {
    const t = d.getTime(), wall = t + TK.sheets.tzOffset(tz, t) * 60000;
    return wall / DAY + EPOCH;
  }
  const KIND = { DATE: 'd', TIME: 't', DATE_TIME: 'dt' };
  function cellValue(x, tz) {
    if (!x) return null;
    if (x.rv !== undefined) return x.rv;
    if (x.err) return E(x.err, 'from your sheet');
    const v = x.v;
    if (v === '' || v === null || v === undefined) return x.f ? '' : null;
    if (TK.sheets.isDate(v)) { const n = dateToSerial(v, tz); return new SD(n, KIND[x.nt] || (n % 1 ? (n < 1 ? 't' : 'dt') : 'd')); }
    return v;
  }
  function readRef(ref, env) {
    const sh = ref.sh;
    if (env && env.run && env.run.target === sh) env.run.before(ref, env);
    const key = env && env.run && env.run.target !== sh ? sh.sheetId + '|' + ref.r1 + '|' + ref.c1 + '|' + ref.r2 + '|' + ref.c2 : null;
    if (key && env.run.cache.has(key)) return env.run.cache.get(key);
    const tz = sh.book.tz, d = new Array(ref.r);
    for (let i = 0; i < ref.r; i++) {
      const row = new Array(ref.c);
      for (let j = 0; j < ref.c; j++) row[j] = cellValue(sh.peek(ref.r1 + i, ref.c1 + j), tz);
      d[i] = row;
    }
    const out = new Arr(d);
    if (key) env.run.cache.set(key, out);
    return out;
  }

  // ---------------------------------------------------------------------------------------------- parsing
  const cache = new Map();
  class Bad extends Error {}
  function parse(src) {
    const hit = cache.get(src); if (hit) return hit;
    const s = String(src); let i = s[0] === '=' ? 1 : 0;
    const n = s.length;
    const ws = () => { while (i < n && (s[i] === ' ' || s[i] === '\n' || s[i] === '\r' || s[i] === '\t')) i++; };
    const fail = what => { throw new Bad('Formula parse error: ' + what + ' at ' + i + ' (' + s.slice(Math.max(0, i - 15), i) + '⟦' + s.slice(i, i + 15) + '⟧)'); };
    const expect = ch => { ws(); if (s[i] !== ch) fail('expected ' + ch); i++; };
    function expr() { return cmp(); }
    function cmp() {
      let a = cat();
      for (;;) { ws(); const two = s.slice(i, i + 2); const op = two === '<>' || two === '<=' || two === '>=' ? two : (s[i] === '=' || s[i] === '<' || s[i] === '>') ? s[i] : null; if (!op) return a; i += op.length; a = { t: 'bin', op, a, b: cat() }; }
    }
    function cat() { let a = add(); for (;;) { ws(); if (s[i] !== '&') return a; i++; a = { t: 'bin', op: '&', a, b: add() }; } }
    function add() { let a = mul(); for (;;) { ws(); const ch = s[i]; if (ch !== '+' && ch !== '-') return a; i++; a = { t: 'bin', op: ch, a, b: mul() }; } }
    function mul() { let a = pow(); for (;;) { ws(); const ch = s[i]; if (ch !== '*' && ch !== '/') return a; i++; a = { t: 'bin', op: ch, a, b: pow() }; } }
    function pow() { let a = unary(); for (;;) { ws(); if (s[i] !== '^') return a; i++; a = { t: 'bin', op: '^', a, b: unary() }; } }
    function unary() { ws(); if (s[i] === '-') { i++; return { t: 'neg', x: unary() }; } if (s[i] === '+') { i++; return unary(); } return post(); }
    function post() { let x = prim(); for (;;) { ws(); if (s[i] === '%') { i++; x = { t: 'pct', x }; continue; } return x; } }
    function refPart(rest, allowColOnly, allowRowOnly) {
      let m = /^(\$?)([A-Za-z]{1,3})(\$?)(\d+)/.exec(rest);
      if (m && !/[A-Za-z0-9_(.]/.test(rest[m[0].length] || '')) return { len: m[0].length, col: A1COL(m[2]), row: +m[4], ca: !!m[1], ra: !!m[3] };
      if (allowColOnly && (m = /^(\$?)([A-Za-z]{1,3})(?![A-Za-z0-9_(.!])/.exec(rest))) return { len: m[0].length, col: A1COL(m[2]), row: null, ca: !!m[1], ra: false };
      if (allowRowOnly && (m = /^(\$?)(\d+)(?![\d.])/.exec(rest))) return { len: m[0].length, col: null, row: +m[2], ca: false, ra: !!m[1] };
      return null;
    }
    function refAt(sheet) {
      const rest = s.slice(i, i + 48);
      let a = refPart(rest, false, false), colStart = false, rowStart = false;
      if (!a) {
        let m = /^(\$?)([A-Za-z]{1,3}):/.exec(rest);
        if (m) { a = { len: m[0].length - 1, col: A1COL(m[2]), row: null, ca: !!m[1], ra: false }; colStart = true; }
        else if ((m = /^(\$?)(\d+):/.exec(rest))) { a = { len: m[0].length - 1, col: null, row: +m[2], ca: false, ra: !!m[1] }; rowStart = true; }
      }
      if (!a) return null;
      i += a.len;
      let b = null;
      if (s[i] === ':') {
        const r2 = refPart(s.slice(i + 1, i + 48), !rowStart, !colStart);
        if (r2) { i += 1 + r2.len; b = r2; }
        else if (colStart || rowStart) fail('a range');
      } else if (colStart || rowStart) fail('a range');
      return { t: 'ref', sheet, a, b };
    }
    function prim() {
      ws();
      const ch = s[i];
      if (ch === undefined) fail('more formula');
      if (ch === '(') { i++; const x = expr(); expect(')'); return x; }
      if (ch === '"') {
        let out = ''; i++;
        for (;;) { const j = s.indexOf('"', i); if (j < 0) fail('a closing quote'); out += s.slice(i, j); i = j + 1; if (s[i] === '"') { out += '"'; i++; continue; } break; }
        return { t: 'lit', v: out };
      }
      if (ch === '{') {
        i++; const rows = [[]];
        ws(); if (s[i] === '}') { i++; return { t: 'arr', rows: [] }; }
        for (;;) {
          rows[rows.length - 1].push(expr()); ws();
          if (s[i] === ',') { i++; continue; }
          if (s[i] === ';') { i++; rows.push([]); continue; }
          if (s[i] === '}') { i++; break; }
          fail('} in an array');
        }
        return { t: 'arr', rows };
      }
      if (ch === '#') {
        const m = /^#(N\/A|VALUE!|REF!|DIV\/0!|NUM!|NAME\?|NULL!|ERROR!)/i.exec(s.slice(i, i + 9));
        if (m) { i += m[0].length; return { t: 'lit', v: E(m[0].toUpperCase()) }; }
      }
      // a sheet name, then a reference
      let sheet = null, m;
      if (ch === "'") { m = /^'((?:[^']|'')+)'!/.exec(s.slice(i, i + 120)); if (m) { sheet = m[1].replace(/''/g, "'"); i += m[0].length; } }
      else if ((m = /^([A-Za-z_À-￿][A-Za-z0-9_.À-￿]*)!/.exec(s.slice(i, i + 120)))) { sheet = m[1]; i += m[0].length; }
      if (/[0-9.]/.test(s[i]) && sheet === null) {
        const rr = /^\$?\d+:\$?\d+(?![\d.])/.exec(s.slice(i, i + 24));
        if (!rr) {
          const nm = /^(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?/.exec(s.slice(i, i + 40));
          if (!nm) fail('a number');
          i += nm[0].length; return { t: 'lit', v: Number(nm[0]) };
        }
      }
      const r = refAt(sheet);
      if (r) return r;
      if (sheet !== null) fail('a reference after the sheet name');
      m = /^[A-Za-z_][A-Za-z0-9_.]*/.exec(s.slice(i, i + 80));
      if (!m) fail('a value');
      const id = m[0]; i += id.length; ws();
      if (s[i] === '(') {
        i++; const args = []; ws();
        if (s[i] === ')') { i++; return { t: 'call', fn: id.toUpperCase(), args }; }
        for (;;) {
          ws();
          if (s[i] === ',' || s[i] === ')') args.push({ t: 'none' }); else args.push(expr());
          ws();
          if (s[i] === ',') { i++; continue; }
          if (s[i] === ')') { i++; break; }
          fail(', or ) in ' + id);
        }
        return { t: 'call', fn: id.toUpperCase(), args };
      }
      const u = id.toUpperCase();
      if (u === 'TRUE') return { t: 'lit', v: true };
      if (u === 'FALSE') return { t: 'lit', v: false };
      return { t: 'name', name: id };
    }
    let ast;
    try { ast = expr(); ws(); if (i < n) fail('the end of the formula'); }
    catch (e) { if (!(e instanceof Bad)) throw e; ast = { t: 'lit', v: E('#ERROR!', e.message), bad: e.message }; }
    if (cache.size > 4000) cache.clear();
    cache.set(src, ast);
    return ast;
  }

  // ---------------------------------------------------------------------------------------------- evaluation
  function sheetOf(name, env) {
    if (name === null || name === undefined) return env.sh;
    const sh = env.book.sheets.find(s => s.name === name) || env.book.sheets.find(s => lower(s.name) === lower(name));
    if (!sh && env.run) { env.run.missing.add(name); env.run.mark('missing:' + name); }
    return sh || null;
  }
  function refFrom(node, env) {
    const sh = sheetOf(node.sheet, env);
    if (!sh) return E('#REF!', 'Unresolved sheet name \'' + node.sheet + '\'.');
    const a = node.a, b = node.b || node.a;
    const dr = env.dr || 0, dc = env.dc || 0;
    let r1 = a.row === null ? 1 : a.row + (a.ra ? 0 : dr), c1 = a.col === null ? 1 : a.col + (a.ca ? 0 : dc);
    let r2 = b.row === null ? sh.maxR : b.row + (b.ra ? 0 : dr), c2 = b.col === null ? sh.maxC : b.col + (b.ca ? 0 : dc);
    if (r2 < r1) [r1, r2] = [r2, r1];
    if (c2 < c1) [c1, c2] = [c2, c1];
    if (r1 < 1 || c1 < 1) return E('#REF!', 'Reference out of range');
    return new Ref(sh, r1, c1, Math.min(r2, Math.max(sh.maxR, r1)), Math.min(c2, Math.max(sh.maxC, c1)));
  }
  function lookup(name, env) {
    for (let sc = env.scope; sc; sc = sc.up) if (sc.vars.has(name)) return sc.vars.get(name);
    const lo = lower(name);
    for (let sc = env.scope; sc; sc = sc.up) for (const [k, v] of sc.vars) if (lower(k) === lo) return v;
    const nr = namedRange(name, env);
    if (nr) return nr;
    if (env.run) env.run.unknown.add('name ' + name);
    return E('#NAME?', 'Unknown range name: \'' + name + '\'.');
  }
  function namedRange(name, env) {
    const book = env.book, named = book.named || {};
    const k = Object.keys(named).find(x => lower(x) === lower(name));
    if (!k) return null;
    const r = named[k];
    if (!r || !r.sh) return null;
    return new Ref(r.sh, r.r, r.c, r.r + r.nr - 1, r.c + r.nc - 1);
  }
  function ev(node, env) {
    switch (node.t) {
      case 'lit': return node.v;
      case 'none': return null;
      case 'ref': return refFrom(node, env);
      case 'name': return lookup(node.name, env);
      case 'arr': return arrayLiteral(node, env);
      case 'neg': return map1(ev(node.x, env), env, v => { if (isE(v)) return v; const x = num(v); return isE(x) ? x : -x; });
      case 'pct': return map1(ev(node.x, env), env, v => { if (isE(v)) return v; const x = num(v); return isE(x) ? x : x / 100; });
      case 'bin': return binop(node.op, ev(node.a, env), ev(node.b, env), env);
      case 'call': return call(node, env);
    }
    return E('#ERROR!', 'unknown node');
  }
  function arrayLiteral(node, env) {
    if (!node.rows.length) return E('#REF!', 'Empty array');
    const bands = node.rows.map(row => {
      const parts = row.map(x => { const v = ev(x, env); return v instanceof Fn ? new Arr([[VAL('LAMBDA')]]) : arr(v, env); });
      const h = Math.max(...parts.map(p => p.r));
      if (parts.some(p => p.r !== h)) return E('#VALUE!', 'In ARRAY_LITERAL, an Array Literal was missing values for one or more rows.');
      const d = [];
      for (let i = 0; i < h; i++) { const r = []; parts.forEach(p => { for (let j = 0; j < p.c; j++) r.push(p.d[i][j]); }); d.push(r); }
      return new Arr(d);
    });
    const bad = bands.find(isE); if (bad) return bad;
    const w = bands[0].c;
    if (bands.some(b => b.c !== w)) return E('#VALUE!', 'In ARRAY_LITERAL, an Array Literal was missing values for one or more columns.');
    const d = []; bands.forEach(b => b.d.forEach(r => d.push(r)));
    return new Arr(d);
  }

  /** Runs f on each value (arrays element by element). */
  function map1(x, env, f) {
    if (!isM(x)) return f(x);
    const a = arr(x, env), d = new Array(a.r);
    for (let i = 0; i < a.r; i++) { const src = a.d[i], row = new Array(a.c); for (let j = 0; j < a.c; j++) row[j] = f(src[j]); d[i] = row; }
    return new Arr(d);
  }
  /** Element by element over several arguments, the way ARRAYFORMULA pairs them: a single value or a single row or
   *  column is repeated across the others; past the end of a shorter one is #N/A. */
  function mapN(xs, env, f) {
    if (!xs.some(isM)) return f(...xs);
    const as = xs.map(x => isM(x) ? arr(x, env) : null);
    let R = 1, C = 1;
    as.forEach(a => { if (a) { R = Math.max(R, a.r); C = Math.max(C, a.c); } });
    const d = new Array(R), na = NA('Array arguments are of different size.'), args = new Array(xs.length);
    for (let i = 0; i < R; i++) {
      const row = new Array(C);
      for (let j = 0; j < C; j++) {
        for (let k = 0; k < xs.length; k++) {
          const a = as[k];
          if (!a) { args[k] = xs[k]; continue; }
          const ii = a.r === 1 ? 0 : i, jj = a.c === 1 ? 0 : j;
          args[k] = ii < a.r && jj < a.c ? a.d[ii][jj] : na;
        }
        row[j] = f(...args);
      }
      d[i] = row;
    }
    return new Arr(d);
  }
  function binop(op, a, b, env) {
    if (a instanceof Fn || b instanceof Fn) return VAL('LAMBDA used as a value');
    switch (op) {
      case '&': return mapN([a, b], env, (x, y) => { const s = str(x); if (isE(s)) return s; const t = str(y); return isE(t) ? t : s + t; });
      case '+': case '-': return mapN([a, b], env, (x, y) => {
        if (isE(x)) return x; if (isE(y)) return y;
        const p = num(x); if (isE(p)) return p; const q = num(y); if (isE(q)) return q;
        const r = op === '+' ? p + q : p - q;
        if (x instanceof SD && !(op === '-' && y instanceof SD)) return new SD(r, x.k);
        if (y instanceof SD && op === '+') return new SD(r, y.k);
        return r;
      });
      case '*': case '/': case '^': return mapN([a, b], env, (x, y) => {
        if (isE(x)) return x; if (isE(y)) return y;
        const p = num(x); if (isE(p)) return p; const q = num(y); if (isE(q)) return q;
        if (op === '*') return p * q;
        if (op === '/') return q === 0 ? E('#DIV/0!', 'Function DIVIDE parameter 2 cannot be zero.') : p / q;
        const r = Math.pow(p, q); return isFinite(r) ? r : E('#NUM!', 'POW out of range');
      });
      default: return mapN([a, b], env, (x, y) => {
        if (isE(x)) return x; if (isE(y)) return y;
        const c = compare(x, y);
        switch (op) { case '=': return c === 0; case '<>': return c !== 0; case '<': return c < 0; case '>': return c > 0; case '<=': return c <= 0; case '>=': return c >= 0; }
        return false;
      });
    }
  }

  // ---------------------------------------------------------------------------------------------- functions
  const F = Object.create(null);
  function call(node, env) {
    const def = F[node.fn];
    if (!def) { if (env.run) env.run.unknown.add(node.fn); return E('#NAME?', 'Unknown function: \'' + node.fn + '\'.'); }
    if (def.lazy) return def.f(node.args, env);
    const args = node.args.map(a => ev(a, env));
    if (def.n !== undefined && args.length < def.n) return NA('Wrong number of arguments to ' + node.fn + '.');
    if (def.ew) return mapN(args, env, (...xs) => { if (!def.errs) for (const x of xs) if (isE(x)) return x; return def.f(...xs); });
    return def.f(args, env, node);
  }
  const ew = (n, f, errs) => ({ ew: true, n, f, errs });
  const plain = (n, f) => ({ n, f });
  const lazy = f => ({ lazy: true, f });
  const firstErr = list => { for (const v of list) if (isE(v)) return v; return null; };
  const N1 = (v) => { const x = num(v); return x; };
  const intArg = (v, env) => { const x = num(one(v, env)); return isE(x) ? x : Math.trunc(x); };

  // logic
  F.IF = lazy((args, env) => {
    if (!args.length) return NA('IF needs a condition');
    const c = ev(args[0], env);
    const yes = () => args.length > 1 ? (args[1].t === 'none' ? 0 : ev(args[1], env)) : true;
    const no = () => args.length > 2 ? (args[2].t === 'none' ? 0 : ev(args[2], env)) : false;
    if (!isM(c)) { const b = bool(c, true); if (isE(b)) return b; return b ? yes() : no(); }
    const ca = arr(c, env); let y = null, n = null, yd = false, nd = false;
    const ys = () => { if (!yd) { y = yes(); yd = true; } return y; }, ns = () => { if (!nd) { n = no(); nd = true; } return n; };
    let anyT = false, anyF = false;
    for (const row of ca.d) for (const v of row) { const b = bool(v, true); if (b === true) anyT = true; else if (b === false) anyF = true; }
    const Y = anyT ? ys() : null, Nn = anyF ? ns() : null;
    return mapN([ca, Y, Nn], env, (cv, yv, nv) => { const b = bool(cv, true); if (isE(b)) return b; return b ? yv : nv; });
  });
  F.IFS = lazy((args, env) => {
    for (let k = 0; k + 1 < args.length; k += 2) { const c = one(ev(args[k], env), env); const b = bool(c, true); if (isE(b)) return b; if (b) return ev(args[k + 1], env); }
    return NA('No match');
  });
  F.IFERROR = lazy((args, env) => {
    let v; try { v = ev(args[0], env); } catch (e) { v = internal(e, env); }
    let alt = null, have = false;
    const getAlt = () => { if (!have) { alt = args.length > 1 && args[1].t !== 'none' ? ev(args[1], env) : null; have = true; } return alt; };
    if (!isM(v)) return isE(v) ? (args.length > 1 ? getAlt() : null) : v;
    const a = arr(v, env);
    let any = false; for (const row of a.d) for (const x of row) if (isE(x)) { any = true; break; }
    if (!any) return a;
    const al = getAlt();
    if (!isM(al)) return map1(a, env, x => isE(x) ? al : x);
    return mapN([a, al], env, (x, y) => isE(x) ? y : x);
  });
  F.IFNA = lazy((args, env) => {
    const v = ev(args[0], env);
    const alt = () => args.length > 1 ? ev(args[1], env) : null;
    if (!isM(v)) return isE(v) && v.code === '#N/A' ? alt() : v;
    const al = alt();
    return mapN([v, al], env, (x, y) => isE(x) && x.code === '#N/A' ? y : x);
  });
  F.SWITCH = lazy((args, env) => {
    const x = one(ev(args[0], env), env); if (isE(x)) return x;
    let k = 1;
    for (; k + 1 < args.length; k += 2) { const c = one(ev(args[k], env), env); if (isE(c)) return c; if (compare(x, c) === 0) return ev(args[k + 1], env); }
    return k < args.length ? ev(args[k], env) : NA('No match in SWITCH');
  });
  F.CHOOSE = plain(2, (args, env) => { const k = intArg(args[0], env); if (isE(k)) return k; if (k < 1 || k >= args.length) return VAL('CHOOSE index out of range'); return args[k]; });
  function logical(args, env, name) {
    const vals = [];
    for (const a of args) {
      if (isM(a)) { for (const v of flat(a, env)) { if (isE(v)) return v; if (typeof v === 'boolean') vals.push(v); else if (isNum(v)) vals.push(+v !== 0); } }
      else { if (isE(a)) return a; if (a === null) continue; const b = bool(a, true); if (isE(b)) return b; vals.push(b); }
    }
    if (!vals.length) return VAL(name + ' has no values to test');
    return name === 'AND' ? vals.every(Boolean) : name === 'OR' ? vals.some(Boolean) : vals.filter(Boolean).length % 2 === 1;
  }
  F.AND = plain(1, (args, env) => logical(args, env, 'AND'));
  F.OR = plain(1, (args, env) => logical(args, env, 'OR'));
  F.XOR = plain(1, (args, env) => logical(args, env, 'XOR'));
  F.NOT = ew(1, v => { const b = bool(v, true); return isE(b) ? b : !b; });
  F.TRUE = plain(0, () => true); F.FALSE = plain(0, () => false);
  F.NA = plain(0, () => NA('NA()'));

  // is…
  F.ISNUMBER = ew(1, v => isNum(v), true);
  F.ISTEXT = ew(1, v => isStr(v), true);
  F.ISNONTEXT = ew(1, v => !isStr(v), true);
  F.ISLOGICAL = ew(1, v => typeof v === 'boolean', true);
  F.ISERROR = ew(1, v => isE(v), true);
  F.ISERR = ew(1, v => isE(v) && v.code !== '#N/A', true);
  F.ISNA = ew(1, v => isE(v) && v.code === '#N/A', true);
  F.ISBLANK = ew(1, v => v === null || v === undefined, true);
  F.ISEVEN = ew(1, v => { const x = num(v); return isE(x) ? x : Math.floor(Math.abs(x)) % 2 === 0; });
  F.ISODD = ew(1, v => { const x = num(v); return isE(x) ? x : Math.floor(Math.abs(x)) % 2 === 1; });

  // numbers
  F.INT = ew(1, v => { const x = num(v); if (isE(x)) return x; const r = Math.floor(x); return v instanceof SD ? new SD(r, 'd') : r; });
  function roundHalfAway(x, d) { const p = Math.pow(10, d), y = Math.abs(x) * p; const r = Math.round(y + 1e-9 * Math.max(1, y)); return Math.sign(x) * r / p; }
  F.ROUND = ew(1, (v, d) => { const x = num(v); if (isE(x)) return x; const k = d === undefined || d === null ? 0 : Math.trunc(num(d)); if (isE(k)) return k; return roundHalfAway(x, k); });
  F.ROUNDUP = ew(1, (v, d) => { const x = num(v); if (isE(x)) return x; const p = Math.pow(10, d == null ? 0 : Math.trunc(num(d))); return Math.sign(x) * Math.ceil(Math.abs(x) * p - 1e-9) / p; });
  F.ROUNDDOWN = ew(1, (v, d) => { const x = num(v); if (isE(x)) return x; const p = Math.pow(10, d == null ? 0 : Math.trunc(num(d))); return Math.sign(x) * Math.floor(Math.abs(x) * p + 1e-9) / p; });
  F.TRUNC = F.ROUNDDOWN;
  F.MOD = ew(2, (a, b) => { const x = num(a), y = num(b); if (isE(x)) return x; if (isE(y)) return y; if (y === 0) return E('#DIV/0!', 'MOD by zero'); const r = x - y * Math.floor(x / y); return Math.abs(r) < 1e-12 ? 0 : r; });
  F.ABS = ew(1, v => { const x = num(v); return isE(x) ? x : Math.abs(x); });
  F.SIGN = ew(1, v => { const x = num(v); return isE(x) ? x : Math.sign(x); });
  F.SQRT = ew(1, v => { const x = num(v); return isE(x) ? x : x < 0 ? E('#NUM!') : Math.sqrt(x); });
  F.POWER = ew(2, (a, b) => { const x = num(a), y = num(b); if (isE(x)) return x; if (isE(y)) return y; return Math.pow(x, y); });
  F.N = ew(1, v => isNum(v) ? +v : typeof v === 'boolean' ? +v : 0, false);
  F.VALUE = ew(1, v => { if (isNum(v)) return +v; if (v === null) return 0; if (typeof v === 'boolean') return VAL('VALUE expects text'); const t = str(v); const n = numFromText(t); return n === null ? VAL('VALUE parameter \'' + t.slice(0, 30) + '\' cannot be parsed to number.') : n; });
  function numbersIn(args, env, scalarCoerce) {
    const out = [];
    for (const a of args) {
      if (isM(a)) { for (const v of flat(a, env)) { if (isE(v)) return v; if (isNum(v)) out.push(v); } }
      else { if (isE(a)) return a; if (a === null) continue; if (isNum(a)) out.push(a); else if (scalarCoerce) { const x = num(a); if (isE(x)) return x; out.push(x); } }
    }
    return out;
  }
  F.SUM = plain(1, (args, env) => { const xs = numbersIn(args, env, true); if (isE(xs)) return xs; let s = 0; for (const x of xs) s += +x; return s; });
  F.AVERAGE = plain(1, (args, env) => { const xs = numbersIn(args, env, true); if (isE(xs)) return xs; if (!xs.length) return E('#DIV/0!', 'AVERAGE of nothing'); let s = 0; for (const x of xs) s += +x; return s / xs.length; });
  function extreme(args, env, max) {
    const xs = numbersIn(args, env, true); if (isE(xs)) return xs;
    if (!xs.length) return 0;
    let best = xs[0];
    for (const x of xs) if (max ? +x > +best : +x < +best) best = x;
    return best instanceof SD ? new SD(best.n, best.k) : +best;
  }
  F.MAX = plain(1, (args, env) => extreme(args, env, true));
  F.MIN = plain(1, (args, env) => extreme(args, env, false));
  F.MEDIAN = plain(1, (args, env) => { const xs = numbersIn(args, env, true); if (isE(xs)) return xs; if (!xs.length) return NA('MEDIAN of nothing'); const s = xs.map(Number).sort((a, b) => a - b), h = s.length >> 1; return s.length % 2 ? s[h] : (s[h - 1] + s[h]) / 2; });
  F.COUNT = plain(1, (args, env) => { let n = 0; for (const a of args) { if (isM(a)) { for (const v of flat(a, env)) if (isNum(v)) n++; } else if (isNum(a)) n++; else if (a !== null && !isE(a) && numFromText(str(a)) !== null && typeof a !== 'boolean') n++; } return n; });
  F.COUNTA = plain(1, (args, env) => { let n = 0; for (const a of args) { if (isM(a)) { for (const v of flat(a, env)) if (v !== null && v !== undefined) n++; } else if (a !== null) n++; } return n; });
  F.COUNTBLANK = plain(1, (args, env) => { let n = 0; for (const v of flat(args[0], env)) if (v === null || v === '') n++; return n; });
  F.COUNTUNIQUE = plain(1, (args, env) => { const seen = new Set(); for (const a of args) for (const v of flat(a, env)) if (v !== null && v !== '' && !isE(v)) seen.add(keyOf(v)); return seen.size; });
  F.SUMPRODUCT = plain(1, (args, env) => {
    const bad = firstErr(args); if (bad) return bad;
    const as = args.map(a => arr(a, env));
    const R = as[0].r, C = as[0].c;
    if (as.some(a => a.r !== R || a.c !== C)) return VAL('SUMPRODUCT has mismatched range sizes.');
    let s = 0;
    for (let i = 0; i < R; i++) for (let j = 0; j < C; j++) {
      let p = 1;
      for (const a of as) { const v = a.d[i][j]; if (isE(v)) return v; p *= isNum(v) ? +v : 0; }
      s += p;
    }
    return s;
  });

  // criteria: COUNTIF(S), SUMIF(S), MINIFS, MAXIFS
  function wildRe(t) {
    let out = '^';
    for (let k = 0; k < t.length; k++) {
      const ch = t[k];
      if (ch === '~' && k + 1 < t.length && (t[k + 1] === '*' || t[k + 1] === '?' || t[k + 1] === '~')) { out += '\\' + t[k + 1]; k++; continue; }
      if (ch === '*') out += '[\\s\\S]*'; else if (ch === '?') out += '[\\s\\S]'; else out += ch.replace(/[.+^${}()|[\]\\]/g, '\\$&');
    }
    return new RegExp(out + '$', 'i');
  }
  function critOf(c) {
    if (isE(c)) return c;
    if (c === null || c === undefined) return v => v === null || v === '';
    if (typeof c === 'boolean') return v => v === c;
    if (isNum(c)) { const n = +c; return v => (isNum(v) && near(+v, n)) || (typeof v === 'string' && v !== '' && NUMRE.test(v.trim()) && near(+v, n)); }
    let s = str(c), op = '=';
    const m = /^(<=|>=|<>|<|>|=)/.exec(s);
    if (m) { op = m[1]; s = s.slice(m[1].length); }
    if (s === '') { if (op === '<>') return v => v !== null && v !== ''; if (op === '=') return v => v === null || v === ''; return () => false; }
    const n = numFromText(s);
    if (n !== null && /\d/.test(s)) {
      if (op === '=') return v => (isNum(v) && near(+v, n)) || (isStr(v) && lower(str(v)) === lower(s));
      if (op === '<>') return v => !((isNum(v) && near(+v, n)) || (isStr(v) && lower(str(v)) === lower(s)));
      return v => { if (!isNum(v)) return false; const x = +v; return op === '<' ? x < n && !near(x, n) : op === '>' ? x > n && !near(x, n) : op === '<=' ? x <= n || near(x, n) : x >= n || near(x, n); };
    }
    const B = s.toUpperCase();
    if (B === 'TRUE' || B === 'FALSE') { const b = B === 'TRUE'; if (op === '=') return v => v === b; if (op === '<>') return v => v !== b; }
    if (op === '=' || op === '<>') {
      const re = /[*?~]/.test(s) ? wildRe(s) : null, lo = lower(s);
      const eq = v => isStr(v) && (re ? re.test(str(v)) : lower(str(v)) === lo);
      return op === '=' ? eq : v => !eq(v);
    }
    const lo = lower(s);
    return v => { if (!isStr(v)) return false; const x = lower(str(v)); return op === '<' ? x < lo : op === '>' ? x > lo : op === '<=' ? x <= lo : x >= lo; };
  }
  /** pairs: [[range, criterion], …] → a function giving the matching positions (or an Arr of results when a criterion is several values). */
  function ifs(pairs, env, reduce) {
    const ranges = pairs.map(p => arr(p[0], env));
    const R = ranges[0].r, C = ranges[0].c;
    if (ranges.some(a => a.r !== R || a.c !== C)) return VAL('Array arguments are of different size.');
    const crits = pairs.map(p => p[1]);
    const run = cs => {
      const preds = cs.map(critOf);
      const bad = preds.find(isE); if (bad) return bad;
      const hits = [];
      for (let i = 0; i < R; i++) for (let j = 0; j < C; j++) { let ok = true; for (let k = 0; k < preds.length; k++) { if (!preds[k](ranges[k].d[i][j])) { ok = false; break; } } if (ok) hits.push(i * C + j); }
      return reduce(hits);
    };
    if (!crits.some(isM)) return run(crits.map(c => one(c, env)));
    const memo = new Map();
    return mapN(crits, env, (...cs) => { const k = cs.map(keyOf).join('\u0001'); if (memo.has(k)) return memo.get(k); const r = run(cs); memo.set(k, r); return r; });
  }
  F.COUNTIF = plain(2, (args, env) => ifs([[args[0], args[1]]], env, h => h.length));
  F.COUNTIFS = plain(2, (args, env) => { const p = []; for (let k = 0; k + 1 < args.length; k += 2) p.push([args[k], args[k + 1]]); return ifs(p, env, h => h.length); });
  function overHits(target, env, f) { const t = arr(target, env); return h => f(h.map(k => t.d[Math.floor(k / t.c)] ? t.d[Math.floor(k / t.c)][k % t.c] : null)); }
  const sumNums = vs => { let s = 0; for (const v of vs) { if (isE(v)) return v; if (isNum(v)) s += +v; } return s; };
  F.SUMIF = plain(2, (args, env) => ifs([[args[0], args[1]]], env, overHits(args.length > 2 ? args[2] : args[0], env, sumNums)));
  F.SUMIFS = plain(3, (args, env) => { const p = []; for (let k = 1; k + 1 < args.length; k += 2) p.push([args[k], args[k + 1]]); return ifs(p, env, overHits(args[0], env, sumNums)); });
  const extr = max => vs => { let best = null; for (const v of vs) { if (isE(v)) return v; if (isNum(v) && (best === null || (max ? +v > +best : +v < +best))) best = v; } return best === null ? 0 : best instanceof SD ? new SD(best.n, best.k) : +best; };
  F.MINIFS = plain(3, (args, env) => { const p = []; for (let k = 1; k + 1 < args.length; k += 2) p.push([args[k], args[k + 1]]); return ifs(p, env, overHits(args[0], env, extr(false))); });
  F.MAXIFS = plain(3, (args, env) => { const p = []; for (let k = 1; k + 1 < args.length; k += 2) p.push([args[k], args[k + 1]]); return ifs(p, env, overHits(args[0], env, extr(true))); });
  F.AVERAGEIFS = plain(3, (args, env) => { const p = []; for (let k = 1; k + 1 < args.length; k += 2) p.push([args[k], args[k + 1]]); return ifs(p, env, overHits(args[0], env, vs => { const ns = vs.filter(isNum); return ns.length ? ns.reduce((s, v) => s + +v, 0) / ns.length : E('#DIV/0!'); })); });

  // text
  F.LEN = ew(1, v => str(v).length);
  F.LEFT = ew(1, (v, n) => { const k = n === undefined ? 1 : num(n); if (isE(k)) return k; if (k < 0) return VAL('LEFT length < 0'); return str(v).slice(0, Math.trunc(k)); });
  F.RIGHT = ew(1, (v, n) => { const k = n === undefined ? 1 : num(n); if (isE(k)) return k; if (k < 0) return VAL('RIGHT length < 0'); const s = str(v); return Math.trunc(k) === 0 ? '' : s.slice(-Math.trunc(k)); });
  F.MID = ew(3, (v, a, n) => { const s = str(v), p = num(a), k = num(n); if (isE(p)) return p; if (isE(k)) return k; if (p < 1 || k < 0) return VAL('MID out of range'); return s.substr(Math.trunc(p) - 1, Math.trunc(k)); });
  F.TRIM = ew(1, v => str(v).replace(/ +/g, ' ').replace(/^ | $/g, ''));
  F.LOWER = ew(1, v => str(v).toLowerCase());
  F.UPPER = ew(1, v => str(v).toUpperCase());
  F.PROPER = ew(1, v => str(v).toLowerCase().replace(/(^|[^a-z'’])([a-z])/g, (m, a, b) => a + b.toUpperCase()));
  F.CHAR = ew(1, v => { const x = num(v); if (isE(x)) return x; return String.fromCodePoint(Math.trunc(x)); });
  F.CODE = ew(1, v => { const s = str(v); return s.length ? s.codePointAt(0) : VAL('CODE of empty text'); });
  F.REPT = ew(2, (v, n) => { const k = num(n); if (isE(k)) return k; return str(v).repeat(Math.max(0, Math.trunc(k))); });
  F.SUBSTITUTE = ew(3, (v, a, b, n) => {
    const s = str(v), f = str(a), t = str(b); if (f === '') return s;
    if (n === undefined || n === null) return s.split(f).join(t);
    const k = Math.trunc(num(n)); let idx = -1;
    for (let c = 0; c < k; c++) { idx = s.indexOf(f, idx + 1); if (idx < 0) return s; }
    return s.slice(0, idx) + t + s.slice(idx + f.length);
  });
  F.SEARCH = ew(2, (f, v, st) => { const s = lower(str(v)), q = lower(str(f)), p = st == null ? 1 : num(st); if (isE(p)) return p; const k = s.indexOf(q, Math.max(0, p - 1)); return k < 0 ? VAL('SEARCH didn\'t find \'' + str(f) + '\'') : k + 1; });
  F.FIND = ew(2, (f, v, st) => { const s = str(v), q = str(f), p = st == null ? 1 : num(st); if (isE(p)) return p; const k = s.indexOf(q, Math.max(0, p - 1)); return k < 0 ? VAL('FIND didn\'t find \'' + q + '\'') : k + 1; });
  F.EXACT = ew(2, (a, b) => str(a) === str(b));
  F.CONCATENATE = plain(1, (args, env) => { let s = ''; for (const a of args) for (const v of flat(a, env)) { if (isE(v)) return v; s += str(v); } return s; });
  F.CONCAT = ew(2, (a, b) => str(a) + str(b));
  F.T = ew(1, v => isStr(v) ? str(v) : '');
  F.TO_TEXT = ew(1, v => str(v));
  F.TEXTJOIN = plain(3, (args, env) => {
    const d = str(one(args[0], env)); if (isE(d)) return d;
    const ig = bool(one(args[1], env), true); if (isE(ig)) return ig;
    const parts = [];
    for (const a of args.slice(2)) for (const v of flat(a, env)) { if (isE(v)) return v; if (ig && (v === null || v === '')) continue; parts.push(str(v)); }
    const out = parts.join(d);
    return out.length > 50000 ? VAL('Text result of TEXTJOIN is longer than the limit of 50000 characters.') : out;
  });
  F.JOIN = plain(2, (args, env) => { const d = str(one(args[0], env)); const parts = []; for (const a of args.slice(1)) for (const v of flat(a, env)) { if (isE(v)) return v; parts.push(str(v)); } return parts.join(d); });
  F.SPLIT = plain(2, (args, env) => {
    return mapRows(args[0], env, v => {
      const s = str(v), d = str(one(args[1], env)); if (isE(s)) return [s];
      const each = args.length > 2 ? bool(one(args[2], env)) : true, drop = args.length > 3 ? bool(one(args[3], env)) : true;
      let parts = each ? s.split(new RegExp('[' + d.replace(/[\]\\^-]/g, '\\$&') + ']')) : s.split(d);
      if (drop) parts = parts.filter(p => p !== '');
      return parts.length ? parts.map(p => { const n = NUMRE.test(p.trim()) ? Number(p) : null; return n === null ? p : n; }) : [''];
    });
  });
  function mapRows(x, env, f) {   // one result row per value (SPLIT over a column)
    if (!isM(x)) return new Arr([f(x)]);
    const rows = flat(x, env).map(f), w = Math.max(...rows.map(r => r.length));
    return new Arr(rows.map(r => r.concat(Array(w - r.length).fill(null))));
  }

  // regular expressions (Google uses RE2; these are the parts the tools use)
  const reCache = new Map();
  function rx(p, g) {
    const key = (g ? 'g' : '') + p;
    if (reCache.has(key)) return reCache.get(key);
    let s = String(p), fl = g ? 'g' : '';
    const m = /^\(\?([imsU]+)\)/.exec(s);
    if (m) { if (/i/.test(m[1])) fl += 'i'; if (/s/.test(m[1])) fl += 's'; if (/m/.test(m[1])) fl += 'm'; s = s.slice(m[0].length); }
    s = s.replace(/\(\?P</g, '(?<').replace(/\\A/g, '^').replace(/\\z/g, '$')
      .replace(/\[:alpha:\]/g, 'A-Za-z').replace(/\[:digit:\]/g, '0-9').replace(/\[:alnum:\]/g, 'A-Za-z0-9').replace(/\[:space:\]/g, '\\s').replace(/\[:upper:\]/g, 'A-Z').replace(/\[:lower:\]/g, 'a-z').replace(/\[:punct:\]/g, '!-\\/:-@\\[-`{-~');
    let re;
    try { re = new RegExp(s, fl); } catch (e) { re = E('#REF!', 'Function REGEX parameter 2 value \'' + p + '\' is not a valid regular expression.'); }
    if (reCache.size > 500) reCache.clear();
    reCache.set(key, re);
    return re;
  }
  const needText = (v, name) => (isNum(v) || typeof v === 'boolean') ? VAL('Function ' + name + ' parameter 1 expects text values. But \'' + str(v) + '\' is a ' + (typeof v === 'boolean' ? 'boolean' : 'number') + ' and cannot be coerced to a text.') : null;
  F.REGEXMATCH = ew(2, (v, p) => { const bad = needText(v, 'REGEXMATCH'); if (bad) return bad; const re = rx(str(p)); if (isE(re)) return re; re.lastIndex = 0; return re.test(str(v)); });
  F.REGEXEXTRACT = ew(2, (v, p) => {
    const bad = needText(v, 'REGEXEXTRACT'); if (bad) return bad;
    const re = rx(str(p)); if (isE(re)) return re;
    const m = re.exec(str(v));
    if (!m) return NA('Function REGEXEXTRACT parameter 2 value "' + str(p) + '" does not match text of Function REGEXEXTRACT parameter 1 value "' + str(v).slice(0, 60) + '".');
    if (m.length <= 1) return m[0];
    if (m.length === 2) return m[1] === undefined ? '' : m[1];
    return new Arr([m.slice(1).map(x => x === undefined ? '' : x)]);
  });
  F.REGEXREPLACE = ew(3, (v, p, t) => { const bad = needText(v, 'REGEXREPLACE'); if (bad) return bad; const re = rx(str(p), true); if (isE(re)) return re; return str(v).replace(re, str(t).replace(/\\(\d)/g, '$$$1')); });

  // dates
  F.TODAY = plain(0, (args, env) => { const r = env.run; if (r) r.mark('today'); return new SD(Math.floor(nowSerial(env)), 'd'); });
  F.NOW = plain(0, (args, env) => { const r = env.run; if (r) r.mark('now'); return new SD(nowSerial(env), 'dt'); });
  function nowSerial(env) {
    const r = env.run;
    if (r && r.now !== undefined) return r.now;
    const t = Date.now(), tz = env.book.tz;
    const s = (t + TK.sheets.tzOffset(tz, t) * 60000) / DAY + EPOCH;
    if (r) r.now = s;
    return s;
  }
  F.DATE = ew(3, (y, m, d) => { const a = num(y), b = num(m), c = num(d); for (const x of [a, b, c]) if (isE(x)) return x; let yy = Math.trunc(a); if (yy < 1900) yy += 1900; return new SD(serialOf(yy, Math.trunc(b), Math.trunc(c)), 'd'); });
  F.TIME = ew(3, (h, m, s) => { const a = num(h), b = num(m), c = num(s); for (const x of [a, b, c]) if (isE(x)) return x; const t = ((a * 3600 + b * 60 + c) / 86400) % 1; return new SD(t < 0 ? t + 1 : t, 't'); });
  const datePart = f => ew(1, v => { if (v === null) v = 0; const x = isNum(v) ? +v : numFromText(str(v)); if (x === null || isE(x)) return VAL('not a date'); return f(partsOf(x)); });
  F.YEAR = datePart(p => p.y); F.MONTH = datePart(p => p.mo); F.DAY = datePart(p => p.d);
  F.HOUR = datePart(p => p.h); F.MINUTE = datePart(p => p.mi); F.SECOND = datePart(p => p.s);
  F.WEEKDAY = ew(1, (v, t) => { const x = isNum(v) ? +v : v === null ? 0 : numFromText(str(v)); if (x === null || isE(x)) return VAL('WEEKDAY of text'); const wd = partsOf(x).wd, type = t == null ? 1 : Math.trunc(num(t)); if (type === 2) return wd === 0 ? 7 : wd; if (type === 3) return wd === 0 ? 6 : wd - 1; return wd + 1; });
  F.DATEVALUE = ew(1, v => { const n = dateFromText(str(v).trim()); return n === null ? VAL('DATEVALUE parameter \'' + str(v) + '\' cannot be parsed to date/time.') : new SD(Math.floor(n), 'd'); });
  F.TIMEVALUE = ew(1, v => { const n = dateFromText(str(v).trim()); return n === null ? VAL('TIMEVALUE parameter \'' + str(v) + '\' cannot be parsed to date/time.') : n - Math.floor(n); });
  F.EDATE = ew(2, (v, m) => { const p = partsOf(+num(v)), k = Math.trunc(num(m)); const last = new Date(Date.UTC(p.y, p.mo - 1 + k + 1, 0)).getUTCDate(); return new SD(serialOf(p.y, p.mo + k, Math.min(p.d, last)), 'd'); });
  F.EOMONTH = ew(2, (v, m) => { const p = partsOf(+num(v)), k = Math.trunc(num(m)); return new SD(serialOf(p.y, p.mo + k + 1, 0), 'd'); });
  F.DAYS = ew(2, (a, b) => Math.floor(+num(a)) - Math.floor(+num(b)));

  // TEXT and number formats
  F.TEXT = ew(2, (v, f) => fmtValue(v, str(f)));

  // links, pictures, references
  F.HYPERLINK = ew(1, (u, t) => { const url = str(u); return new HL(t === undefined || t === null ? url : str(t), url); });
  F.IMAGE = plain(1, () => '');
  F.SPARKLINE = plain(1, () => '');
  F.INDIRECT = plain(1, (args, env) => {
    const t = str(one(args[0], env)); if (isE(t)) return t;
    const node = parse('=' + t);
    if (node.t !== 'ref') return E('#REF!', 'Function INDIRECT parameter 1 value is \'' + t + '\'. It is not a valid cell/range reference.');
    if (env.run) env.run.indirect.add(node.sheet || env.sh.name);
    return refFrom(node, Object.assign({}, env, { dr: 0, dc: 0 }));
  });
  F.ROW = plain(0, (args, env) => {
    if (!args.length || args[0] === null) return env.r + (env.dr || 0);
    const a = args[0]; if (isE(a)) return a;
    if (!(a instanceof Ref)) return VAL('ROW needs a reference');
    if (a.r === 1) return a.r1;
    const d = []; for (let r = a.r1; r <= a.r2; r++) d.push([r]); return new Arr(d);
  });
  F.COLUMN = plain(0, (args, env) => {
    if (!args.length || args[0] === null) return env.c + (env.dc || 0);
    const a = args[0]; if (isE(a)) return a;
    if (!(a instanceof Ref)) return VAL('COLUMN needs a reference');
    if (a.c === 1) return a.c1;
    const row = []; for (let c = a.c1; c <= a.c2; c++) row.push(c); return new Arr([row]);
  });
  F.ROWS = plain(1, (args) => { const a = args[0]; if (isE(a)) return a; return a instanceof Ref || a instanceof Arr ? a.r : 1; });
  F.COLUMNS = plain(1, (args) => { const a = args[0]; if (isE(a)) return a; return a instanceof Ref || a instanceof Arr ? a.c : 1; });
  F.ARRAYFORMULA = plain(1, args => args[0]);
  F.INDEX = plain(1, (args, env) => {
    let a = args[0]; if (isE(a)) return a;
    a = arr(a, env);
    let r = args.length > 1 ? one(args[1], env) : 0, c = args.length > 2 ? one(args[2], env) : 0;
    r = r === null ? 0 : num(r); c = c === null ? 0 : num(c);
    if (isE(r)) return r; if (isE(c)) return c;
    r = Math.trunc(r); c = Math.trunc(c);
    if (args.length === 2 && a.r === 1 && a.c > 1) { if (r === 0) return a; if (r < 0 || r > a.c) return E('#REF!', 'INDEX: column out of range.'); return a.d[0][r - 1]; }
    if (r < 0 || c < 0 || r > a.r || c > a.c) return E('#REF!', 'INDEX: ' + (r > a.r ? 'row' : 'column') + ' out of range.');
    if (r === 0 && c === 0) return a;
    if (r === 0) return new Arr(a.d.map(row => [row[c - 1]]));
    if (c === 0) return a.c === 1 ? a.d[r - 1][0] : new Arr([a.d[r - 1].slice()]);
    return a.d[r - 1][c - 1];
  });
  F.OFFSET = plain(3, (args, env) => {
    const ref = args[0]; if (!(ref instanceof Ref)) return VAL('OFFSET needs a reference');
    const dr = intArg(args[1], env), dc = intArg(args[2], env);
    const h = args.length > 3 && args[3] !== null ? intArg(args[3], env) : ref.r, w = args.length > 4 && args[4] !== null ? intArg(args[4], env) : ref.c;
    for (const x of [dr, dc, h, w]) if (isE(x)) return x;
    if (ref.r1 + dr < 1 || ref.c1 + dc < 1) return E('#REF!', 'OFFSET out of range');
    return new Ref(ref.sh, ref.r1 + dr, ref.c1 + dc, ref.r1 + dr + h - 1, ref.c1 + dc + w - 1);
  });

  // arrays
  function keyOf(v) {
    if (v === null || v === undefined) return 'e';
    if (isNum(v)) return 'n' + (+v);
    if (typeof v === 'boolean') return 'b' + v;
    if (isE(v)) return 'x' + v.code;
    return 's' + str(v);
  }
  F.UNIQUE = plain(1, (args, env) => {
    if (isE(args[0])) return args[0];
    const a = arr(args[0], env);
    const byCol = args.length > 1 ? bool(one(args[1], env)) : false, once = args.length > 2 ? bool(one(args[2], env)) : false;
    const rows = byCol ? transpose(a).d : a.d;
    const count = new Map(), order = [];
    rows.forEach(r => { const k = r.map(keyOf).join('\u0001'); if (!count.has(k)) { count.set(k, 0); order.push([k, r]); } count.set(k, count.get(k) + 1); });
    const out = order.filter(([k]) => !once || count.get(k) === 1).map(x => x[1].slice());
    if (!out.length) return NA('No unique values found.');
    const res = new Arr(out);
    return byCol ? transpose(res) : res;
  });
  function transpose(a) { const d = []; for (let j = 0; j < a.c; j++) { const r = []; for (let i = 0; i < a.r; i++) r.push(a.d[i][j]); d.push(r); } return new Arr(d); }
  F.TRANSPOSE = plain(1, (args, env) => isE(args[0]) ? args[0] : transpose(arr(args[0], env)));
  F.FLATTEN = plain(1, (args, env) => { const out = []; for (const a of args) for (const v of flat(a, env)) out.push([v]); return out.length ? new Arr(out) : new Arr([[null]]); });
  function sortRank(v) { return v === null || v === undefined ? 9 : isE(v) ? 8 : rank(v); }
  function sortCmp(x, y) {
    const tx = sortRank(x), ty = sortRank(y);
    if (tx !== ty) return tx - ty;
    if (tx === 9 || tx === 8) return 0;
    return compare(x, y);
  }
  F.SORT = plain(1, (args, env) => {
    let a = args[0]; if (isE(a)) return a;
    a = arr(a, env);
    const keys = [];
    if (args.length < 2) keys.push({ col: 0, asc: true });
    for (let k = 1; k < args.length; k += 2) {
      const spec = args[k], asc = k + 1 < args.length ? bool(one(args[k + 1], env), true) : true;
      if (isE(asc)) return asc;
      if (isM(spec)) {
        const col = arr(spec, env);
        if (col.r !== a.r || col.c !== 1) return VAL('SORT has mismatched range sizes. Expected row count: ' + a.r + '. column count: 1. Actual row count: ' + col.r + ', column count: ' + col.c + '.');
        keys.push({ ext: col.d.map(r => r[0]), asc });
      } else {
        const n = num(spec); if (isE(n)) return n;
        if (n < 1 || n > a.c) return VAL('SORT column out of range');
        keys.push({ col: Math.trunc(n) - 1, asc });
      }
    }
    const idx = a.d.map((r, i) => i);
    idx.sort((i, j) => {
      for (const k of keys) {
        const x = k.ext ? k.ext[i] : a.d[i][k.col], y = k.ext ? k.ext[j] : a.d[j][k.col];
        const bx = x === null || x === undefined, by = y === null || y === undefined;
        if (bx || by) { if (bx && by) continue; return bx ? 1 : -1; }   // blanks last either way
        const c = sortCmp(x, y);
        if (c) return k.asc ? c : -c;
      }
      return i - j;
    });
    return new Arr(idx.map(i => a.d[i].slice()));
  });
  F.SORTN = plain(1, (args, env) => { const n = args.length > 1 ? intArg(args[1], env) : 1; const sorted = F.SORT.f([args[0]].concat(args.slice(3)), env); if (isE(sorted)) return sorted; return new Arr(sorted.d.slice(0, n)); });
  F.FILTER = plain(2, (args, env) => {
    let a = args[0]; if (isE(a)) return a;
    a = arr(a, env);
    const conds = args.slice(1).map(c => isE(c) ? c : arr(c, env));
    const bad = conds.find(isE); if (bad) return bad;
    const byRow = conds.every(c => c.c === 1 && (c.r === a.r || c.r === 1));
    const byCol = !byRow && conds.every(c => c.r === 1 && (c.c === a.c || c.c === 1));
    if (!byRow && !byCol) return VAL('FILTER has mismatched range sizes. Expected row count: ' + a.r + '. column count: 1. Actual row count: ' + conds[0].r + ', column count: ' + conds[0].c + '.');
    const keep = [];
    const n = byRow ? a.r : a.c;
    for (let i = 0; i < n; i++) {
      let ok = true;
      for (const c of conds) { const v = byRow ? (c.r === 1 ? c.d[0][0] : c.d[i][0]) : (c.c === 1 ? c.d[0][0] : c.d[0][i]); if (isE(v) || bool(v) !== true) { ok = false; break; } }
      if (ok) keep.push(i);
    }
    if (!keep.length) return NA('No matches are found in FILTER evaluation.');
    return byRow ? new Arr(keep.map(i => a.d[i].slice())) : new Arr(a.d.map(r => keep.map(i => r[i])));
  });
  const pick = (a, list, rows) => {
    const n = rows ? a.r : a.c, out = [];
    for (const k0 of list) {
      const k = Math.trunc(k0); const i = k < 0 ? n + k : k - 1;
      if (!k || i < 0 || i >= n) return VAL((rows ? 'CHOOSEROWS' : 'CHOOSECOLS') + ' parameter ' + k + ' is out of range.');
      out.push(i);
    }
    return rows ? new Arr(out.map(i => a.d[i].slice())) : new Arr(a.d.map(r => out.map(i => r[i])));
  };
  const indexList = (args, env) => { const out = []; for (const x of args) { for (const v of flat(x, env)) { if (isE(v)) return v; const n = num(v); if (isE(n)) return n; out.push(n); } } return out; };
  F.CHOOSECOLS = plain(2, (args, env) => { if (isE(args[0])) return args[0]; const l = indexList(args.slice(1), env); return isE(l) ? l : pick(arr(args[0], env), l, false); });
  F.CHOOSEROWS = plain(2, (args, env) => { if (isE(args[0])) return args[0]; const l = indexList(args.slice(1), env); return isE(l) ? l : pick(arr(args[0], env), l, true); });
  F.ARRAY_CONSTRAIN = plain(3, (args, env) => {
    if (isE(args[0])) return args[0];
    const a = arr(args[0], env), r = intArg(args[1], env), c = intArg(args[2], env);
    if (isE(r)) return r; if (isE(c)) return c;
    if (r < 1 || c < 1) return VAL('ARRAY_CONSTRAIN needs at least one row and column');
    return new Arr(a.d.slice(0, r).map(row => row.slice(0, c)));
  });
  F.SEQUENCE = plain(1, (args, env) => {
    const r = intArg(args[0], env), c = args.length > 1 && args[1] !== null ? intArg(args[1], env) : 1;
    const st = args.length > 2 && args[2] !== null ? num(one(args[2], env)) : 1, step = args.length > 3 && args[3] !== null ? num(one(args[3], env)) : 1;
    for (const x of [r, c, st, step]) if (isE(x)) return x;
    if (r < 1 || c < 1) return VAL('Function SEQUENCE parameter ' + (r < 1 ? 1 : 2) + ' value is ' + (r < 1 ? r : c) + '. It should be greater than or equal to 1.');
    const d = []; let v = st;
    for (let i = 0; i < r; i++) { const row = []; for (let j = 0; j < c; j++) { row.push(v); v += step; } d.push(row); }
    return new Arr(d);
  });
  // an argument that is itself an error (not a range holding some) makes the whole result that error, as in Sheets
  F.VSTACK = plain(1, (args, env) => {
    const bad = firstErr(args); if (bad) return bad;
    const as = args.map(a => arr(a, env)), w = Math.max(...as.map(a => a.c)), na = NA('VSTACK: no value here');
    const d = []; as.forEach(a => a.d.forEach(r => d.push(r.length < w ? r.concat(Array(w - r.length).fill(na)) : r.slice())));
    return new Arr(d);
  });
  F.HSTACK = plain(1, (args, env) => {
    const bad = firstErr(args); if (bad) return bad;
    const as = args.map(a => arr(a, env)), h = Math.max(...as.map(a => a.r)), na = NA('HSTACK: no value here');
    const d = []; for (let i = 0; i < h; i++) { const row = []; as.forEach(a => { for (let j = 0; j < a.c; j++) row.push(i < a.r ? a.d[i][j] : na); }); d.push(row); }
    return new Arr(d);
  });
  F.TOCOL = plain(1, (args, env) => { const ig = args.length > 1 ? intArg(args[1], env) : 0; const out = []; for (const v of flat(args[0], env)) { if ((ig === 1 || ig === 3) && (v === null)) continue; if ((ig === 2 || ig === 3) && isE(v)) continue; out.push([v]); } return out.length ? new Arr(out) : NA('TOCOL: nothing'); });
  F.TOROW = plain(1, (args, env) => { const out = flat(args[0], env).filter(v => v !== null); return out.length ? new Arr([out]) : NA('TOROW: nothing'); });

  // lookups
  function lineOf(a) { return a.c === 1 ? a.d.map(r => r[0]) : a.r === 1 ? a.d[0].slice() : null; }
  function findPos(key, line, mode, search) {
    const n = line.length, order = search === -1 ? Array.from({ length: n }, (x, k) => n - 1 - k) : Array.from({ length: n }, (x, k) => k);
    if (mode === 2 && isStr(key)) { const re = wildRe(str(key)); for (const k of order) if (isStr(line[k]) && re.test(str(line[k]))) return k; return -1; }
    for (const k of order) { const v = line[k]; if (v !== null && rank(v) === rank(key) && compare(v, key) === 0) return k; }
    if (key === '' || key === null) { for (const k of order) if (line[k] === null || line[k] === '') return k; }
    if (mode === -1 || mode === 1) {
      let best = -1;
      for (const k of order) { const v = line[k]; if (v === null || rank(v) !== rank(key)) continue; const c = compare(v, key); if (mode === -1 ? c < 0 && (best < 0 || compare(v, line[best]) > 0) : c > 0 && (best < 0 || compare(v, line[best]) < 0)) best = k; }
      return best;
    }
    return -1;
  }
  F.XMATCH = plain(2, (args, env) => {
    if (isE(args[1])) return args[1];
    const la = arr(args[1], env), line = lineOf(la);
    if (!line) return VAL('XMATCH: the lookup range must be a single row or column.');
    const mode = args.length > 2 && args[2] !== null ? intArg(args[2], env) : 0, search = args.length > 3 && args[3] !== null ? intArg(args[3], env) : 1;
    const f = key => { if (isE(key)) return key; const k = findPos(key, line, mode, search); return k < 0 ? NA('Did not find value \'' + str(key) + '\' in XMATCH evaluation.') : k + 1; };
    return isM(args[0]) ? map1(args[0], env, f) : f(args[0]);
  });
  F.XLOOKUP = plain(3, (args, env) => {
    if (isE(args[1])) return args[1]; if (isE(args[2])) return args[2];
    const la = arr(args[1], env), line = lineOf(la);
    if (!line) return VAL('XLOOKUP: the lookup range must be a single row or column.');
    const ra = arr(args[2], env);
    const vertical = la.c === 1;
    if (vertical ? ra.r !== la.r : ra.c !== la.c) return VAL('XLOOKUP: the result range must have as many ' + (vertical ? 'rows' : 'columns') + ' as the lookup range.');
    const mode = args.length > 4 && args[4] !== null ? intArg(args[4], env) : 0, search = args.length > 5 && args[5] !== null ? intArg(args[5], env) : 1;
    const missing = args.length > 3 && args[3] !== null ? args[3] : undefined;
    const f = key => {
      if (isE(key)) return key;
      const k = findPos(key, line, mode, search);
      if (k < 0) return missing !== undefined ? missing : NA('Did not find value \'' + str(key) + '\' in XLOOKUP evaluation.');
      return vertical ? (ra.c === 1 ? ra.d[k][0] : new Arr([ra.d[k].slice()])) : (ra.r === 1 ? ra.d[0][k] : new Arr(ra.d.map(r => [r[k]])));
    };
    if (isM(args[0])) return map1(args[0], env, x => { const v = f(x); return v instanceof Arr ? v.d[0][0] : isM(v) ? one(v, env) : v; });
    return f(args[0]);
  });
  F.MATCH = plain(2, (args, env) => {
    const line = lineOf(arr(args[1], env));
    if (!line) return NA('MATCH: the range must be a single row or column.');
    const type = args.length > 2 && args[2] !== null ? intArg(args[2], env) : 1;
    const f = key => {
      if (isE(key)) return key;
      if (type === 0) { const k = findPos(key, line, isStr(key) && /[*?]/.test(str(key)) ? 2 : 0, 1); return k < 0 ? NA('Did not find value \'' + str(key) + '\' in MATCH evaluation.') : k + 1; }
      let best = -1;
      for (let k = 0; k < line.length; k++) { const v = line[k]; if (v === null || rank(v) !== rank(key)) continue; const c = compare(v, key); if (type > 0 ? c <= 0 : c >= 0) best = k; else break; }
      return best < 0 ? NA('Did not find value \'' + str(key) + '\' in MATCH evaluation.') : best + 1;
    };
    return isM(args[0]) ? map1(args[0], env, f) : f(args[0]);
  });
  F.VLOOKUP = plain(3, (args, env) => {
    const a = arr(args[1], env), col = intArg(args[2], env); if (isE(col)) return col;
    if (col < 1 || col > a.c) return E('#REF!', 'VLOOKUP evaluates to an out of bounds range.');
    const sorted = args.length > 3 && args[3] !== null ? bool(one(args[3], env)) : true;
    const line = a.d.map(r => r[0]);
    const f = key => { if (isE(key)) return key; let k; if (!sorted) k = findPos(key, line, isStr(key) && /[*?]/.test(str(key)) ? 2 : 0, 1); else { k = -1; for (let i = 0; i < line.length; i++) { const v = line[i]; if (v === null || rank(v) !== rank(key)) continue; if (compare(v, key) <= 0) k = i; else break; } } return k < 0 ? NA('Did not find value \'' + str(key) + '\' in VLOOKUP evaluation.') : a.d[k][col - 1]; };
    return isM(args[0]) ? map1(args[0], env, f) : f(args[0]);
  });

  // names and functions
  F.LET = lazy((args, env) => {
    if (args.length < 3 || args.length % 2 === 0) return NA('Wrong number of arguments to LET.');
    const scope = { vars: new Map(), up: env.scope }, inner = Object.assign({}, env, { scope });
    for (let k = 0; k + 1 < args.length; k += 2) {
      const nm = args[k];
      if (nm.t !== 'name') return E('#ERROR!', 'LET: argument ' + (k + 1) + ' must be a name');
      let v; try { v = ev(args[k + 1], inner); } catch (e) { v = internal(e, env); }
      scope.vars.set(nm.name, v);
    }
    return ev(args[args.length - 1], inner);
  });
  F.LAMBDA = lazy((args, env) => {
    const params = args.slice(0, -1).map(a => a.t === 'name' ? a.name : null);
    if (params.some(p => p === null)) return E('#ERROR!', 'LAMBDA: parameters must be names');
    return new Fn(params, args[args.length - 1], env.scope);
  });
  function apply(fn, vals, env) {
    if (!(fn instanceof Fn)) return VAL('Argument must be a LAMBDA');
    const scope = { vars: new Map(), up: fn.scope };
    fn.params.forEach((p, k) => scope.vars.set(p, vals[k] === undefined ? null : vals[k]));
    return ev(fn.body, Object.assign({}, env, { scope }));
  }
  F.MAP = plain(2, (args, env) => {
    const bad = firstErr(args); if (bad) return bad;
    const fn = args[args.length - 1], as = args.slice(0, -1).map(a => arr(a, env));
    const R = as[0].r, C = as[0].c;
    if (as.some(a => a.r !== R || a.c !== C)) return VAL('MAP: all arrays must be the same size.');
    const d = [];
    for (let i = 0; i < R; i++) { const row = []; for (let j = 0; j < C; j++) { const v = apply(fn, as.map(a => a.d[i][j]), env); row.push(isM(v) ? one(v, env) : v); } d.push(row); }
    return new Arr(d);
  });
  F.BYROW = plain(2, (args, env) => { const a = arr(args[0], env), fn = args[1]; return new Arr(a.d.map(r => { const v = apply(fn, [new Arr([r.slice()])], env); return [isM(v) ? one(v, env) : v]; })); });
  F.BYCOL = plain(2, (args, env) => { const a = arr(args[0], env), fn = args[1], t = transpose(a); return new Arr([t.d.map(r => { const v = apply(fn, [new Arr(r.map(x => [x]))], env); return isM(v) ? one(v, env) : v; })]); });
  F.REDUCE = plain(3, (args, env) => { let acc = args[0]; for (const v of flat(args[1], env)) acc = apply(args[2], [acc, v], env); return acc; });
  F.MAKEARRAY = plain(3, (args, env) => { const r = intArg(args[0], env), c = intArg(args[1], env), d = []; for (let i = 1; i <= r; i++) { const row = []; for (let j = 1; j <= c; j++) { const v = apply(args[2], [i, j], env); row.push(isM(v) ? one(v, env) : v); } d.push(row); } return new Arr(d); });

  function internal(e, env) {
    const msg = String(e && e.message || e);
    if (env && env.run) env.run.internal.push(msg);
    return E('#ERROR!', 'internal: ' + msg);
  }

  // ---------------------------------------------------------------------------------------------- number formats
  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  function sections(f) {
    const out = []; let cur = '', q = false;
    for (let k = 0; k < f.length; k++) {
      const ch = f[k];
      if (ch === '"') { q = !q; cur += ch; continue; }
      if (ch === '\\' && !q && k + 1 < f.length) { cur += ch + f[k + 1]; k++; continue; }
      if (ch === ';' && !q) { out.push(cur); cur = ''; continue; }
      cur += ch;
    }
    out.push(cur);
    return out;
  }
  function tokens(f) {   // a format section → [{lit} | {tok}]
    const out = []; let k = 0;
    const T = /^(yyyy|yyy|yy|y|mmmmm|mmmm|mmm|mm|m|dddd|ddd|dd|d|hh|h|ss|s|am\/pm|a\/p|\[h+\]|\[m+\]|\[s+\]|\.0+|0+|#+|\?+|,|\.|%|@|E[+-]0+)/i;
    while (k < f.length) {
      const ch = f[k];
      if (ch === '"') { const j = f.indexOf('"', k + 1); out.push({ lit: f.slice(k + 1, j < 0 ? f.length : j) }); k = j < 0 ? f.length : j + 1; continue; }
      if (ch === '\\') { out.push({ lit: f[k + 1] || '' }); k += 2; continue; }
      if (ch === '[') { const m = /^\[(h+|m+|s+)\]/i.exec(f.slice(k)); if (m) { out.push({ tok: m[0].toLowerCase() }); k += m[0].length; continue; } const j = f.indexOf(']', k); k = j < 0 ? f.length : j + 1; continue; }   // [Red], [$-409]
      if (ch === '*' || ch === '_') { k += 2; if (ch === '_') out.push({ lit: ' ' }); continue; }
      const m = T.exec(f.slice(k));
      if (m) { out.push({ tok: m[0] }); k += m[0].length; continue; }
      out.push({ lit: ch }); k++;
    }
    return out;
  }
  const isDateTok = t => /^(y+|m+|d+|h+|s+|am\/pm|a\/p|\[[hms]+\])$/i.test(t);
  function fmtDateSerial(n, toks) {
    const p = partsOf(n), ampm = toks.some(t => t.tok && /^(am\/pm|a\/p)$/i.test(t.tok));
    const idx = toks.map((t, k) => t.tok ? k : -1).filter(k => k >= 0);
    let out = '';
    toks.forEach((t, k) => {
      if (t.lit !== undefined) { out += t.lit; return; }
      const tk = t.tok, lo = tk.toLowerCase();
      const at = idx.indexOf(k), prev = at > 0 ? toks[idx[at - 1]].tok.toLowerCase() : '', nxt = at < idx.length - 1 ? toks[idx[at + 1]].tok.toLowerCase() : '';
      switch (true) {
        case lo === 'yyyy' || lo === 'yyy': out += p.y; break;
        case lo === 'yy' || lo === 'y': out += String(p.y).slice(2); break;
        case lo === 'mmmmm': out += MONTHS[p.mo - 1][0]; break;
        case lo === 'mmmm': out += MONTHS[p.mo - 1]; break;
        case lo === 'mmm': out += MONTHS[p.mo - 1].slice(0, 3); break;
        case lo === 'mm' || lo === 'm': {
          const minute = /^h/.test(prev) || /^\[h/.test(prev) || /^s/.test(nxt);
          const v = minute ? p.mi : p.mo; out += lo === 'mm' ? String(v).padStart(2, '0') : v; break;
        }
        case lo === 'dddd': out += DAYS[p.wd]; break;
        case lo === 'ddd': out += DAYS[p.wd].slice(0, 3); break;
        case lo === 'dd': out += String(p.d).padStart(2, '0'); break;
        case lo === 'd': out += p.d; break;
        case lo === 'hh' || lo === 'h': { const h = ampm ? (p.h % 12 || 12) : p.h; out += lo === 'hh' ? String(h).padStart(2, '0') : h; break; }
        case lo === 'ss': out += String(p.s).padStart(2, '0'); break;
        case lo === 's': out += p.s; break;
        case lo === 'am/pm': out += p.h < 12 ? (tk === 'am/pm' ? 'am' : 'AM') : (tk === 'am/pm' ? 'pm' : 'PM'); break;
        case lo === 'a/p': out += p.h < 12 ? (tk[0] === 'a' ? 'a' : 'A') : (tk[0] === 'a' ? 'p' : 'P'); break;
        case /^\[h+\]$/.test(lo): out += Math.floor(n * 24 + 1e-9); break;
        case /^\[m+\]$/.test(lo): out += Math.floor(n * 1440 + 1e-9); break;
        case /^\[s+\]$/.test(lo): out += Math.floor(n * 86400 + 1e-6); break;
        case /^\.0+$/.test(lo): out += '.' + String(Math.floor(p.ms * Math.pow(10, lo.length - 1))).padStart(lo.length - 1, '0'); break;
        default: out += tk;
      }
    });
    return out;
  }
  function fmtNumber(x, toks) {
    let pct = 0, i0 = -1, i1 = -1, sci = null;
    toks.forEach((t, k) => { if (t.tok === '%') pct++; if (t.tok && /^[0#?.,]+$/.test(t.tok)) { if (i0 < 0) i0 = k; i1 = k; } if (t.tok && /^E[+-]/i.test(t.tok)) sci = t.tok; });
    if (i0 < 0) return toks.map(t => t.lit !== undefined ? t.lit : t.tok === '%' ? '%' : t.tok === '@' ? '' : t.tok).join('');
    const pattern = toks.slice(i0, i1 + 1).map(t => t.tok || '').join('');
    const [ip, dp = null] = pattern.split('.');
    const thousands = /[0#?],[0#?]/.test(ip);
    const minInt = (ip.replace(/,/g, '').match(/0/g) || []).length;
    const decMin = dp === null ? 0 : (dp.match(/0/g) || []).length, decMax = dp === null ? 0 : (dp.match(/[0#?]/g) || []).length;
    let v = Math.abs(x) * Math.pow(100, pct);
    let s;
    if (sci) { s = v.toExponential(decMax).replace(/e([+-])(\d+)/, (m, sg, d) => 'E' + sg + d.padStart(sci.length - 2, '0')); }
    else {
      v = roundHalfAway(v, decMax);
      let [whole, frac = ''] = v.toFixed(decMax).split('.');
      if (frac) { frac = frac.replace(/0+$/, ''); if (frac.length < decMin) frac = frac.padEnd(decMin, '0'); }
      if (whole === '0' && minInt === 0) whole = '';
      whole = whole.padStart(minInt, '0');
      if (thousands) whole = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
      s = whole + (dp !== null ? '.' + frac : '');
    }
    const pre = toks.slice(0, i0).map(t => t.lit !== undefined ? t.lit : t.tok === '%' ? '%' : '').join('');
    const post = toks.slice(i1 + 1).map(t => t.lit !== undefined ? t.lit : t.tok === '%' ? '%' : '').join('');
    return pre + s + post;
  }
  /** TEXT(value, format), and what a cell with that number format shows. */
  function fmtValue(v, f) {
    if (isE(v)) return v;
    if (v instanceof HL) v = v.text;
    if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
    const secs = sections(f);
    if (typeof v === 'string') {
      const n = numFromText(v);
      if (n === null || v.trim() === '') { const t = secs.length > 3 ? secs[3] : secs.find(x => /@/.test(x)); return t ? tokens(t).map(x => x.lit !== undefined ? x.lit : x.tok === '@' ? v : '').join('') : v; }
      v = n;
    }
    let n = v === null ? 0 : +v;
    let sec = secs[0], neg = false;
    if (n < 0 && secs.length > 1 && secs[1] !== '') { sec = secs[1]; n = -n; }
    else if (n === 0 && secs.length > 2) sec = secs[2];
    else if (n < 0) neg = true;
    const toks = tokens(sec);
    if (/^general$/i.test(sec.trim()) || sec.trim() === '') return fmtGeneral(+v);
    if (toks.some(t => t.tok && isDateTok(t.tok) && !/^(0+|#+)$/.test(t.tok))) return fmtDateSerial(+v < 0 ? +v : n, toks);
    if (toks.some(t => t.tok === '@') && !toks.some(t => t.tok && /^[0#?]/.test(t.tok))) return toks.map(t => t.lit !== undefined ? t.lit : t.tok === '@' ? fmtGeneral(+v) : '').join('');
    const out = fmtNumber(n, toks);
    return neg && /[1-9]/.test(out) ? '-' + out : out;
  }
  /** What a cell shows: its value with its number format (none: Sheets' own choice for numbers, dates and times). */
  function display(v, nf) {
    if (v === null || v === undefined || isImg(v)) return '';
    if (isE(v)) return v.code;
    if (v instanceof HL) return v.text;
    if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
    if (typeof v === 'string') return nf && /@/.test(nf) ? fmtValue(v, nf) : v;
    if (nf && !/^general$/i.test(nf)) { const s = fmtValue(v, nf); return isE(s) ? s.code : s; }
    if (v instanceof SD) return fmtValue(v, v.k === 't' ? 'h:mm:ss AM/PM' : v.k === 'dt' ? 'M/d/yyyy H:mm:ss' : 'M/d/yyyy');
    const a = Math.abs(v);
    if (a !== 0 && (a < 1e-9 || a >= 1e11)) return fmtGeneral(v);
    return String(parseFloat(v.toPrecision(10)));
  }

  // ---------------------------------------------------------------------------------------------- one tab, worked out
  /** What Apps Script's getValue gives for a value worked out here. */
  function toApps(v, tz) {
    if (v === null || v === undefined) return '';
    if (v instanceof SD) return new Date(TK.sheets.wallToInstant(tz, ...wallParts(v.n)));
    if (v instanceof HL) return v.text;
    if (isE(v)) return v.code;
    return v;
  }
  function wallParts(n) { const p = partsOf(n); return [p.y, p.mo, p.d, p.h, p.mi, p.s, Math.round(p.ms * 1000)]; }

  /**
   * Works out every formula on one tab of the copy (others keep what Google showed): each result spills over the cells
   * to its right and below as in Sheets, a result that would cover something already there is #REF!, and formulas
   * that read this tab wait for the ones above and to the left of what they read. Returns what happened, for the checks.
   */
  function recalc(book, sh, opts) {
    opts = opts || {};
    const t0 = Date.now();
    // what the last run spilled is cleared first
    for (const k in sh.cells) { const x = sh.cells[k]; if (x.sp) { x.v = ''; delete x.rv; delete x.d; delete x.sp; delete x.err; } else if (x.f) { delete x.rv; delete x.err; } }
    const anchors = [];
    for (const k in sh.cells) { const x = sh.cells[k]; if (x.f) { const i = k.indexOf(','); anchors.push({ r: +k.slice(0, i), c: +k.slice(i + 1), x, key: k, state: 0, flags: new Set() }); } }
    anchors.sort((a, b) => a.r - b.r || a.c - b.c);
    const byKey = new Map(anchors.map(a => [a.key, a]));
    const run = {
      target: sh, cache: new Map(), missing: new Set(), unknown: new Set(), internal: [], indirect: new Set(),
      now: opts.now, current: null, results: [],
      mark(kind) { if (this.current) this.current.flags.add(kind); },
      before(ref, env) {
        for (const a of anchors) {
          if (a.r > ref.r2) break;
          if (a.state === 0 && a.c <= ref.c2) evaluate(a);
        }
        // reading something that depends on the clock makes this one depend on it too
        const me = this.current;
        if (!me) return;
        for (const a of anchors) {
          if (a.r > ref.r2) break;
          if (a === me || !a.flags.size || a.state !== 2) continue;
          const reg = a.region;
          if (reg && reg.r1 <= ref.r2 && reg.r2 >= ref.r1 && reg.c1 <= ref.c2 && reg.c2 >= ref.c1) a.flags.forEach(f => me.flags.add(f));
        }
      }
    };
    function write(x, v) { x.rv = v; x.v = toApps(v, book.tz); x.d = display(v, x.fmt && x.fmt.nf); }
    function evaluate(a) {
      if (a.state) return;
      a.state = 1;
      const prev = run.current; run.current = a;
      const env = { book, sh, r: a.r, c: a.c, dr: 0, dc: 0, scope: null, run };
      let v;
      try { v = ev(parse(a.x.f), env); if (v instanceof Ref) v = readRef(v, env); if (v instanceof Fn) v = VAL('LAMBDA needs arguments'); }
      catch (e) { v = internal(e, env); }
      run.current = prev;
      if (v instanceof Arr && v.r === 0) v = E('#REF!', 'Empty result');
      if (v instanceof Arr && (v.r > 1 || v.c > 1)) {
        const r2 = a.r + v.r - 1, c2 = a.c + v.c - 1;
        let block = null;
        if (r2 > sh.maxR || c2 > sh.maxC) block = 'Result was not automatically expanded, please insert more ' + (r2 > sh.maxR ? 'rows (' + (r2 - sh.maxR) + ')' : 'columns (' + (c2 - sh.maxC) + ')') + '.';
        else {
          for (let i = 0; i < v.r && !block; i++) for (let j = 0; j < v.c; j++) {
            if (!i && !j) continue;
            const y = sh.peek(a.r + i, a.c + j);
            if (y && (y.f || y.sp || (y.v !== '' && y.v !== null && y.v !== undefined))) { block = 'Array result was not expanded because it would overwrite data in ' + a1Of(a.r + i, a.c + j) + '.'; break; }
          }
        }
        if (block) { write(a.x, E('#REF!', block)); a.region = { r1: a.r, c1: a.c, r2: a.r, c2: a.c }; }
        else {
          for (let i = 0; i < v.r; i++) for (let j = 0; j < v.c; j++) {
            const y = (!i && !j) ? a.x : sh.cell(a.r + i, a.c + j);
            write(y, v.d[i][j]);
            if (i || j) y.sp = a.key;
          }
          a.region = { r1: a.r, c1: a.c, r2, c2 };
        }
      } else {
        write(a.x, v instanceof Arr ? v.d[0][0] : v);
        a.region = { r1: a.r, c1: a.c, r2: a.r, c2: a.c };
      }
      a.state = 2;
      sh.dirty();
    }
    anchors.forEach(evaluate);
    return {
      ms: Date.now() - t0, anchors: anchors.map(a => ({ a1: a1Of(a.r, a.c), r: a.r, c: a.c, region: a.region, flags: Array.from(a.flags), f: a.x.f })),
      missing: Array.from(run.missing), unknown: Array.from(run.unknown), internal: run.internal.slice(0, 20), indirect: Array.from(run.indirect), byKey
    };
  }

  /** One formula at one cell (conditional formatting: references move with the cell from the range's first cell). */
  function evalAt(book, sh, formula, r, c, r0, c0, now) {
    const env = { book, sh, r: r0, c: c0, dr: r - r0, dc: c - c0, scope: null, run: { target: null, cache: new Map(), missing: new Set(), unknown: new Set(), internal: [], indirect: new Set(), now, mark() {}, before() {} } };
    let v; try { v = ev(parse(formula), env); } catch (e) { v = E('#ERROR!', String(e && e.message || e)); }
    return one(v, env);
  }

  TK.formula = { parse, ev, recalc, evalAt, display, fmtValue, cellValue, compare, str, num, bool, Err, SD, HL, Arr, Ref, F, a1Of, COLA1, A1COL, serialOf, partsOf, dateFromText };
})(typeof self !== 'undefined' ? self : globalThis);
