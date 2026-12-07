// Toolkit App · app.js
// Connects to your Teacher Hub (through your Toolkit Helper, or by signing in with Google), reads a copy of the tabs
// the app's views need, and runs the Hub's own code on that copy in a worker on this computer: Students to Watch,
// and (0.4) the Dashboard, Student Overview and MTSS Planning, drawn the way the Hub draws them. 0.5: the Hub's own
// buttons, menu and windows run here too, and what they save goes to your Hub through the helper (actions.js).
// 0.6: a locked copy of your Hub is kept on this Mac (vault.js), so the app opens at once, even offline, then reads
// your Hub in the background and swaps the new copy in; changes made offline wait (locked) and go when it's back.
// Kept on this computer: the connection details below (in this browser's storage), the key only if you choose, and
// the locked copy. 0.7: with Family emails in the app on, your family contacts, family-email record, Email Wording and
// Staff (no photos) come with the read and are kept in the locked copy like the rest (his call, Dec 4). The views are
// hidden after 20 minutes without use. 0.8: a read is never a silent wait: it says what it's waiting on with a clock,
// each request to your helper has a time limit (then it's asked once more), ↻ Read again starts a read over, and the
// read's timings are shown so the slow part can be found (his first 0.7 read sat at "Reading your Hub (29 tabs)…").
'use strict';
const APP_VERSION = '0.8';
// The tabs the views read (the same list the Toolkit Helper 0.4 hands over). Never Family Contacts, family emails, photos or Staff.
const TABS = ['Settings', 'Roster', 'Notes', 'Grades', 'Gradebook', 'Grade Categories', 'Departure Log', 'Accommodations', 'Flag Changes',
  'Student Info', 'Supports', 'Attendance', 'Logger Log', 'Hall Pass', 'Students to Watch', 'Student Overview', 'Dashboard', 'MTSS Planning',
  'MTSS Log', 'MTSS Notes', 'MTSS Added', 'Early Departures', 'To-Do', 'School Calendar', 'Tool Reports', 'Interventions',
  'Toolkit Feed', 'Lesson Planner Feed', 'School Links', 'Intervention Wording'];   // 0.6: Intervention Wording (helper 0.6)
// 0.7: with Family emails in the app on (helper 0.7), these come with the read too, whole (Staff without its photos)
const FAMILY_READ = ['Family Contacts', 'Parent Email Log', 'Email Wording', 'Staff'];
const VIEWS = { dashboard: '🏠  Dashboard', student: '👤  Student Overview', watch: '🚩  Students to Watch', mtss: '🧭  MTSS Planning', email: '✉️  Family email' };
const IDLE_MIN = 20;
const SCOPES = 'https://www.googleapis.com/auth/spreadsheets.readonly https://www.googleapis.com/auth/drive.readonly';
const $ = id => document.getElementById(id);
// served from this computer (testing): a stand-in helper on the same address is allowed, and ?now= fixes the clock
const LOCAL = location.hostname === 'localhost' || location.hostname === '127.0.0.1';
const QS = new URLSearchParams(location.search);
const TEST_NOW = LOCAL ? Number(QS.get('now')) || 0 : 0;
const IDLE_MS = (LOCAL && Number(QS.get('idle'))) || IDLE_MIN * 60000;
const store = {
  get: k => { try { return localStorage.getItem('tk.' + k) || ''; } catch (e) { return ''; } },
  set: (k, v) => { try { if (v) localStorage.setItem('tk.' + k, v); else localStorage.removeItem('tk.' + k); } catch (e) { /* private window */ } },
  clear: () => { try { Object.keys(localStorage).filter(k => k.indexOf('tk.') === 0).forEach(k => localStorage.removeItem(k)); } catch (e) { /* nothing kept */ } }
};

let conn = null;          // { kind: 'helper', url, key } or { kind: 'signin', token, hubId, clientId }
let hub = null;           // what the Hub is: { name, version, timeZone, tabs, who }
let code = null;          // the Hub's code, kept in memory for this window only
let busy = false;
// this session's work, in memory only: the worker that holds the copy, what it sent back, the views drawn
const S = { worker: null, asks: new Map(), n: 0, loaded: null, pages: {}, view: 'dashboard', t: {}, refused: [], when: null, fit: true, lastUse: Date.now(), hidden: false,
  from: '', offline: false, gen: 0, gone: false, kept: null, macLocked: false, familyWhole: false };   // 0.6: from 'mac' (the copy kept here) or 'hub'; offline; this window's turn

// ---------- small helpers ----------
const secs = ms => ms < 1000 ? (ms / 1000).toFixed(2) + ' s' : ms < 60000 ? (ms / 1000).toFixed(1) + ' s' : Math.floor(ms / 60000) + ' min ' + Math.round((ms % 60000) / 1000) + ' s';
const mmss = ms => { const s = Math.max(0, Math.floor(ms / 1000)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
const say = (id, text, tone) => {
  if (id === 'status' && !text && S.offline) { text = offlineWords(); tone = 'warn'; }   // 0.7: offline stays in view
  const el = $(id); el.textContent = text || ''; el.className = 'msg' + (tone ? ' ' + tone : '');
};
const next = (text, tone) => { const el = $('next'); el.textContent = text; el.className = 'next' + (tone ? ' ' + tone : ''); };
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined && text !== null) e.textContent = String(text); return e; };
const hubIdFrom = link => { const m = String(link || '').match(/\/spreadsheets\/d\/([a-zA-Z0-9_-]{20,})/) || String(link || '').match(/^([a-zA-Z0-9_-]{30,})$/); return m ? m[1] : ''; };
const fmtDay = d => (d instanceof Date && !isNaN(d)) ? (d.getMonth() + 1) + '/' + d.getDate() : '';

// ---------- the Toolkit Helper (an Apps Script web app the teacher runs as themself) ----------
// 0.2: asked with GET, each request signed with the key (HMAC-SHA256 over "2|a|t|n|d"), so the key never travels.
// Some school accounts turn down a web app's POST (one answered 404) while a GET to the same link works.
const ENC = new TextEncoder();
const hexOf = buf => Array.from(new Uint8Array(buf), b => b.toString(16).padStart(2, '0')).join('');
const b64url = text => { let s = ''; ENC.encode(text).forEach(b => { s += String.fromCharCode(b); }); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_'); };
const hostOf = u => { try { return new URL(u).host; } catch (e) { return String(u || '').slice(0, 60); } };
async function signText(key, text) {
  const k = await crypto.subtle.importKey('raw', ENC.encode(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hexOf(await crypto.subtle.sign('HMAC', k, ENC.encode(text)));
}
/** Every way Google writes a helper's link (with your school's domain or without), the one given first; [] if it isn't one. */
function helperLinks(link) {
  const url = String(link || '').trim().replace(/[?#].*$/, '');
  if (LOCAL && url.indexOf(location.origin + '/') === 0) return [url];
  const m = url.match(/^https:\/\/script\.google\.com\/(?:a\/(?:macros\/)?([a-z0-9.-]+\.[a-z]{2,})\/)?(?:macros\/)?(?:u\/\d+\/)?s\/([A-Za-z0-9_-]{20,})\/exec$/i);
  if (!m) return [];
  const domain = m[1], id = m[2], out = [url.replace(/\/u\/\d+\//, '/'), 'https://script.google.com/macros/s/' + id + '/exec'];
  if (domain) out.push('https://script.google.com/a/macros/' + domain + '/s/' + id + '/exec', 'https://script.google.com/a/' + domain + '/macros/s/' + id + '/exec');
  return out.filter((x, i) => out.indexOf(x) === i);
}
// 0.8: how long the app waits for each kind of answer before it lets that request go and asks once more. Google stops a
// helper run at 6 minutes, and a big Hub's piece can take a while, so these are generous: they catch an answer lost on
// the way (or a helper that's stuck), not a slow one. ?wait=<seconds> (served from this computer only) for the tests.
const WAIT_S = { hello: 60, sizes: 150, grid: 240, code: 90, family: 90, write: 150, wpart: 60 };
const waitMs = action => ((LOCAL && Number(QS.get('wait'))) || WAIT_S[action] || 120) * 1000;
const DOING = { hello: 'checking which Hub it reads', sizes: 'measuring each tab of your Hub', grid: 'reading your Hub', code: 'getting your Hub\'s code', family: 'getting family emails', write: 'saving', wpart: 'saving' };
const inWords = ms => ms < 90000 ? Math.round(ms / 1000) + ' seconds' : (Math.round(ms / 30000) / 2) + ' minutes';
/**
 * One signed request to one link: { j, ms, bytes } (the helper's JSON) or { fail } saying what went wrong. 0.8: it's let
 * go after its time limit ({ fail: 'slow' }), or when the read it belongs to is stopped ({ fail: 'stopped' }).
 */
async function askHelper(url, action, extra, stop) {
  const once = new Uint8Array(12); crypto.getRandomValues(once);
  const t = String(TEST_NOW || Date.now()), n = hexOf(once), d = extra ? b64url(JSON.stringify(extra)) : '';
  const s = await signText(conn.key, ['2', action, t, n, d].join('|'));
  const blocked = [], onBlock = e => blocked.push(e.blockedURI || '');
  const ctl = new AbortController(), cut = () => ctl.abort(), limit = setTimeout(cut, waitMs(action)), t0 = performance.now();
  if (stop) { if (stop.aborted) cut(); else stop.addEventListener('abort', cut); }
  document.addEventListener('securitypolicyviolation', onBlock);
  let res = null, text = null;
  try {
    res = await fetch(url + '?' + new URLSearchParams({ v: '2', a: action, t, n, d, s }), { method: 'GET', redirect: 'follow', cache: 'no-store', credentials: 'omit', signal: ctl.signal });
    text = await res.text();
  } catch (e) { /* not answered (res is null), or the answer broke off on the way (text is null) */ }
  finally { clearTimeout(limit); if (stop) stop.removeEventListener('abort', cut); }
  if (ctl.signal.aborted && text === null) { document.removeEventListener('securitypolicyviolation', onBlock); return { fail: stop && stop.aborted ? 'stopped' : 'slow' }; }
  if (!res) await new Promise(r => setTimeout(r, 80));   // a blocked address is reported just after the failure
  document.removeEventListener('securitypolicyviolation', onBlock);
  if (!res) {
    if (blocked.length) return { fail: 'blocked', host: hostOf(blocked[0]) };
    let reachable = false;
    const look = new AbortController(), giveUp = setTimeout(() => look.abort(), 15000);
    try { await fetch(url, { mode: 'no-cors', cache: 'no-store', credentials: 'omit', signal: look.signal }); reachable = true; } catch (e) { reachable = false; }
    clearTimeout(giveUp);
    return { fail: reachable ? 'unreadable' : 'unreachable' };
  }
  if (text === null) return { fail: 'unreadable' };
  let j = null; try { j = JSON.parse(text); } catch (e) { /* not JSON */ }
  if (j) return { j, ms: performance.now() - t0, bytes: text.length };
  const old = text.match(/Toolkit Helper (\S+) is running/);
  if (old) return { fail: 'old', version: old[1] };
  return { fail: /<html/i.test(text) ? 'page' : 'odd', status: res.status };
}
// 0.3: a real Hub is too big for one answer (Apps Script gave out after 48 seconds), so the app asks how big each tab
// is, then reads it in pieces of up to PIECE cells, AT_ONCE at a time. The worker puts the pieces back together
// (TK.grid.toBook reads a list of replies). ?piece= (served from this computer only) makes pieces small for tests.
const PIECE = (LOCAL && Number(new URLSearchParams(location.search).get('piece'))) || 20000, AT_ONCE = 3;
// 0.8: reading without waiting to measure. Measuring (sizes) is the one step where your helper opens your Hub with
// SpreadsheetApp, slow on a big Hub (his first 0.7 read sat there). A 0.8 helper's hello tells each tab's grid (how far
// its rows and columns go), so: a check in the background reads each tab as far as the copy on screen has it plus
// GROW_ROWS (no measuring to wait for); a first read waits FIRST_WAIT for measuring, then reads each tab from its top.
// A tab whose data runs to the last row read is read further (twice as far each round) until it ends, or its grid does.
// Measuring still runs alongside: if it answers before the read is done, anything it found past what was read (a row
// below a gap, new columns) is read too. ?firstwait=<ms> (served from this computer only) for the tests.
const GROW_ROWS = 100, GROW_COLS = 2, FIRST_WAIT = (LOCAL && Number(QS.get('firstwait'))) || 20000;
const hasData = v => !!v && (v.userEnteredValue !== undefined || v.effectiveValue !== undefined || (v.formattedValue !== undefined && v.formattedValue !== ''));
/** How far the data goes on each tab in Google's grid replies: Map tab → { rows, cols } (the last row and column with something in it). */
function dataEdges(reply, into) {
  const m = into || new Map();
  ((reply && reply.sheets) || []).forEach(sh => {
    const t = sh.properties && sh.properties.title;
    if (t === undefined) return;
    const e = m.get(t) || { rows: 0, cols: 0 };
    (sh.data || []).forEach(b => {
      const r0 = b.startRow || 0, c0 = b.startColumn || 0;
      (b.rowData || []).forEach((rd, i) => {
        const vs = (rd && rd.values) || [];
        for (let j = vs.length - 1; j >= 0; j--) if (hasData(vs[j])) { e.rows = Math.max(e.rows, r0 + i + 1); e.cols = Math.max(e.cols, c0 + j + 1); break; }
      });
    });
    m.set(t, e);
  });
  return m;
}
const edgesOf = grid => { const m = new Map(); (Array.isArray(grid) ? grid : [grid]).forEach(g => dataEdges(g, m)); return m; };

async function readInPieces(tabs, R) {
  R = R || { step() {}, T: {} };
  const T = R.T;
  Object.assign(T, { sizesHelper: 0, piecesHelper: 0, bytes: 0, retries: 0, slowest: 0, pieces: 0, rounds: 0, how: '' });
  const grid = new Map(((hub && hub.grid) || []).map((g, i) => [g.tab, Object.assign({ at: i }, g)]));
  const canSkip = grid.size > 0 && tabs.every(t => grid.has(t) && grid.get(t).rows > 0 && grid.get(t).cols > 0);
  // measuring, alongside the read (with an older helper, a read waits for it, as before)
  const m0 = {}, s0 = performance.now(), szStop = new AbortController();
  if (R.stop) { if (R.stop.aborted) szStop.abort(); else R.stop.addEventListener('abort', () => szStop.abort()); }
  let sz = null, szErr = null;
  const sizing = helperCall('sizes', { tabs }, { stop: szStop.signal, meta: m0, tries: canSkip ? 1 : 2, slow: () => { T.retries++; if (!canSkip) R.step('measuring each tab (no answer yet, so asked again)'); } })
    .then(r => { sz = r; T.sizes = performance.now() - s0; T.sizesHelper = m0.took || 0; T.bytes += m0.bytes || 0; }, e => { szErr = e; });
  let plan;
  if (R.known && canSkip) {
    // a tab the copy doesn't have (Family Contacts, just switched on, say), or every tab after your Hub was updated (it
    // may have added columns): all its columns, from its top
    T.how = 'known';
    const fresh = !!R.newCode;
    plan = tabs.map(t => {
      const g = grid.get(t), k = R.known.get(t);
      const z = (S.sized && S.sized.get(t)) || { rows: 0, cols: 0 };   // (what measuring found, if it answered after an earlier read)
      if (!k || !k.cols || fresh) return { tab: t, rows: Math.min(g.rows, Math.max(k ? k.rows + GROW_ROWS : 0, z.rows + GROW_ROWS, Math.floor(PIECE / g.cols), 1)), cols: g.cols, max: g.rows };
      return { tab: t, rows: Math.min(g.rows, Math.max(k.rows, z.rows) + GROW_ROWS), cols: Math.min(g.cols, Math.max(k.cols, z.cols) + GROW_COLS), max: g.rows };
    });
  } else {
    R.step('measuring each tab');
    if (canSkip) await Promise.race([sizing, new Promise(r => setTimeout(r, FIRST_WAIT))]); else await sizing;
    if (R.stop && R.stop.aborted) { const e = new Error('Stopped.'); e.stopped = true; throw e; }
    if (sz) {
      T.how = 'measured';
      plan = (sz.tabs || []).map(t => ({ tab: t.tab, rows: Math.max(1, t.rows || 0), cols: Math.max(1, t.cols || 0), max: Math.max(1, t.rows || 0) }));
    } else if (canSkip && !(szErr && (szErr.unreachable || /^(Wrong key|Too many wrong keys)/.test(szErr.message || '')))) {   // measuring keeps us waiting, or gave out: each tab from its top
      T.how = 'grid';
      plan = tabs.map(t => { const g = grid.get(t); return { tab: t, rows: Math.min(g.rows, Math.max(1, Math.floor(PIECE / g.cols))), cols: g.cols, max: g.rows }; });
    } else throw szErr;
  }
  S.refused = (sz && sz.refused) || [];
  if (T.how !== 'measured') plan.sort((a, b) => grid.get(a.tab).at - grid.get(b.tab).at);   // (the Hub's own tab order, as measuring gives it)
  const budget = PIECE, C = { done: 0, total: 0, again: 0 };   // (the same size of piece however the read was planned: Google gives out on big answers)
  const st = new Map(plan.map(p => [p.tab, { to: 0, max: p.max, cols: p.cols, per: Math.max(1, Math.floor(budget / p.cols)) }]));
  const parts = [], edges = new Map();
  const p0 = performance.now();
  let round = plan.map(p => ({ tab: p.tab, r0: 1, r1: Math.max(1, Math.min(p.rows, p.max)) })), checked = false;
  while (round.length) {
    T.rounds++;
    const pieces = [];
    round.forEach(x => { const s = st.get(x.tab); for (let r0 = x.r0; r0 <= x.r1; r0 += s.per) pieces.push({ tab: x.tab, r0, r1: Math.min(x.r1, r0 + s.per - 1), c1: s.cols }); s.to = Math.max(s.to, x.r1); });
    (await readPieces(pieces, budget, R, C)).forEach(g => { parts.push(g); dataEdges(g, edges); });
    round = [];
    if (T.how === 'measured') break;
    // a tab whose data reaches the last row read, with more rows in its grid: read on (twice as far)
    st.forEach((s, t) => { const e = edges.get(t); if (e && e.rows >= s.to && s.to < s.max) round.push({ tab: t, r0: s.to + 1, r1: Math.min(s.max, s.to * 2) }); });
    // measuring answered meanwhile: rows or columns it found past what was read
    if (!round.length && sz && !checked) {
      checked = true;
      (sz.tabs || []).forEach(t => {
        const s = st.get(t.tab);
        if (!s) return;
        if ((t.cols || 0) > s.cols) { s.cols = t.cols; s.per = Math.max(1, Math.floor(budget / s.cols)); round.push({ tab: t.tab, r0: 1, r1: Math.max(s.to, t.rows || 0) }); }   // (from column A: the whole tab again)
        else if ((t.rows || 0) > s.to) round.push({ tab: t.tab, r0: s.to + 1, r1: t.rows });
      });
    }
  }
  // measuring still out once the read is done: not waited for (readAll looks at its answer if it comes)
  if (!sz && !szErr) { T.sizesOpen = performance.now() - s0; R.lateSizes = sizing.then(() => sz); }
  T.piecesMs = performance.now() - p0;
  R.edges = edges;
  const named = sz ? sz.named : hub.named;
  if (named && named.length) parts.push({ namedRanges: named });   // 0.4: the Hub's named ranges (last, so the first reply sets the title and time zone)
  return parts;
}
/** 0.8: reads pieces of tabs ({ tab, r0, r1, c1 }), bundled into asks of at most `budget` cells, AT_ONCE at a time. */
async function readPieces(pieces, budget, R, C) {
  const T = R.T, asks = [];
  let cur = [], n = 0;
  pieces.forEach(p => {
    const c = (p.r1 - p.r0 + 1) * p.c1;
    if (cur.length && (n + c > budget || cur.length >= 40)) { asks.push(cur); cur = []; n = 0; }
    cur.push(p); n += c;
  });
  if (cur.length) asks.push(cur);
  C.total += asks.length; T.pieces = C.total;
  const show = () => R.step(C.done + ' of ' + C.total + (C.total === 1 ? ' piece' : ' pieces') + (C.again ? ' (' + C.again + ' asked again: no answer in time)' : ''));
  show();
  const replies = new Array(asks.length);
  let next = 0;
  async function asker() {
    while (next < asks.length) {
      const i = next++, m = {}, a0 = performance.now();
      replies[i] = (await helperCall('grid', { pieces: asks[i] }, { stop: R.stop, meta: m, slow: () => { C.again++; T.retries++; show(); } })).spreadsheet;
      T.slowest = Math.max(T.slowest, performance.now() - a0); T.piecesHelper += m.took || 0; T.bytes += m.bytes || 0;
      C.done++; show();
    }
  }
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, asks.length) }, asker));
  return replies;
}

/**
 * One request to your helper, by whichever form of its link works: its answer, or an error in plain words.
 * 0.8: o = { stop (the read's signal), meta ({} to fill with ms, bytes and the helper's own time), slow(n) (told when a
 * request had no answer in time and is asked again), tries (default 2) }.
 */
async function helperCall(action, extra, o) {
  o = o || {};
  const links = conn.links || [conn.url], fails = [], tries = o.tries || 2;
  for (const url of links) {
    let r = null;
    for (let k = 0; k < tries; k++) {
      r = await askHelper(url, action, extra, o.stop);
      if (r.fail !== 'slow' || k + 1 >= tries) break;
      if (o.slow) o.slow(k + 1);   // no answer in time: asked once more (a new request; a save is still done only once)
    }
    if (r.fail === 'stopped') { const e = new Error('Stopped.'); e.stopped = true; throw e; }
    if (r.fail === 'slow') {
      const e = new Error('Your helper didn\'t answer within ' + inWords(waitMs(action)) + ' while ' + (DOING[action] || 'answering') + (tries > 1 ? ' (asked ' + tries + ' times)' : '') +
        '. In your Toolkit Helper\'s Apps Script, Executions lists each run: tell Claude what the newest ones say (Running, Completed or Failed, and how long). ↻ Read again tries again.');
      e.slow = true; throw e;
    }
    if (r.j) {
      if (conn.links) { conn.url = url; conn.links = null; }   // the way that works, from now on
      if (o.meta) Object.assign(o.meta, { ms: r.ms, bytes: r.bytes, took: Number(r.j.took) || 0 });
      if (!r.j.ok) throw new Error(r.j.error || 'The helper said no.');
      return r.j;
    }
    if (r.fail === 'old') throw new Error('Your helper\'s web app still runs ' + r.version + '. Paste the new helper code (★ Finish updating), then in Apps Script: Deploy ▸ Manage deployments ▸ ✏️ ▸ Version: New version ▸ Deploy.');
    fails.push(r);
  }
  const f = fails.find(x => x.fail === 'blocked') || fails.find(x => x.fail === 'unreadable') || fails.find(x => x.fail === 'page') || fails.find(x => x.fail === 'odd') || { fail: 'unreachable' };
  const access = 'check that the deployment says Execute as: Me and Who has access: Anyone (Deploy ▸ Manage deployments).';
  // 0.3: once the helper has answered, a reply the app can't read means Google stopped the helper part-way
  const doing = { sizes: 'measuring your Hub', grid: 'reading your Hub', code: 'getting your Hub\'s code' }[action];
  if (f.fail === 'unreadable' && doing && !conn.links) throw new Error('Google stopped your helper while it was ' + doing + ' (in Apps Script, Executions shows it as Failed). Click ↻ Read again; if it happens again, tell Claude what Executions says.');
  if (f.fail === 'blocked' && /^accounts\.google\.com$/.test(f.host)) throw new Error('Google asked for a sign-in, so the helper isn\'t open to the app: ' + access);
  if (f.fail === 'blocked') throw new Error('The app stopped Google sending it to ' + f.host + '. That needs a fix in the app: tell Claude this message.');
  if (f.fail === 'page') throw new Error('The link opened a Google page instead of the helper. Use the link from 🔗 Toolkit Helper ▸ Show the app\'s link and key, and ' + access);
  if (f.fail === 'unreadable') throw new Error('Google answered, but the app couldn\'t read the reply. Open the Helper link in a new tab: if it says "Toolkit Helper … is running", tell Claude this message; if not, ' + access);
  if (f.fail === 'odd') throw new Error('The helper sent something the app can\'t read (' + f.status + ').');
  const off = new Error('This Mac couldn\'t reach Google\'s script server. Check that it\'s online; on the school network, a filter may be blocking script.google.com.');
  off.unreachable = true;   // 0.6: offline (the copy kept on this Mac stays in use)
  throw off;
}

// ---------- Google sign-in (the test): the app reads the Hub itself ----------
function loadGis() {
  return new Promise((resolve, reject) => {
    if (window.google && google.accounts && google.accounts.oauth2) return resolve();
    const s = document.createElement('script'); s.src = 'https://accounts.google.com/gsi/client'; s.async = true;
    s.onload = () => resolve(); s.onerror = () => reject(new Error('Couldn\'t load Google sign-in (is this computer online?).'));
    document.head.appendChild(s);
  });
}
async function signIn(clientId) {
  await loadGis();
  return new Promise((resolve, reject) => {
    const tc = google.accounts.oauth2.initTokenClient({
      client_id: clientId, scope: SCOPES,
      callback: r => r && r.access_token ? resolve(r.access_token) : reject(new Error(signInWords(r && r.error, r && r.error_description))),
      error_callback: e => reject(new Error(signInWords(e && e.type, e && e.message)))
    });
    tc.requestAccessToken({ prompt: '' });
  });
}
function signInWords(code, detail) {
  if (code === 'popup_closed') return 'The Google window was closed before signing in.';
  if (code === 'popup_failed_to_open') return 'Chrome blocked the Google window: allow pop-ups for this app and try again.';
  if (code === 'access_denied') return 'Google said no (access denied). If the Google window said your administrator blocks the app, that\'s the IT step in Start here; if you pressed Cancel, try again.';
  if (/invalid_client|origin/i.test(String(code) + ' ' + String(detail))) return 'Google doesn\'t know this app\'s address for that Client ID: check Authorized JavaScript origins (Start here, step 4).';
  return 'Sign-in didn\'t work: ' + (detail || code || 'no reason given') + '.';
}
async function google_(url, asText) {
  const r = await fetch(url, { headers: { Authorization: 'Bearer ' + conn.token }, cache: 'no-store' });
  if (r.ok) return asText ? r.text() : r.json();
  let j = {}; try { j = await r.json(); } catch (e) { /* no detail */ }
  const why = j.error ? (j.error.message || '') + ' ' + JSON.stringify(j.error.details || j.error.errors || '') : '';
  if (r.status === 401) throw new Error('The sign-in ran out: sign in again.');
  if (/SERVICE_DISABLED|accessNotConfigured|has not been used in project/i.test(why)) throw new Error('Google says ' + (/drive/i.test(url) ? 'the Google Drive API' : 'the Google Sheets API') + ' isn\'t turned on for your Client ID\'s project (Start here, step 4).');
  if (r.status === 403) throw new Error('Google said no (403). ' + (j.error && j.error.message || ''));
  if (r.status === 404) throw new Error('Google couldn\'t find that ' + (/drive/i.test(url) ? 'file' : 'Teacher Hub') + ': check the link.');
  throw new Error('Google answered ' + r.status + '. ' + (j.error && j.error.message || ''));
}
const qq = s => String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'");
async function driveFind(q) {
  const u = 'https://www.googleapis.com/drive/v3/files?pageSize=20&orderBy=modifiedTime%20desc&supportsAllDrives=true&includeItemsFromAllDrives=true' +
    '&fields=' + encodeURIComponent('files(id,name,parents,modifiedTime)') + '&q=' + encodeURIComponent(q);
  return (await google_(u)).files || [];
}
const driveText = id => google_('https://www.googleapis.com/drive/v3/files/' + encodeURIComponent(id) + '?alt=media&supportsAllDrives=true', true);
/** The Teacher Hub's code, from the Teacher Toolkit folder in Drive (toolkit.json says which file). */
async function hubCodeFromDrive() {
  const kits = await driveFind("name = 'toolkit.json' and trashed = false");
  for (const k of kits) {
    let idx; try { idx = JSON.parse(await driveText(k.id)); } catch (e) { continue; }
    const t = (idx.tools || []).find(x => x.id === 'hub');
    if (!t || !t.code || !k.parents || !k.parents.length) continue;
    const parts = String(t.code).split('/'), file = parts.pop();
    let parent = k.parents[0];
    for (const seg of parts) {
      const f = await driveFind("'" + qq(parent) + "' in parents and name = '" + qq(seg) + "' and mimeType = 'application/vnd.google-apps.folder' and trashed = false");
      if (!f.length) { parent = null; break; }
      parent = f[0].id;
    }
    if (!parent) continue;
    const files = await driveFind("'" + qq(parent) + "' in parents and name = '" + qq(file) + "' and trashed = false");
    if (files.length) return { name: file, path: t.code, version: String(t.version || ''), text: await driveText(files[0].id) };
  }
  throw new Error('Couldn\'t find your Teacher Toolkit folder\'s Teacher Hub code in Drive (Teacher Hub ▸ Code).');
}

// ---------- one interface over both ways in ----------
const via = {
  async hello(R) {
    if (conn.kind === 'helper') { const j = await helperCall('hello', undefined, { stop: R && R.stop }); return j.hub ? Object.assign({ who: j.who || '' }, j.hub, { helper: j.helper, saves: j.saves || [], family: !!j.family }) : null; }
    const j = await google_('https://sheets.googleapis.com/v4/spreadsheets/' + encodeURIComponent(conn.hubId) + '?fields=' + encodeURIComponent('properties(title,timeZone),sheets(properties(title))'));
    return { name: j.properties.title, timeZone: j.properties.timeZone, tabs: (j.sheets || []).map(s => s.properties.title).filter(t => TABS.indexOf(t) >= 0), version: '', who: '' };
  },
  async grid(tabs, R) {
    if (conn.kind === 'helper') return readInPieces(tabs, R);   // 0.3: a list of replies; the worker puts them together
    const fields = 'spreadsheetId,properties(title,timeZone),namedRanges(name,range),sheets(properties(title,sheetId,hidden,gridProperties(rowCount,columnCount,frozenRowCount,frozenColumnCount)),' +
      'data(startRow,startColumn,rowData(values(effectiveValue,formattedValue,userEnteredValue/formulaValue,effectiveFormat/numberFormat/type))))';
    const ranges = tabs.map(t => 'ranges=' + encodeURIComponent("'" + t.replace(/'/g, "''") + "'")).join('&');
    return google_('https://sheets.googleapis.com/v4/spreadsheets/' + encodeURIComponent(conn.hubId) + '?includeGridData=true&' + ranges + '&fields=' + encodeURIComponent(fields));
  },
  async code(R) {
    if (conn.kind === 'helper') { const j = await helperCall('code', { tool: 'hub' }, { stop: R && R.stop }); return { name: j.name, path: j.path, version: j.version, text: j.text }; }
    return hubCodeFromDrive();
  }
};

// ---------- the session: a worker holds the copy and your Hub's code ----------
// 0.6: while your Hub is read in the background, a second worker works the new copy out; it takes over once it's ready.
function makeWorker() {
  const w = new Worker('worker.js');
  w.onmessage = e => {
    const m = e.data || {};
    if (m.op === 'watch' && !m.id) { if (w === S.worker) watchAgain(m.watch); return; }   // 0.5: Students to Watch worked out again after saves
    const a = S.asks.get(m.id); if (!a) return; S.asks.delete(m.id); if (m.op === 'error') a.reject(new Error(m.error)); else a.resolve(m);
  };
  w.onerror = e => { endWorker(w, new Error('The worker stopped: ' + (e.message || 'no reason given'))); };
  return w;
}
function endWorker(w, err) {
  if (!w) return;
  try { w.terminate(); } catch (e) { /* gone */ }
  if (S.worker === w) S.worker = null;
  S.asks.forEach((a, id) => { if (a.w === w) { S.asks.delete(id); a.reject(err || new Error('Stopped.')); } });
}
function startWorker() { stopWorker(); S.worker = makeWorker(); }
function stopWorker() { endWorker(S.worker); }
function askOn(w, msg, ms) {
  return new Promise((resolve, reject) => {
    const id = ++S.n;
    const stop = setTimeout(() => { S.asks.delete(id); endWorker(w); reject(new Error('Working it out took over ' + Math.round((ms || 60000) / 60000) + ' minutes, so it was stopped. Click ↻ Read again.')); }, ms || 60000);
    S.asks.set(id, { w, resolve: v => { clearTimeout(stop); resolve(v); }, reject: e => { clearTimeout(stop); reject(e); } });
    w.postMessage(Object.assign({ id }, msg));
  });
}
function ask(msg, ms) {
  if (!S.worker) return Promise.reject(new Error('Nothing is read yet: click ↻ Read again.'));
  return askOn(S.worker, msg, ms);
}
/**
 * The new copy takes over once what the old one is doing (a pick, a window's call) is done. 0.7: first, `ready` makes
 * the new copy current: what you're in the middle of is carried over and the saves made meanwhile are made on it.
 */
async function swapWorker(w, ready) {
  const old = S.worker, busyOn = x => [...S.asks.values()].some(a => a.w === x);
  for (let i = 0; i < 100 && old && old !== w && busyOn(old); i++) await new Promise(r => setTimeout(r, 100));
  if (ready && (await ready(old && old !== w ? old : null)) === false) { endWorker(w); return false; }   // (dropped meanwhile)
  S.worker = w;
  if (old && old !== w) endWorker(old);
  return true;
}

// ---------- 0.8: a read says what it's waiting on, with a clock (never a silent wait) ----------
const PROG = { gen: -1, t0: 0, text: '', clock: false, timer: 0 };
function progress(gen, text, clock) {
  if (S.gen !== gen) return;
  if (PROG.gen !== gen) Object.assign(PROG, { gen, t0: performance.now() });
  Object.assign(PROG, { text, clock: !!clock });
  paintProgress();
  if (clock && !PROG.timer) PROG.timer = setInterval(paintProgress, 1000);
}
function paintProgress() {
  if (S.gen !== PROG.gen || !PROG.text) return progressEnd();
  say('status', PROG.text + (PROG.clock ? '   ' + mmss(performance.now() - PROG.t0) : ''));
}
function progressEnd(gen) {
  if (gen !== undefined && gen !== PROG.gen) return;
  clearInterval(PROG.timer); PROG.timer = 0; PROG.text = '';
}
/** 0.8: ↻ Read again; while a read is under way it says ↻ Start over, and starts that read over. */
function runLabel() { $('run').textContent = busy && S.readGen === S.gen ? '↻ Start over' : '↻ Read again'; }
function readAgain() {
  if (busy && S.readGen === S.gen) {
    const was = S.readGen;
    S.gen++; cancelRead(); busy = false;
    if (typeof SAVES !== 'undefined' && SAVES.hold === was) { SAVES.hold = 0; if (typeof pumpSaves === 'function') pumpSaves(); }   // (the saves it held go now; the new read waits for them)
  }
  readAll();
}
/** Lets go of a read under way: its requests to your helper, and the worker working it out. */
function cancelRead() {
  if (S.readStop) { S.readStop.abort(); S.readStop = null; }
  if (S.readWorker) { endWorker(S.readWorker, new Error('Stopped.')); S.readWorker = null; }
  progressEnd();
}

/**
 * Reads the tabs the views need, gets your Hub's code, and has a worker work everything out.
 * 0.6: when a copy is already on screen (the one kept on this Mac, or the last read), it stays in use while your Hub
 * is read; saves made meanwhile wait, are made on the new copy too, and go once it has taken over.
 * 0.8: each step is shown with a clock; your Hub's code is asked for alongside the read (not after it); every request
 * has a time limit; the read's timings are kept for the info line.
 */
async function readAll() {
  if ((busy && S.readGen === S.gen) || S.gone) return;   // (a read from before a new start doesn't count)
  if (S.offline) return reconnect();
  const gen = S.gen;
  // 0.5: changes still on their way to your Hub go first (a new copy read now wouldn't have them)
  if (typeof pending === 'function' && pending().length) {
    if (S.sendingFirst === gen) return;   // (already waiting for them: one read after)
    S.sendingFirst = gen;
    progress(gen, 'Sending your last changes to your Hub first…', !S.loaded);
    await new Promise(r => { const w = setInterval(() => { if (!pending().length || !conn || !conn.key || S.offline || S.gen !== gen) { clearInterval(w); r(); } }, 400); });
    if (S.sendingFirst === gen) S.sendingFirst = -1;
    if (S.offline || S.gen !== gen) return;
  }
  busy = true; S.readGen = gen; runLabel();
  const quiet = !!S.loaded && !S.hidden;
  if (quiet && typeof SAVES !== 'undefined') SAVES.hold = gen;
  const t = {}, stopper = new AbortController();
  S.readStop = stopper;
  let w = null;
  const stale = () => S.gen !== gen;
  try {
    // 0.7: family tabs whole with the read (helper 0.7, Family emails in the app on); a 0.5 or 0.6 helper gives one family at a time
    // 0.8: a check in the background first asks your helper what your Hub has now (its tabs, how far each goes, the
    // switches), and reads by that; a first read has that from connecting, moments ago
    const fromHello = h => Object.assign(hub, { saves: h.saves || [], family: !!h.family, version: h.version || hub.version, tabs: h.tabs || hub.tabs, grid: h.grid || hub.grid, named: h.named || hub.named });
    let again = null;
    if (quiet && conn.kind === 'helper') {
      again = await via.hello({ stop: stopper.signal }).catch(() => null);
      if (stale()) return;
      if (again) fromHello(again);
    }
    const whole = conn.kind === 'helper' && !!hub.family && Number(hub.helper) >= 0.7;
    const tabs = TABS.concat(whole ? FAMILY_READ : []).filter(n => !hub.tabs || !hub.tabs.length || hub.tabs.indexOf(n) >= 0);
    const base = quiet ? 'Checking your Hub for changes' : 'Reading your Hub (' + tabs.length + ' tabs)';
    // 0.8: a check in the background reads each tab as far as the copy on screen has it (and on where a tab has grown)
    const R = { stop: stopper.signal, T: t, known: quiet ? S.extents : null, newCode: !!(code && String(code.forHub || '') !== String(hub.version || '')),
      step: what => progress(gen, base + ': ' + what + '…' + (quiet ? ' (keep working: this copy stays in use)' : ''), !quiet) };
    R.step(conn.kind === 'helper' ? 'asking your helper' : 'asking Google');
    const t0 = performance.now();
    // 0.6: your Hub's code again when your Hub's version changed, or it's over 12 hours old (it's kept with the copy).
    // 0.8: asked for alongside the read, not after it
    const askedFor = String(hub.version || '');
    const needCode = !code || (conn.kind === 'helper' && (!hub.version || String(code.forHub || '') !== askedFor || !(Date.now() - (code.at || 0) < 12 * 3600000)));
    let codeDone = !needCode;
    const codeAsk = needCode ? (async () => { const c0 = performance.now(); try { const c = await via.code(R); t.code = performance.now() - c0; return c; } finally { codeDone = true; } })() : null;
    // 0.5: what your helper lets the app do (its Settings may have changed), asked alongside a first read
    const [grid, later, fresh] = await Promise.all([
      via.grid(tabs, R).then(g => { if (!codeDone && !quiet) progress(gen, 'Getting your Hub\'s code…', true); return g; }),
      conn.kind === 'helper' && !again ? via.hello(R).catch(() => null) : Promise.resolve(null),
      codeAsk]);
    if (stale()) return;
    if (later) { again = later; fromHello(later); }
    t.read = performance.now() - t0;
    if (fresh) code = Object.assign(fresh, { forHub: askedFor, at: Date.now() });
    if (!code || (conn.kind === 'helper' && String(code.forHub || '') !== String(hub.version || ''))) {   // (your Hub was updated during the read)
      if (!quiet) progress(gen, 'Getting your Hub\'s code…', true);
      const c0 = performance.now(); code = Object.assign(await via.code(R), { forHub: String(hub.version || ''), at: Date.now() }); t.code = performance.now() - c0;
    }
    // 0.5: with Family emails in the app on (your helper's Settings), your Email Wording comes too (no student data)
    let wording = null;
    if (conn.kind === 'helper' && hub.family && !whole) { try { wording = await helperCall('family', {}, { stop: R.stop }); } catch (e) { wording = null; } }
    const familyIn = whole && !!(again ? again.family : hub.family);   // (switched off meanwhile: the read is used without them)
    if (again && !again.family) S.refused = (S.refused || []).filter(t => FAMILY_READ.indexOf(t) < 0);   // not a helper to update: the switch is off
    if (stale()) return;
    if (!quiet) progress(gen, 'Working it out on this Mac…', true);
    const w0 = performance.now();
    w = makeWorker(); S.readWorker = w;
    const out = await askOn(w, { op: 'load', grid, code: code.text, email: hub.who || '', now: TEST_NOW || undefined, family: !!(hub.family && (familyIn || wording)), wording }, 180000);
    if (stale()) return;
    t.work = performance.now() - w0;
    if (!quiet && typeof closeAllDialogs === 'function') closeAllDialogs();
    // 0.6: the saves made while your Hub was read are made on the new copy too (your Hub doesn't have them yet); 0.7: what
    // you're in the middle of (the student you're on, a family email being drafted) goes over first
    const done = new Set();
    let held = [];
    const swapped = await swapWorker(w, async old => {
      if (old && quiet) { try { const st = await askOn(old, { op: 'state' }, 20000); await askOn(w, { op: 'state', state: st.state }, 20000); } catch (e) { /* the new copy starts fresh */ } }
      for (let k = 0; k < 5; k++) {   // (a save made during these few moments too)
        const more = typeof JOURNAL !== 'undefined' ? JOURNAL.list.filter(x => x.state === 'waiting' && !done.has(x.wid)) : [];
        if (!more.length) break;
        more.forEach(x => done.add(x.wid));
        await askOn(w, { op: 'apply', batches: more.map(x => x.ops) });
      }
      held = typeof JOURNAL !== 'undefined' ? JOURNAL.list.filter(x => done.has(x.wid)) : [];
      return !stale();
    });
    if (S.readWorker === w) S.readWorker = null;
    w = null;   // (in use now, or ended by swapWorker if the app hid or started again meanwhile)
    if (!swapped || stale()) return;
    Object.assign(S, { loaded: out, t, pages: {}, when: new Date(), hidden: false, family: {}, from: 'hub', offline: false, familyWhole: familyIn, extents: R.edges || edgesOf(grid) });
    if (!quiet) S.lastUse = Date.now();
    if (typeof JOURNAL !== 'undefined') { JOURNAL.base = S.when.getTime(); JOURNAL.list = held; }
    if (LOCAL) window.__tkLast = out;   // tests only (served from this computer)
    if (out.watch && out.watch.error) throw new Error('The Hub\'s code stopped: ' + out.watch.error);
    progressEnd(gen);
    say('status', conn.kind === 'signin' ? '✓ Google sign-in works with your account: the app read your Hub and its code without the helper.' : '', conn.kind === 'signin' ? 'ok' : '');
    $('work').hidden = false; $('hidden-sec').hidden = true; $('nav').hidden = false;
    whoLine(); renderInfo();
    if (!quiet || calm()) await show(S.view);
    else S.redraw = true;   // a window, a list or a question is open: the view catches up when it closes
    // 0.6: the new copy kept on this Mac (locked), with the saves still on their way
    keepCopy(grid);
    if (typeof keepLog === 'function') keepLog();
    // 0.7: Family emails in the app was switched on since the last read: once more, with the family tabs (quietly)
    if (!whole && again && again.family && conn.kind === 'helper' && Number(again.helper) >= 0.7) setTimeout(() => { if (S.gen === gen) readAll(); }, 50);
    // 0.8: measuring answered only after the read was done: if it found more than the copy has (rows below a gap of empty
    // rows, new columns), one more check in the background reads to there (once)
    else if (R.lateSizes) R.lateSizes.then(z => {
      if (!z || S.gen !== gen || busy || S.sizedFollow === gen || !S.extents) return;
      const more = (z.tabs || []).filter(x => { const e = S.extents.get(x.tab) || { rows: 0, cols: 0 }; return (x.rows || 0) > Math.max(1, e.rows) || (x.cols || 0) > Math.max(1, e.cols); });
      if (!more.length) return;
      S.sized = new Map((z.tabs || []).map(x => [x.tab, { rows: x.rows || 0, cols: x.cols || 0 }])); S.sizedFollow = gen;
      readAll();
    });
  } catch (e) {
    if (stale() || e.stopped) return;
    stopper.abort();   // 0.8: the rest of this read's requests are let go too
    progressEnd(gen);
    if (e.unreachable && S.loaded) goOffline();
    else if (e.slow && quiet) say('status', 'Checking your Hub for changes stopped, so this copy stays in use. ' + e.message, 'warn');
    else say('status', e.message, 'bad');
  } finally {
    progressEnd(gen);
    if (S.readStop === stopper) S.readStop = null;
    if (w) { if (S.readWorker === w) S.readWorker = null; endWorker(w); }
    if (S.readGen === gen) busy = false;
    runLabel();
    if (typeof SAVES !== 'undefined' && SAVES.hold === gen) { SAVES.hold = 0; if (typeof pumpSaves === 'function') pumpSaves(); }
  }
}
/** Nothing open that a redraw would pull out from under you (a list, the words you're changing, a question). */
function calm() { return $('pop').hidden && $('editpop').hidden && $('qback').hidden; }

// ---------- 0.6: the copy kept on this Mac (vault.js): opens at once, even offline ----------
const helperId = u => { const m = String(u || '').match(/\/s\/([A-Za-z0-9_-]{20,})\/exec/); return m ? m[1] : String(u || ''); };
const connHelperId = () => helperId(conn && (conn.url || (conn.links || [])[0]));
const vaultOn = () => !!(conn && conn.kind === 'helper' && conn.key && typeof VAULT !== 'undefined' && VAULT.ok() && !S.gone);
const sameHub = (a, b) => !!(a && b && (a.id && b.id ? a.id === b.id : a.name === b.name));
const clock = d => d ? d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : '';
const dayClock = d => !d ? '' : (new Date().toDateString() === d.toDateString() ? '' : d.toLocaleDateString([], { weekday: 'short', month: 'numeric', day: 'numeric' }) + ' ') + clock(d);
let sealing = 0;
/** Keeps the copy just read (locked) on this Mac: the tabs as read, your Hub's code, what your Hub is. */
function keepCopy(grid) {
  if (!vaultOn() || !grid || !S.when) return;
  const rec = { helper: connHelperId(), hub: Object.assign({}, hub), grid, code, when: S.when.getTime(), refused: S.refused || [], family: !!S.familyWhole };
  sealing++;
  const g = S.gen;
  setTimeout(() => {
    if (S.gen !== g || !vaultOn()) { sealing--; return; }   // 0.8: forgotten, hidden or started over meanwhile: not kept
    VAULT.seal(conn.key, 'copy', rec).then(() => VAULT.about('copy')).then(a => { S.kept = a; S.keptError = ''; renderKept(); })
      .catch(e => { S.keptError = e.message; renderKept(); }).finally(() => { sealing--; });
  }, 50);
}
/** Opens the copy kept on this Mac (with the changes made since): true if it's on screen. */
async function openFromMac() {
  S.macLocked = false;
  if (!vaultOn()) return false;
  const gen = S.gen, t0 = performance.now();
  let copy = null, log = null;
  try { copy = await VAULT.open(conn.key, 'copy'); }
  catch (e) { if (e.locked) S.macLocked = true; return false; }
  if (!copy || copy.helper !== connHelperId() || !copy.grid || !copy.code) return false;
  try { log = await VAULT.open(conn.key, 'log'); } catch (e) { log = null; }
  const entries = log && log.helper === copy.helper && Array.isArray(log.entries) ? log.entries : [];
  const same = !!log && log.base === copy.when;   // the changes made since this very copy was read
  say('status', 'Opening your Hub from this Mac…');
  const w = makeWorker();
  let out;
  try { out = await askOn(w, { op: 'load', grid: copy.grid, code: copy.code.text, email: copy.hub.who || '', now: TEST_NOW || undefined, family: !!copy.family, wording: null, ops: same ? entries.map(x => x.ops) : [], quick: true }, 180000); }
  catch (e) { endWorker(w); say('status', 'The copy kept on this Mac didn\'t open (' + e.message + '). Reading your Hub instead…'); return false; }
  if (S.gen !== gen) { endWorker(w); return false; }
  await swapWorker(w);
  hub = copy.hub; code = copy.code; S.refused = copy.refused || [];
  Object.assign(S, { loaded: out, t: { mac: performance.now() - t0 }, pages: {}, when: new Date(copy.when), hidden: false, lastUse: Date.now(), family: {}, from: 'mac', familyWhole: !!copy.family, extents: edgesOf(copy.grid) });
  if (typeof restoreJournal === 'function') restoreJournal(copy.when, same ? entries : entries.filter(x => x.state !== 'done'));
  try { S.kept = await VAULT.about('copy'); } catch (e) { S.kept = null; }
  if (LOCAL) window.__tkLast = out;
  $('connect').hidden = true; $('work').hidden = false; $('hidden-sec').hidden = true; $('nav').hidden = false; $('switch').hidden = false;
  say('status', 'Your Hub as of ' + dayClock(S.when) + ', from this Mac. Checking for changes…');
  whoLine(); renderInfo();
  await show(S.view);
  return true;
}
/** Offline: the copy stays in use; the app tries again every minute (and as soon as the Mac says it's back). */
function goOffline() {
  S.offline = true;
  whoLine();
  say('status', offlineWords(), 'warn');
  clearInterval(S.retry); S.retry = setInterval(reconnect, LOCAL ? 2000 : 60000);
  if (typeof renderSaves === 'function') renderSaves();
}
function offlineWords() { return 'Offline: this is your Hub as of ' + dayClock(S.when) + ', kept on this Mac. What you change is kept here (locked) and goes to your Hub when this Mac is back online.'; }
let reconnecting = false;
async function reconnect() {
  if (!S.offline || !conn || reconnecting || S.gone) return;
  reconnecting = true;
  try {
    const h = await via.hello();
    if (!h) return;
    if (!sameHub(hub, h)) return dropCopy(h);
    hub = h; S.offline = false; clearInterval(S.retry);
    whoLine(); say('status', 'Back online: sending what changed, then checking your Hub…');
    if (typeof pumpSaves === 'function') pumpSaves(true);
    readAll();
  } catch (e) { /* still offline: tried again in a minute */ }
  finally { reconnecting = false; }
}
/** The helper now reads a different Hub: the copy kept here (and changes meant for the other Hub) aren't used. */
function dropCopy(h) {
  const lost = typeof JOURNAL !== 'undefined' ? JOURNAL.list.filter(x => x.state === 'waiting').length : 0;
  if (typeof forgetJournal === 'function') forgetJournal();
  stopWorker(); Object.assign(S, { loaded: null, pages: {}, offline: false }); clearInterval(S.retry);
  if (typeof VAULT !== 'undefined') { VAULT.del('copy').catch(() => {}); VAULT.del('log').catch(() => {}); }
  hub = h;
  say('status', 'Your helper now reads ' + h.name + ', not the Hub kept on this Mac' + (lost ? ' (' + lost + ' change' + (lost === 1 ? '' : 's') + ' made for that Hub weren\'t sent)' : '') + '. Reading ' + h.name + '…');
  readAll();
}
function whoLine() {
  if (!hub) { $('who').textContent = ''; return; }
  $('who').textContent = 'Connected to ' + hub.name + (hub.version ? ' (Hub ' + hub.version + ')' : '') + (conn && conn.kind === 'helper' ? ' through your Toolkit Helper' : ' by Google sign-in') + (hub.who ? ' · ' + hub.who : '') +
    (S.offline ? ' · offline: your Hub as of ' + dayClock(S.when) + ' from this Mac' : S.from === 'mac' ? ' · opened from this Mac' : '');
  document.body.classList.toggle('offline', !!S.offline);
}
function renderKept() {
  const k = $('kept'); if (!k) return;
  k.textContent = !vaultOn() ? '' : S.keptError ? '⚠ The copy of your Hub couldn\'t be kept on this Mac: ' + S.keptError
    : S.kept ? '🔒 Kept on this Mac: your Hub as of ' + dayClock(new Date(S.when ? S.when.getTime() : S.kept.at)) + (S.familyWhole ? ', with your family contacts' : '') + ' (' + Math.max(1, Math.round(S.kept.size / 1e5) / 10) + ' MB, locked with your app key), so the app opens at once, even offline.' : '';
}

// ---------- the views ----------
async function show(view) {
  if (!VIEWS[view]) view = 'dashboard';
  S.view = view; store.set('view', view);
  document.querySelectorAll('#nav [data-view]').forEach(b => b.setAttribute('aria-current', b.dataset.view === view ? 'page' : 'false'));
  $('where').textContent = VIEWS[view].replace(/^\S+\s+/, '');
  if (!S.loaded) return;
  const sheet = view !== 'watch';
  $('watch').hidden = sheet; $('sheet').hidden = !sheet; $('fit').hidden = !sheet;
  document.querySelector('main').classList.toggle('wide', sheet);
  if (!sheet) return renderWatch();
  const info = S.loaded.views && S.loaded.views[view];
  if (!info || !info.there) return sheetNote('Your Hub has no ' + VIEWS[view].replace(/^\S+\s+/, '') + ' tab yet. Open your Hub once in Sheets so it finishes setting up, then click ↻ Read again.');
  let page = S.pages[view];
  if (!page) {
    sheetNote('Drawing ' + VIEWS[view].replace(/^\S+\s+/, '') + '…');
    try { page = S.pages[view] = (await ask({ op: 'view', name: view })).page; }
    catch (e) { return sheetNote('The Hub\'s code stopped while drawing this view: ' + e.message, true); }
  }
  if (page && page.locked === 'family' && (S.offline || (S.from === 'mac' && hub && hub.family))) return sheetNote('🔒  Family emails come with the next read of your Hub (Family emails in the app was off at the last one)' + (S.offline ? ', when this Mac is back online.' : '. The app is checking your Hub now.'));
  if (page && page.locked === 'family') return sheetNote('🔒  Family contacts and family emails stay in your Hub. To draft family emails here, open your Toolkit Helper sheet, set Settings ▸ Family emails in the app to On, then click ↻ Read again. The app then gets one student\'s family at a time, only while it\'s open.');
  if (S.view === view) drawPage(page);
}
/** 0.5: after saves, the worker works Students to Watch out again: the list and the views catch up (quietly). */
function watchAgain(w) {
  if (!S.loaded || !w || w.error) return;
  S.loaded.watch = Object.assign({}, S.loaded.watch, w);
  S.pages = {};
  if (S.view === 'watch') return renderWatch();
  const v = S.view, busyNow = !$('pop').hidden || !$('editpop').hidden || !$('qback').hidden;
  if (busyNow || !VIEWS[v]) return;
  ask({ op: 'view', name: v }).then(r => { S.pages[v] = r.page; if (S.view === v && $('pop').hidden && $('editpop').hidden && r.page && !r.page.locked) drawPage(r.page); }).catch(() => { /* the next pick redraws it */ });
}
function sheetNote(text, bad) { const host = $('sheet'); host.textContent = ''; host.appendChild(el('p', 'empty' + (bad ? ' bad' : ''), text)); }
function drawPage(page) {
  const host = $('sheet');
  host.textContent = '';
  const inner = el('div', 'tk-page'); host.appendChild(inner);
  const size = TKdraw.draw(inner, page, { pick: onPick, link: onLink, button: b => onButton(b), edit: (c, r) => onEditCell(c, r) });
  inner.dataset.w = size.width;
  fit();
  const f = page.formulas || {}, gaps = [];
  if (f.unknown && f.unknown.length) gaps.push('not worked out on this Mac yet: ' + f.unknown.join(', '));
  if (f.internal && f.internal.length) gaps.push('a formula the app couldn\'t work out (tell Claude): ' + f.internal[0].slice(0, 160));
  $('viewnote').textContent = gaps.length ? '⚠ In this view, ' + gaps.join('; ') + '.' : '';
}
function fit() {
  const inner = document.querySelector('#sheet .tk-page'); if (!inner) return;
  const w = Number(inner.dataset.w) || 0, avail = $('sheet').clientWidth;
  const z = S.fit && w > avail ? Math.max(0.55, (avail - 4) / w) : 1;
  inner.style.zoom = z;
  $('fit').textContent = S.fit ? 'Actual size' : 'Fit to window';
}
async function pick(a1, value) {
  const view = S.view;
  touch();
  // 0.5: picking a student (Family emails in the app on): that family's contacts first
  const pk = ((S.pages[view] && S.pages[view].pickers) || []).find(p => p.a1 === a1);
  if (pk && pk.who) await ensureFamily(value);
  say('status', 'Working it out…');
  try {
    let answers = [], r;
    for (let k = 0; k < 8; k++) {
      r = await ask({ op: 'pick', name: view, a1, value, answers });
      if (!r.ask) break;
      answers = answers.concat([await askUser(r.ask)]);
    }
    if (r.patch) { queueSave(r.patch, (VIEWS[view] || view).replace(/^\S+\s+/, '') + ': ' + a1); const keep = r.page; S.pages = {}; S.pages[view] = keep; }
    else if (r.page) S.pages[view] = r.page;
    if (r.page && S.view === view) drawPage(r.page);
    (r.dialogs || []).forEach(d => openDialog(d, ''));
    const words = (r.alerts || []).concat(r.toasts || []);
    if (r.refused) toast('That ' + r.refused + ', which the app doesn\'t save yet. Use it in your Hub in Sheets (nothing changed here).', 'bad');
    else if (r.error) toast(r.error, 'bad');
    else if (words.length) toast(words.join('  ·  '));
    say('status', '');
  } catch (e) { say('status', e.message, 'bad'); }
}
/** A dropdown of the Hub's (a student, an hour, a page): the choices in a small list; a long list can be searched. */
function onPick(pk, rect) {
  if (pk.kind === 'checkbox') return pick(pk.a1, !pk.value);
  const pop = $('pop'), list = $('poplist'), find = $('popfind');
  list.textContent = '';
  const fill = q => {
    list.textContent = '';
    const lo = String(q || '').trim().toLowerCase();
    pk.options.filter(o => !lo || o.toLowerCase().indexOf(lo) >= 0).slice(0, 400).forEach(o => {
      const li = el('li', o === pk.value ? 'on' : '', o); li.setAttribute('role', 'option'); li.tabIndex = -1;
      li.addEventListener('click', () => { closePop(); if (o !== pk.value) pick(pk.a1, o); });
      li.addEventListener('keydown', e => { if (e.key === 'Enter') li.click(); });
      list.appendChild(li);
    });
    if (!list.firstChild) list.appendChild(el('li', 'none', 'No match'));
  };
  find.hidden = pk.options.length <= 10; find.value = '';
  fill('');
  pop.hidden = false;
  const W = Math.max(220, Math.min(360, rect.width + 40));
  pop.style.width = W + 'px';
  pop.style.left = Math.max(8, Math.min(window.innerWidth - W - 8, rect.left)) + 'px';
  const below = rect.bottom + 4, h = pop.offsetHeight;
  pop.style.top = (below + h < window.innerHeight - 8 ? below : Math.max(8, rect.top - h - 4)) + 'px';
  find.oninput = () => fill(find.value);
  find.onkeydown = e => { if (e.key === 'Enter') { const first = list.querySelector('li:not(.none)'); if (first) first.click(); } if (e.key === 'ArrowDown') { const first = list.querySelector('li'); if (first) first.focus(); e.preventDefault(); } };
  (find.hidden ? (list.querySelector('li.on') || list.firstChild) : find).focus();
}
function closePop() { $('pop').hidden = true; if (typeof catchUp === 'function') setTimeout(catchUp, 0); }
/** A link inside a view: a tab of your Hub the app shows opens that view (a student's name opens their Student Overview). */
function onLink(url, text) {
  const m = /#gid=(\d+)/.exec(String(url || ''));
  if (!m || !S.loaded) return;
  const gid = Number(m[1]), view = Object.keys(S.loaded.views || {}).find(k => S.loaded.views[k].gid === gid);
  if (!view) { if (/^https:\/\/docs\.google\.com\//.test(url)) window.open(url, '_blank', 'noopener'); else say('status', 'That link opens a tab of your Hub the app doesn\'t show yet: open your Hub in Sheets for it.'); return; }
  if (view === 'student' && text && S.view !== 'student') return openStudent(String(text).trim());
  show(view);
}
async function openStudent(name) {
  await show('student');
  if (!S.pages.student) return;
  const p = (S.pages.student.pickers || []).find(x => x.a1 === 'H1');
  if (p && p.value === name) return;
  await pick('H1', name);
}

// ---------- Students to Watch (worked out once per read; the views show the same list) ----------
function renderWatch() {
  const out = S.loaded.watch || {}, H = out.headers || [], col = n => H.indexOf(n);
  const rows = (out.rows || []).filter(r => r[col('Student')]);
  const hourSel = $('hour'), keep = hourSel.value, hours = [...new Set(rows.map(r => String(r[col('Period')])))].sort();
  hourSel.textContent = ''; hourSel.appendChild(new Option('All hours', ''));
  hours.forEach(h => hourSel.appendChild(new Option(h, h))); hourSel.value = hours.indexOf(keep) >= 0 ? keep : '';
  const find = $('find').value.trim().toLowerCase(), hour = hourSel.value;
  const shown = rows.filter(r => (!hour || String(r[col('Period')]) === hour) && (!find || String(r[col('Student')]).toLowerCase().indexOf(find) >= 0));
  const high = rows.filter(r => r[col('Level')] === 'High').length;
  next(rows.length ? rows.length + ' student-hour' + (rows.length === 1 ? '' : 's') + ' to watch' + (high ? ', ' + high + ' High' : '') + ' · worked out ' + S.when.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : 'No one is flagged right now.', rows.length ? '' : 'ok');
  const list = $('list'); list.textContent = '';
  if (!shown.length) { list.appendChild(el('p', 'empty', rows.length ? 'No one matches.' : 'No one is flagged. The Hub flags students by the limits in its Settings (🚩 Students to Watch).')); return; }
  ['High', 'Medium', 'Low'].forEach(level => {
    const mine = shown.filter(r => r[col('Level')] === level);
    if (!mine.length) return;
    const g = el('div', 'group ' + level.toLowerCase()); g.appendChild(el('span', '', level)); g.appendChild(el('span', '', mine.length)); list.appendChild(g);
    mine.forEach(r => list.appendChild(studentRow(r, col)));
  });
}
function studentRow(r, col) {
  const d = el('details', 'stu'), s = el('summary');
  const gl = r[col('Grade level')], name = String(r[col('Student')]);
  s.appendChild(el('span', 'name', name));
  s.appendChild(el('span', 'hour', r[col('Period')]));
  s.appendChild(el('span', 'short', r[col('In short')] || ''));
  s.appendChild(el('span', 'pts', (r[col('Points')] || 0) + ' pt' + (r[col('Points')] === 1 ? '' : 's')));
  d.appendChild(s);
  const dl = el('dl', 'more');
  const add = (label, node) => { if (!node) return; dl.appendChild(el('dt', '', label)); const dd = el('dd'); if (typeof node === 'string') dd.textContent = node; else dd.appendChild(node); dl.appendChild(dd); };
  const ul = (text, sep) => { const items = String(text || '').split(sep).map(x => x.trim()).filter(Boolean); if (!items.length) return null; const u = el('ul'); items.forEach(x => u.appendChild(el('li', '', x))); return u; };
  add('Why', ul(r[col('Flags')], ' · '));
  add('Next steps', r[col('Suggested next steps')] ? String(r[col('Suggested next steps')]) : null);
  add('Supports', r[col('Supports in place')] ? String(r[col('Supports in place')]) : null);
  const contact = fmtDay(r[col('Last parent contact')]), positive = fmtDay(r[col('Last positive note')]);
  add('Last contact', contact || positive ? (contact ? 'Family ' + contact : 'No family contact logged') + (positive ? ' · positive note ' + positive : '') : null);
  if (gl) add('Grade level', String(gl));
  const open = el('button', 'link', 'Open ' + name.split(' ')[0] + '’s Student Overview');
  open.type = 'button'; open.addEventListener('click', () => openStudent(name));
  add('', open);
  d.appendChild(dl);
  return d;
}

// ---------- what was read, how long it took, and the check against your Hub ----------
function renderInfo() {
  const out = S.loaded, t = S.t, tm = $('times');
  tm.textContent = '';
  const part = (label, ms) => { if (ms === undefined) return; tm.appendChild(document.createTextNode(label + ' ')); tm.appendChild(el('b', '', secs(ms))); tm.appendChild(document.createTextNode('   ·   ')); };
  part('Opened from this Mac', t.mac); part('Read from Google', t.read); part('Your Hub\'s code', t.code); part('Worked out on this Mac', t.work);
  tm.appendChild(document.createTextNode((out.cells || 0).toLocaleString() + ' cells, code from ' + (code && code.name || 'your Toolkit folder') + ' · read ' + dayClock(S.when)));
  // 0.8: how the read went, so the slow part can be found (your helper's own time comes from a 0.8 helper)
  if (t.pieces) {
    const way = t.how === 'known' ? 'each tab as far as the copy on this Mac went, and on where one had grown (no waiting to measure)'
      : t.how === 'grid' ? 'measuring took over ' + Math.round(FIRST_WAIT / 1000) + ' s, so each tab was read from its top'
      : 'measuring each tab ' + secs(t.sizes || 0) + (t.sizesHelper ? ' (your helper ' + secs(t.sizesHelper) + ')' : '');
    const along = t.how === 'measured' ? '' : t.sizes !== undefined ? ' · measuring, alongside: ' + secs(t.sizes) + (t.sizesHelper ? ' (your helper ' + secs(t.sizesHelper) + ')' : '') : t.sizesOpen ? ' · measuring, alongside: no answer in ' + secs(t.sizesOpen) : '';
    tm.appendChild(el('div', 'how', 'How the read went: ' + way + ' · ' + t.pieces + (t.pieces === 1 ? ' piece' : ' pieces') + (t.rounds > 1 ? ' in ' + t.rounds + ' rounds' : '') + ', ' + AT_ONCE + ' at a time, ' + secs(t.piecesMs) +
      ' (the slowest ' + secs(t.slowest) + (t.piecesHelper ? '; your helper ' + secs(t.piecesHelper / t.pieces) + ' a piece on average' : '') + ')' + along +
      (t.retries ? ' · ' + t.retries + ' asked again (no answer in time)' : '') + ' · ' + (t.bytes / 1e6).toFixed(1) + ' MB'));
  }
  if (out.replayed && out.replayed.conflicts) tm.appendChild(el('div', '', out.replayed.conflicts + ' change' + (out.replayed.conflicts === 1 ? '' : 's') + ' made since that read didn\'t fit the copy any more; your Hub has what was saved, and the next read shows it.'));
  if (hub.version && code && code.version && String(hub.version) !== String(code.version)) tm.appendChild(el('div', '', 'Your Hub runs ' + hub.version + '; this used the code for ' + code.version + ' from your Toolkit folder.'));
  if (out.macTz && out.tz && out.macTz !== out.tz) tm.appendChild(el('div', '', 'This Mac\'s time zone (' + out.macTz + ') isn\'t your Hub\'s (' + out.tz + '): dates near midnight may land on the other day.'));
  if (S.refused && S.refused.length) tm.appendChild(el('div', '', 'Your helper didn\'t hand over: ' + S.refused.join(', ') + '. Update the helper (Toolkit App, Start here).'));
  const miss = (out.watch && out.watch.missingTabs || []).filter(n => TABS.indexOf(n) < 0);
  if (miss.length) tm.appendChild(el('div', '', 'Your Hub\'s code also asked for ' + miss.join(', ') + ', which the app doesn\'t read yet (tell Claude).'));
  renderCheck();
  renderKept();
}
function renderCheck() {
  const box = $('check'), list = (S.loaded.check || []).filter(Boolean), badge = $('checkbadge');
  box.textContent = ''; badge.hidden = true;
  if (!list.length) return;
  const parts = [], differ = [];
  list.forEach(c => {
    if (c.error) { parts.push(c.view + ': not checked (' + c.error.slice(0, 120) + ')'); return; }
    if (!c.checked && c.other) { parts.push(c.title + ': not checked (your Hub\'s tab was drawn by other code: open it once in Sheets)'); return; }
    parts.push(c.title + ' ' + c.same + ' of ' + c.checked + (c.clock ? ' (' + c.clock + ' use the clock, so they aren\'t compared)' : ''));
    c.differ.forEach(d => differ.push(Object.assign({ title: c.title }, d)));
  });
  const head = el('div', differ.length ? 'warnline' : 'okline', (differ.length ? '⚠ Formula check: ' + differ.length + ' cell' + (differ.length === 1 ? '' : 's') + ' differ from your Hub. ' : '✓ Formula check: the formulas worked out on this Mac match your Hub. ') + parts.join(' · ') + '.');
  box.appendChild(head);
  badge.hidden = false; badge.className = 'checkbadge ' + (differ.length ? 'warn' : 'ok');
  badge.textContent = differ.length ? '⚠ ' + differ.length + ' cell' + (differ.length === 1 ? '' : 's') + ' differ from your Hub' : '✓ Matches your Hub';
  badge.title = head.textContent;
  if (!differ.length) return;
  const more = el('details', 'checkmore'), sum = el('summary', '', 'Where they differ (cell and functions: safe to send to Claude)');
  more.appendChild(sum);
  const tb = el('table', 'difftab'), hr = el('tr');
  ['View', 'Formula in', 'First different cell', 'Functions', ''].forEach(h => hr.appendChild(el('th', '', h)));
  tb.appendChild(hr);
  differ.forEach(d => { const tr = el('tr'); [d.title, d.cell, d.at, d.fns, d.today ? 'uses today\'s date' : ''].forEach(v => tr.appendChild(el('td', '', v))); tb.appendChild(tr); });
  more.appendChild(tb);
  const vals = el('button', 'link', 'Show the values too (student information: only on this screen)');
  vals.type = 'button';
  vals.addEventListener('click', () => {
    vals.remove();
    const t2 = el('table', 'difftab'), h2 = el('tr');
    ['Cell', 'Worked out on this Mac', 'Your Hub shows'].forEach(h => h2.appendChild(el('th', '', h)));
    t2.appendChild(h2);
    differ.forEach(d => { const tr = el('tr'); [d.at, d.ours, d.theirs].forEach(v => tr.appendChild(el('td', 'val', v))); t2.appendChild(tr); });
    more.appendChild(t2);
  });
  more.appendChild(vals);
  box.appendChild(more);
}

// ---------- keeping student data safe: hidden after a while without use ----------
function touch() { S.lastUse = Date.now(); }
function hideData(why) {
  S.gen++;   // 0.6: a read under way is dropped
  cancelRead(); stopWorker();
  Object.assign(S, { loaded: null, pages: {}, hidden: true });
  busy = false; runLabel();
  if (typeof SAVES !== 'undefined') { SAVES.hold = 0; if (typeof pumpSaves === 'function') pumpSaves(); }
  ['sheet', 'list', 'times', 'check', 'viewnote'].forEach(id => { $(id).textContent = ''; });
  $('checkbadge').hidden = true;
  closePop();
  $('work').hidden = true; $('nav').hidden = true; $('hidden-sec').hidden = false;
  $('hidden-why').textContent = why;
  if (typeof closeAllDialogs === 'function') closeAllDialogs();
  ['menupop', 'savepop', 'editpop', 'printback'].forEach(id => { $(id).hidden = true; });
  $('printpages').textContent = '';   // 0.6: a page to print holds student data too
  // asked for each time: forgotten too (0.5: once the changes still on their way to your Hub are sent)
  const forget = () => { if (conn && conn.kind === 'helper' && store.get('rememberKey') === 'no') conn.key = ''; };
  if (typeof pending === 'function' && pending().length) { const w = setInterval(() => { if (!pending().length) { clearInterval(w); if (S.hidden) forget(); } }, 1000); } else forget();
}
function checkIdle() {
  if (S.loaded && !S.hidden && Date.now() - S.lastUse > IDLE_MS) hideData('Your Hub was hidden after ' + (IDLE_MS < 60000 ? 'a few seconds' : Math.round(IDLE_MS / 60000) + ' minutes') + ' without use, and nothing about students is left in this window' +
    (vaultOn() ? ' (the copy kept on this Mac stays locked with your app key).' : '.'));
}
async function showAgain() {
  if (S.gone) { try { sessionStorage.setItem('tk.take', '1'); } catch (e) { /* private window */ } location.reload(); return; }   // 0.6: this window takes over
  if (conn && conn.kind === 'helper' && !conn.key) { $('hidden-sec').hidden = true; showConnect('Type the app key to show your Hub again (you chose not to keep it on this Mac).'); $('helper-key').focus(); return; }
  if (!conn) { $('hidden-sec').hidden = true; return showConnect(''); }
  $('hidden-sec').hidden = true; $('work').hidden = false; $('nav').hidden = false;
  if (conn.kind === 'helper') { try { await connect(conn, 'status'); } catch (e) { say('status', e.message, 'bad'); } return; }   // 0.6: from this Mac at once, then your Hub
  await readAll();
}

// ---------- connecting ----------
async function connect(c, msgId, opened) {
  S.gen++; cancelRead(); conn = c; code = null; S.offline = false; S.from = ''; clearInterval(S.retry);
  // 0.6: the copy kept on this Mac first (at once, even offline), then your Hub
  const fromMac = await openFromMac().catch(() => false);
  if (fromMac && opened) opened();   // the key opened the copy kept here: it's the right key
  if (!fromMac) say(msgId, 'Connecting…');
  let h;
  try { h = await via.hello(); }
  catch (e) {
    if (fromMac && e.unreachable) { goOffline(); return; }
    if (fromMac && /^Wrong key\./.test(e.message)) {   // a new key was made in your helper: this one opens nothing any more, here either
      S.gen++; stopWorker(); Object.assign(S, { loaded: null, pages: {}, from: '' });
      if (typeof forgetJournal === 'function') forgetJournal();
      try { await VAULT.del('copy'); await VAULT.del('log'); } catch (err) { /* nothing kept */ }
      ['sheet', 'list', 'times', 'check', 'viewnote', 'kept'].forEach(id => { $(id).textContent = ''; });
      throw e;
    }
    if (fromMac) { say('status', e.message, 'bad'); return; }   // the copy stays on screen
    if (e.unreachable && S.macLocked) throw new Error('That app key doesn\'t open the copy of your Hub kept on this Mac, and this Mac is offline, so your helper can\'t check it. Check the key (🔗 Toolkit Helper ▸ Show the app\'s link and key).');
    throw e;
  }
  if (!h) throw new Error('The helper isn\'t connected to a Teacher Hub yet: 🔗 Toolkit Helper ▸ Connect my Teacher Hub.');
  if (fromMac && !sameHub(hub, h)) { dropCopy(h); return; }
  if (S.macLocked) {   // the key works with your helper but not on the copy here (a new key): the copy is made again
    S.macLocked = false;
    if (typeof forgetJournal === 'function') forgetJournal();
    VAULT.del('copy').catch(() => {}); VAULT.del('log').catch(() => {});
  }
  hub = h;
  if (opened) opened();
  $('connect').hidden = true; $('work').hidden = false; $('switch').hidden = false; $('hidden-sec').hidden = true; $('nav').hidden = false;   // ↻ Read again stays at hand, even if a read fails
  whoLine();
  if (typeof pumpSaves === 'function') pumpSaves(true);   // 0.6: changes kept here from before go first
  readAll();
}
function showConnect(text, tone) {
  $('connect').hidden = false; $('work').hidden = true; $('nav').hidden = true; $('where').textContent = 'Connect';
  say('connect-msg', text || '', tone);
}

document.addEventListener('DOMContentLoaded', () => {
  $('ver').textContent = APP_VERSION + ' · beta';
  $('helper-url').value = store.get('helperUrl'); $('helper-key').value = store.get('helperKey');
  $('remember').checked = store.get('rememberKey') !== 'no';
  $('client-id').value = store.get('clientId'); $('hub-link').value = store.get('hubLink');
  S.view = VIEWS[store.get('view')] ? store.get('view') : 'dashboard';
  $('helper-form').addEventListener('submit', async e => {
    e.preventDefault();
    const links = helperLinks($('helper-url').value), key = $('helper-key').value.trim(), keep = $('remember').checked;
    if (!links.length) return say('connect-msg', 'That doesn\'t look like a helper link: it starts with https://script.google.com/ and ends with /exec.', 'bad');
    if (!key) return say('connect-msg', 'Paste the App key too (🔗 Toolkit Helper ▸ Show the app\'s link and key).', 'bad');
    // 0.2: either form of the link works (with your school's domain in it or without); the one that answers is kept
    // 0.4: the key is kept on this Mac only if you leave "Remember the key" ticked
    // 0.6: kept as soon as the key proves itself (it opened the copy kept here, or your helper took it)
    const remember = () => { store.set('helperUrl', conn.url); store.set('way', 'helper'); store.set('rememberKey', keep ? '' : 'no'); store.set('helperKey', keep ? key : ''); if (!keep) $('helper-key').value = ''; };
    try { await connect({ kind: 'helper', url: links[0], links, key }, 'connect-msg', remember); }
    catch (err) { showConnect(err.message, 'bad'); }
  });
  $('signin-form').addEventListener('submit', async e => {
    e.preventDefault();
    const clientId = $('client-id').value.trim(), hubId = hubIdFrom($('hub-link').value.trim());
    if (!/\.apps\.googleusercontent\.com$/.test(clientId)) return say('connect-msg', 'A Client ID ends with .apps.googleusercontent.com.', 'bad');
    if (!hubId) return say('connect-msg', 'Paste your Teacher Hub\'s link (from the address bar when it\'s open).', 'bad');
    try {
      say('connect-msg', 'Signing in with Google…');
      const token = await signIn(clientId);
      store.set('clientId', clientId); store.set('hubLink', $('hub-link').value.trim());
      await connect({ kind: 'signin', token, hubId, clientId }, 'connect-msg');
      store.set('way', 'signin');
    } catch (err) { showConnect(err.message, 'bad'); }
  });
  document.querySelectorAll('#nav [data-view]').forEach(b => b.addEventListener('click', () => show(b.dataset.view)));
  $('run').addEventListener('click', () => readAgain());   // 0.8: during a read, it starts it over
  $('fit').addEventListener('click', () => { S.fit = !S.fit; fit(); });
  window.addEventListener('resize', () => fit());
  $('hour').addEventListener('change', () => S.loaded && renderWatch());
  $('find').addEventListener('input', () => S.loaded && renderWatch());
  $('show-again').addEventListener('click', () => showAgain());
  $('switch').addEventListener('click', () => { S.gen++; cancelRead(); stopWorker(); clearInterval(S.retry); Object.assign(S, { loaded: null, pages: {}, offline: false, from: '' }); conn = null; hub = null; code = null; ['sheet', 'list', 'times', 'check', 'viewnote', 'kept'].forEach(id => { $(id).textContent = ''; }); $('who').textContent = ''; $('switch').hidden = true; showConnect(''); });
  $('forget').addEventListener('click', async () => {
    const waiting = typeof pending === 'function' ? pending().length : 0;
    if (!confirm('Forget the helper link, key, Client ID and Hub link on this Mac, and erase the copy of your Hub kept here?' +
      (waiting ? ' ' + waiting + ' change' + (waiting === 1 ? '' : 's') + ' haven\'t reached your Hub yet and will be lost.' : '') + ' (Your sheets don\'t change.)')) return;
    S.gen++; S.gone = true; cancelRead(); stopWorker(); store.clear();
    // 0.8: a copy or a list of changes still being locked away is let finish first, so nothing is kept after this
    for (let i = 0; i < 60 && (sealing || (typeof logging !== 'undefined' && logging)); i++) await new Promise(r => setTimeout(r, 50));
    try { if (typeof VAULT !== 'undefined') await VAULT.clearAll(); } catch (e) { /* nothing kept */ }
    location.reload();
  });
  window.addEventListener('online', () => { if (S.offline) reconnect(); else if (typeof pumpSaves === 'function') pumpSaves(true); });
  document.addEventListener('click', e => { if (!$('pop').hidden && !$('pop').contains(e.target) && !e.target.closest('.tk-pick')) closePop(); }, true);
  document.addEventListener('keydown', e => { if (e.key === 'Escape') closePop(); });
  ['pointerdown', 'keydown', 'wheel', 'touchstart'].forEach(k => document.addEventListener(k, touch, { passive: true, capture: true }));
  document.addEventListener('visibilitychange', () => { if (!document.hidden) checkIdle(); });
  setInterval(checkIdle, LOCAL ? 1000 : 15000);
  // a helper that's already set up connects by itself (with the key, if you chose to keep it). 0.6: one window at a time
  let take = false;
  try { take = sessionStorage.getItem('tk.take') === '1'; sessionStorage.removeItem('tk.take'); } catch (e) { take = false; }
  holdWindow(take).then(mine => {
    if (!mine) return;
    if (store.get('way') === 'helper' && store.get('helperUrl') && store.get('helperKey')) $('helper-form').requestSubmit();
    else if (store.get('way') === 'helper' && store.get('helperUrl')) { say('connect-msg', 'Type the app key to open your Hub (you chose not to keep it on this Mac).'); $('helper-key').focus(); }
  });
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || (LOCAL && QS.get('sw')))) navigator.serviceWorker.register('sw.js').catch(() => { /* runs fine without it */ });
  if (typeof VAULT !== 'undefined' && VAULT.ok()) VAULT.persist();
});

// ---------- 0.6: one window at a time (two would each send the same changes and keep their own copy) ----------
function holdWindow(take) {
  if (!navigator.locks) return Promise.resolve(true);
  return new Promise(resolve => {
    navigator.locks.request('toolkit-app-window', take ? { steal: true } : { ifAvailable: true }, lock => {
      if (!lock) { resolve(false); elsewhere(false); return; }
      resolve(true);
      return new Promise(() => { /* kept while this window is open */ });
    }).catch(() => elsewhere(true));   // another window took over
  });
}
function elsewhere(taken) {
  S.gone = true; S.gen++; cancelRead();
  stopWorker(); clearInterval(S.retry);
  Object.assign(S, { loaded: null, pages: {}, hidden: true });
  if (typeof closeAllDialogs === 'function') closeAllDialogs();
  ['sheet', 'list', 'times', 'check', 'viewnote', 'kept', 'printpages'].forEach(id => { $(id).textContent = ''; });
  ['menupop', 'savepop', 'editpop', 'printback', 'pop'].forEach(id => { $(id).hidden = true; });
  $('connect').hidden = true; $('work').hidden = true; $('nav').hidden = true; $('hidden-sec').hidden = false;
  $('hidden-why').textContent = taken ? 'The Toolkit App opened in another window, so this one stepped aside (two windows would each send the same changes).' : 'The Toolkit App is already open in another window.';
  $('show-again').textContent = 'Use this window instead';
}
