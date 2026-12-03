// Toolkit App · app.js
// Connects to your Teacher Hub (through your Toolkit Helper, or by signing in with Google), reads a copy of the tabs
// a job needs, and runs the Hub's own code on that copy in a worker on this computer. Read-only.
// Kept on this computer: only the connection details below (in this browser's storage). Never student data.
'use strict';
const APP_VERSION = '0.3';
const JOB = {
  watch: {
    title: 'Students to Watch',
    tabs: ['Settings', 'Roster', 'Notes', 'Grades', 'Gradebook', 'Grade Categories', 'Departure Log', 'Accommodations', 'Flag Changes',
      'Student Info', 'Supports', 'Attendance', 'Logger Log', 'Hall Pass', 'Students to Watch']
  }
};
const SCOPES = 'https://www.googleapis.com/auth/spreadsheets.readonly https://www.googleapis.com/auth/drive.readonly';
const $ = id => document.getElementById(id);
// served from this computer (testing): a stand-in helper on the same address is allowed, and ?now= fixes the clock
const LOCAL = location.hostname === 'localhost' || location.hostname === '127.0.0.1';
const TEST_NOW = LOCAL ? Number(new URLSearchParams(location.search).get('now')) || 0 : 0;
const store = {
  get: k => { try { return localStorage.getItem('tk.' + k) || ''; } catch (e) { return ''; } },
  set: (k, v) => { try { if (v) localStorage.setItem('tk.' + k, v); else localStorage.removeItem('tk.' + k); } catch (e) { /* private window */ } },
  clear: () => { try { Object.keys(localStorage).filter(k => k.indexOf('tk.') === 0).forEach(k => localStorage.removeItem(k)); } catch (e) { /* nothing kept */ } }
};

let conn = null;          // { kind: 'helper', url, key } or { kind: 'signin', token, hubId, clientId }
let hub = null;           // what the Hub is: { name, version, timeZone, tabs, who }
let code = null;          // the Hub's code, kept in memory for this window only
let busy = false, last = null;

// ---------- small helpers ----------
const secs = ms => ms < 1000 ? (ms / 1000).toFixed(2) + ' s' : (ms / 1000).toFixed(1) + ' s';
const say = (id, text, tone) => { const el = $(id); el.textContent = text || ''; el.className = 'msg' + (tone ? ' ' + tone : ''); };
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
/** One signed request to one link: { j } (the helper's JSON) or { fail } saying what went wrong. */
async function askHelper(url, action, extra) {
  const once = new Uint8Array(12); crypto.getRandomValues(once);
  const t = String(TEST_NOW || Date.now()), n = hexOf(once), d = extra ? b64url(JSON.stringify(extra)) : '';
  const s = await signText(conn.key, ['2', action, t, n, d].join('|'));
  const blocked = [], onBlock = e => blocked.push(e.blockedURI || '');
  document.addEventListener('securitypolicyviolation', onBlock);
  let res = null;
  try { res = await fetch(url + '?' + new URLSearchParams({ v: '2', a: action, t, n, d, s }), { method: 'GET', redirect: 'follow', cache: 'no-store', credentials: 'omit' }); }
  catch (e) { res = null; }
  if (!res) await new Promise(r => setTimeout(r, 80));   // a blocked address is reported just after the failure
  document.removeEventListener('securitypolicyviolation', onBlock);
  if (!res) {
    if (blocked.length) return { fail: 'blocked', host: hostOf(blocked[0]) };
    let reachable = false;
    try { await fetch(url, { mode: 'no-cors', cache: 'no-store', credentials: 'omit' }); reachable = true; } catch (e) { reachable = false; }
    return { fail: reachable ? 'unreadable' : 'unreachable' };
  }
  const text = await res.text();
  let j = null; try { j = JSON.parse(text); } catch (e) { /* not JSON */ }
  if (j) return { j };
  const old = text.match(/Toolkit Helper (\S+) is running/);
  if (old) return { fail: 'old', version: old[1] };
  return { fail: /<html/i.test(text) ? 'page' : 'odd', status: res.status };
}
// 0.3: a real Hub is too big for one answer (Apps Script gave out after 48 seconds), so the app asks how big each tab
// is, then reads it in pieces of up to PIECE cells, AT_ONCE at a time. The worker puts the pieces back together
// (TK.grid.toBook reads a list of replies). ?piece= (served from this computer only) makes pieces small for tests.
const PIECE = (LOCAL && Number(new URLSearchParams(location.search).get('piece'))) || 20000, AT_ONCE = 3;
async function readInPieces(tabs) {
  const sz = await helperCall('sizes', { tabs }), pieces = [];
  (sz.tabs || []).forEach(t => {
    const cols = Math.max(1, t.cols || 0), rows = Math.max(1, t.rows || 0), per = Math.max(1, Math.floor(PIECE / cols));
    for (let r0 = 1; r0 <= rows; r0 += per) pieces.push({ tab: t.tab, r0, r1: Math.min(rows, r0 + per - 1), c1: cols });
  });
  const asks = []; let cur = [], n = 0;
  pieces.forEach(p => {
    const c = (p.r1 - p.r0 + 1) * p.c1;
    if (cur.length && (n + c > PIECE || cur.length >= 40)) { asks.push(cur); cur = []; n = 0; }
    cur.push(p); n += c;
  });
  if (cur.length) asks.push(cur);
  const parts = new Array(asks.length);
  let nextAsk = 0, done = 0;
  const show = () => say('status', 'Reading your Hub: ' + done + ' of ' + asks.length + (asks.length === 1 ? ' piece…' : ' pieces…'));
  show();
  async function asker() {
    while (nextAsk < asks.length) { const i = nextAsk++; parts[i] = (await helperCall('grid', { pieces: asks[i] })).spreadsheet; done++; show(); }
  }
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, asks.length) }, asker));
  return parts;
}

async function helperCall(action, extra) {
  const links = conn.links || [conn.url], fails = [];
  for (const url of links) {
    const r = await askHelper(url, action, extra);
    if (r.j) {
      if (conn.links) { conn.url = url; conn.links = null; }   // the way that works, from now on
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
  if (f.fail === 'unreadable' && doing && !conn.links) throw new Error('Google stopped your helper while it was ' + doing + ' (in Apps Script, Executions shows it as Failed). Click ↻ Work it out again; if it happens again, tell Claude what Executions says.');
  if (f.fail === 'blocked' && /^accounts\.google\.com$/.test(f.host)) throw new Error('Google asked for a sign-in, so the helper isn\'t open to the app: ' + access);
  if (f.fail === 'blocked') throw new Error('The app stopped Google sending it to ' + f.host + '. That needs a fix in the app: tell Claude this message.');
  if (f.fail === 'page') throw new Error('The link opened a Google page instead of the helper. Use the link from 🔗 Toolkit Helper ▸ Show the app\'s link and key, and ' + access);
  if (f.fail === 'unreadable') throw new Error('Google answered, but the app couldn\'t read the reply. Open the Helper link in a new tab: if it says "Toolkit Helper … is running", tell Claude this message; if not, ' + access);
  if (f.fail === 'odd') throw new Error('The helper sent something the app can\'t read (' + f.status + ').');
  throw new Error('This Mac couldn\'t reach Google\'s script server. Check that it\'s online; on the school network, a filter may be blocking script.google.com.');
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
  async hello() {
    if (conn.kind === 'helper') { const j = await helperCall('hello'); return j.hub ? Object.assign({ who: j.who || '' }, j.hub, { helper: j.helper }) : null; }
    const j = await google_('https://sheets.googleapis.com/v4/spreadsheets/' + encodeURIComponent(conn.hubId) + '?fields=' + encodeURIComponent('properties(title,timeZone),sheets(properties(title))'));
    return { name: j.properties.title, timeZone: j.properties.timeZone, tabs: (j.sheets || []).map(s => s.properties.title), version: '', who: '' };
  },
  async grid(tabs) {
    if (conn.kind === 'helper') return readInPieces(tabs);   // 0.3: a list of replies; the worker puts them together
    const fields = 'spreadsheetId,properties(title,timeZone),sheets(properties(title,sheetId,hidden,gridProperties(rowCount,columnCount,frozenRowCount,frozenColumnCount)),' +
      'data(startRow,startColumn,rowData(values(effectiveValue,formattedValue,userEnteredValue/formulaValue,effectiveFormat/numberFormat/type))))';
    const ranges = tabs.map(t => 'ranges=' + encodeURIComponent("'" + t.replace(/'/g, "''") + "'")).join('&');
    return google_('https://sheets.googleapis.com/v4/spreadsheets/' + encodeURIComponent(conn.hubId) + '?includeGridData=true&' + ranges + '&fields=' + encodeURIComponent(fields));
  },
  async code() {
    if (conn.kind === 'helper') { const j = await helperCall('code', { tool: 'hub' }); return { name: j.name, path: j.path, version: j.version, text: j.text }; }
    return hubCodeFromDrive();
  }
};

// ---------- the work: a worker runs the Hub's own code on the copy ----------
function runWorker(job) {
  return new Promise((resolve, reject) => {
    const w = new Worker('worker.js');
    const stop = setTimeout(() => { w.terminate(); reject(new Error('Working it out took over 2 minutes, so it was stopped.')); }, 120000);
    w.onmessage = e => { clearTimeout(stop); w.terminate(); resolve(e.data); };
    w.onerror = e => { clearTimeout(stop); w.terminate(); reject(new Error('The worker stopped: ' + (e.message || 'no reason given'))); };
    w.postMessage(job);
  });
}

async function workItOut() {
  if (busy) return;
  busy = true; $('run').disabled = true;
  const t = {};
  try {
    let tabs = JOB.watch.tabs.filter(n => !hub.tabs || !hub.tabs.length || hub.tabs.indexOf(n) >= 0);
    next('Working it out…');
    for (let pass = 0; pass < 2; pass++) {
      say('status', 'Reading your Hub (' + tabs.length + ' tabs)…');
      let t0 = performance.now();
      const grid = await via.grid(tabs);
      t.read = performance.now() - t0;
      if (!code) { say('status', 'Getting your Hub\'s code…'); t0 = performance.now(); code = await via.code(); t.code = performance.now() - t0; }
      say('status', 'Working it out on this Mac…');
      t0 = performance.now();
      const out = await runWorker({ grid, code: code.text, task: 'watch', email: hub.who || '', now: TEST_NOW || undefined });
      t.work = performance.now() - t0;
      if (out.error) throw new Error('The Hub\'s code stopped: ' + out.error);
      // the code asked for a tab that wasn't read: read it too, once
      const more = (out.missingTabs || []).filter(n => tabs.indexOf(n) < 0 && (!hub.tabs || hub.tabs.indexOf(n) >= 0));
      if (more.length && pass === 0) { tabs = tabs.concat(more); continue; }
      last = { out, t, when: new Date(), tabs };
      if (LOCAL) window.__tkLast = out;   // tests only (served from this computer)
      render();
      if (conn.kind === 'signin') say('status', '✓ Google sign-in works with your account: the app read your Hub and its code without the helper.', 'ok');
      else say('status', '');
      break;
    }
  } catch (e) {
    next('Something needs a look', 'bad');
    say('status', e.message, 'bad');
  } finally { busy = false; $('run').disabled = false; }
}

// ---------- showing it ----------
function render() {
  const { out, t, when } = last, H = out.headers || [], col = n => H.indexOf(n);
  const rows = (out.rows || []).filter(r => r[col('Student')]);
  const hourSel = $('hour'), keep = hourSel.value, hours = [...new Set(rows.map(r => String(r[col('Period')])))].sort();
  hourSel.textContent = ''; hourSel.appendChild(new Option('All hours', ''));
  hours.forEach(h => hourSel.appendChild(new Option(h, h))); hourSel.value = hours.indexOf(keep) >= 0 ? keep : '';
  const find = $('find').value.trim().toLowerCase(), hour = hourSel.value;
  const shown = rows.filter(r => (!hour || String(r[col('Period')]) === hour) && (!find || String(r[col('Student')]).toLowerCase().indexOf(find) >= 0));
  const high = rows.filter(r => r[col('Level')] === 'High').length;
  next(rows.length ? rows.length + ' student-hour' + (rows.length === 1 ? '' : 's') + ' to watch' + (high ? ', ' + high + ' High' : '') + ' · worked out ' + when.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : 'No one is flagged right now.', rows.length ? '' : 'ok');
  const tm = $('times'); tm.textContent = '';
  const part = (label, ms) => { if (ms === undefined) return; tm.appendChild(document.createTextNode(label + ' ')); tm.appendChild(el('b', '', secs(ms))); tm.appendChild(document.createTextNode('   ·   ')); };
  part('Read from Google', t.read); part('Your Hub\'s code', t.code); part('Worked out on this Mac', out.workMs);
  tm.appendChild(document.createTextNode((out.cells || 0).toLocaleString() + ' cells, code from ' + (code && code.name || 'your Toolkit folder')));
  if (hub.version && code && code.version && String(hub.version) !== String(code.version)) tm.appendChild(el('div', '', 'Your Hub runs ' + hub.version + '; this used the code for ' + code.version + ' from your Toolkit folder.'));
  if (out.macTz && out.tz && out.macTz !== out.tz) tm.appendChild(el('div', '', 'This Mac\'s time zone (' + out.macTz + ') isn\'t your Hub\'s (' + out.tz + '): dates near midnight may land on the other day.'));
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
  const gl = r[col('Grade level')];
  s.appendChild(el('span', 'name', r[col('Student')]));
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
  d.appendChild(dl);
  return d;
}

// ---------- connecting ----------
async function connect(c, msgId) {
  conn = c; code = null;
  say(msgId, 'Connecting…');
  hub = await via.hello();
  if (!hub) throw new Error('The helper isn\'t connected to a Teacher Hub yet: 🔗 Toolkit Helper ▸ Connect my Teacher Hub.');
  $('connect').hidden = true; $('watch').hidden = false; $('switch').hidden = false;
  $('where').textContent = JOB.watch.title;
  $('who').textContent = 'Connected to ' + hub.name + (hub.version ? ' (Hub ' + hub.version + ')' : '') + (conn.kind === 'helper' ? ' through your Toolkit Helper' : ' by Google sign-in') + (hub.who ? ' · ' + hub.who : '');
  workItOut();
}
function showConnect(text, tone) {
  $('connect').hidden = false; $('watch').hidden = true; $('where').textContent = 'Connect';
  say('connect-msg', text || '', tone);
}

document.addEventListener('DOMContentLoaded', () => {
  $('ver').textContent = APP_VERSION + ' · pilot';
  $('helper-url').value = store.get('helperUrl'); $('helper-key').value = store.get('helperKey');
  $('client-id').value = store.get('clientId'); $('hub-link').value = store.get('hubLink');
  $('helper-form').addEventListener('submit', async e => {
    e.preventDefault();
    const links = helperLinks($('helper-url').value), key = $('helper-key').value.trim();
    if (!links.length) return say('connect-msg', 'That doesn\'t look like a helper link: it starts with https://script.google.com/ and ends with /exec.', 'bad');
    if (!key) return say('connect-msg', 'Paste the App key too (🔗 Toolkit Helper ▸ Show the app\'s link and key).', 'bad');
    // 0.2: either form of the link works (with your school's domain in it or without); the one that answers is kept
    try { await connect({ kind: 'helper', url: links[0], links, key }, 'connect-msg'); store.set('helperUrl', conn.url); store.set('helperKey', key); store.set('way', 'helper'); }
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
  $('run').addEventListener('click', () => workItOut());
  $('hour').addEventListener('change', () => last && render());
  $('find').addEventListener('input', () => last && render());
  $('switch').addEventListener('click', () => { conn = null; hub = null; code = null; last = null; $('list').textContent = ''; $('who').textContent = ''; $('switch').hidden = true; showConnect(''); });
  $('forget').addEventListener('click', () => {
    if (!confirm('Forget the helper link, key, Client ID and Hub link on this Mac? (Your sheets don\'t change.)')) return;
    store.clear(); location.reload();
  });
  // a helper that's already set up connects by itself
  if (store.get('way') === 'helper' && store.get('helperUrl') && store.get('helperKey')) $('helper-form').requestSubmit();
  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => { /* runs fine without it */ });
});
