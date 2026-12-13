// Toolkit App · planner_ui.js (0.9; 1.0: a check reads only the tabs that changed, and the tabs and waffle are shell.js's)
// Your Lesson Planner in the app, beside your Teacher Hub. The switch at the top shows one or the other. The planner's
// Home and views (Day, Week, Month, Semester) are drawn by its own code on a copy here (engine/planner.js, in its own
// worker); a click on a lesson, its dropdowns, tick boxes, buttons, menu and windows run here at once, and what they
// change goes to your planner through your Teacher Toolkit in the background, in the same saves list as the Hub's (with
// an undo). A locked copy is kept on this Mac ('pcopy', with its changes in 'plog'), so it opens at once, even offline,
// then checks your planner for changes in the background. What's on screen (the day, the week, the lesson you're on)
// stays on this Mac, as each place keeps its own in Sheets. Plan with Claude, Canvas and next-term setup stay in Sheets;
// the Lesson Plans calendar and the Hub's lesson card catch up by themselves (Lesson Planner 2.35 checks every 15 minutes).
/* global $, el, S, conn, hub, say, store, LOCAL, QS, TEST_NOW, VIEWS, helperCall, readInPieces, readChanged, readPieces, PIECE, makeWorker, askOn, endWorker,
   VAULT, vaultOn, connHelperId, dayClock, secs, mmss, calm, drawPage, sheetNote, toast, queueSave, openDialog, closeAllDialogs, askUser,
   openPrint, SAVES, PJOURNAL, pendingOf, pumpSaves, keepLog, restoreJournal, forgetJournal, touch, offlineWords, edgesOf, show, whoLine,
   runLabel, renderInfo, reconnect, goOffline, plainWords, hubIdFrom, howRead, sealing:writable, busy */
'use strict';
const PVIEWS = { Home: '🏠  Home', Day: '📅  Day', Week: '🗓️  Week', Month: '📆  Month', Semester: '📈  Semester' };
// what the app knows of your planner this session (in memory; the locked copy on this Mac is vault.js's)
const PL = { worker: null, readWorker: null, info: null, saves: [], who: '', code: null, loaded: null, page: null, view: 'Home', when: null, from: '',
  t: {}, gen: 0, busy: false, readGen: -1, stop: null, sendingFirst: -1, macTried: false, checked: false, opening: null, extents: null, sized: null,
  refused: [], kept: null, keptError: '', say: ['', ''], note: null, redraw: false, showN: 0, pageDay: '' };
const PLABELS = {};   // a function's name in the planner's own words (its menu), for the saves list
const NOT_CONNECTED = 'Your Teacher Toolkit isn\'t connected to your Lesson Planner yet. In your Teacher Toolkit: 🧰 Toolkit ▸ Check my sheets (it lists your planner), or 📱 Toolkit App ▸ Use another Lesson Planner, then click ↻ Read again.';
const NOT_FINISHED = 'Your Lesson Planner hasn\'t finished updating to 2.35 yet (it has no Planner State tab, where 2.35 keeps what the app saves with it). Open your planner in Sheets and use 🗓️ Lesson Planner ▸ ★ Finish updating, then click ↻ Read again.';
const PLANNER_WHAT = 'Your Lesson Planner, worked out on this Mac by the planner\'s own code. What you change here (lessons, files, notes, marking a lesson taught, a snow day) is done on this Mac at once and sent to your planner in the background; the saves button shows each one, with an undo. A copy of your planner is kept on this Mac, locked with your app key, so it opens at once, even offline. Plan with Claude, Canvas and next-term setup stay in Sheets; your Lesson Plans calendar and the Hub\'s lesson card catch up by themselves within 15 minutes.';
const colA1 = c => { let s = ''; while (c > 0) { const m = (c - 1) % 26; s = String.fromCharCode(65 + m) + s; c = Math.floor((c - 1) / 26); } return s; };
const pask = (msg, ms) => (PL.worker ? askOn(PL.worker, msg, ms) : Promise.reject(new Error('Your Lesson Planner isn\'t read yet: click ↻ Read again.')));

// ---------------------------------------------------------------------------------------------- the switch
/** After your helper answers (app.js connect): the waffle and the tabs (shell.js); your planner opens if it was on screen. */
function plannerAfterHello(h) {
  const can = !!h && !!conn && conn.kind === 'helper' && Number(h.helper) >= 0.9;
  if (typeof shellAfterHello === 'function') shellAfterHello();
  if (typeof toolsAfterHello === 'function') { toolsAfterHello(h); if (/^t:/.test(S.sheet || '')) return; }   // 1.1: your tools in the app
  if (!can && S.sheet === 'planner') { setSheet('hub'); return; }
  if (S.sheet === 'planner') plannerOpen();
}
async function setSheet(sheet) {
  sheet = sheet === 'planner' ? 'planner' : /^t:/.test(String(sheet || '')) ? String(sheet) : 'hub';   // 1.1: or a tool sheet ('t:<id>')
  if (S.sheet === sheet) return;
  closeAllDialogs(S.sheet);   // (a window belongs to the sheet it opened from)
  ['pop', 'menupop', 'editpop'].forEach(id => { $(id).hidden = true; });
  S.sheet = sheet; store.set('sheet', sheet === 'planner' ? 'planner' : '');
  ['times', 'check', 'kept', 'viewnote'].forEach(id => { $(id).textContent = ''; });
  sheetChrome(); whoLine(); runLabel();
  if (/^t:/.test(sheet)) return toolOpen(sheet.slice(2));
  if (sheet === 'planner') return plannerOpen();
  // your Hub again: what it last said, its read, its view
  const hs = S.hubSay || ['', '']; say('status', hs[0], hs[1]);
  if (!S.loaded) { sheetNote(busy ? 'Reading your Hub…' : 'Your Hub isn\'t read yet: click ↻ Read again.'); return; }
  renderInfo();
  if (S.redraw) { S.redraw = false; S.pages = {}; }
  await show(S.view);
}
/** The words, buttons and look that go with the sheet on screen. */
function sheetChrome() {
  const P = S.sheet === 'planner', L = /^t:/.test(S.sheet || '');
  if (sheetChrome.hub === undefined) sheetChrome.hub = $('what').textContent;
  document.body.classList.toggle('planner', P);
  document.body.classList.toggle('loader', L);   // 1.1: a tool sheet (tools_ui.js): its own tabs, menu and words
  if (L) { const tn = $('tnav'); if (tn) tn.textContent = ''; return toolChrome(S.sheet.slice(2)); }
  $('menu-btn').textContent = P ? '☰  Planner menu' : '☰  Hub menu';
  $('what').textContent = P ? PLANNER_WHAT : sheetChrome.hub;
  if (P) {
    $('watch').hidden = true; $('sheet').hidden = false; $('fit').hidden = false; $('checkbadge').hidden = true;
    document.querySelector('main').classList.add('wide');
    markPView();
  } else $('where').textContent = VIEWS[S.view] ? VIEWS[S.view].replace(/^\S+\s+/, '') : 'Dashboard';
}
function markPView() {
  document.querySelectorAll('#nav [data-pview]').forEach(b => b.setAttribute('aria-current', b.dataset.pview === PL.view ? 'page' : 'false'));
  if (S.sheet === 'planner' && $('connect').hidden) $('where').textContent = 'Lesson Planner · ' + PL.view;
}

// ---------------------------------------------------------------------------------------------- what it says
const PPROG = { gen: -1, t0: 0, text: '', clock: false, timer: 0 };
/** The status line for your planner (shown while it's on screen; kept for when you switch back to it). */
function plannerSay(text, tone) {
  PL.say = [text || '', tone || ''];
  if (S.sheet !== 'planner') return;
  if (!text && S.offline) { text = offlineWords(); tone = 'warn'; }
  const e = $('status'); e.textContent = text || ''; e.className = 'msg' + (tone ? ' ' + tone : '');
}
function plannerProgress(gen, text, clock) {
  if (PL.gen !== gen) return;
  if (PPROG.gen !== gen) Object.assign(PPROG, { gen, t0: performance.now() });
  Object.assign(PPROG, { text, clock: !!clock });
  paintPProgress();
  if (clock && !PPROG.timer) PPROG.timer = setInterval(paintPProgress, 1000);
}
function paintPProgress() {
  if (PL.gen !== PPROG.gen || !PPROG.text) return plannerProgressEnd();
  plannerSay(PPROG.text + (PPROG.clock ? '   ' + mmss(performance.now() - PPROG.t0) : ''));
}
function plannerProgressEnd(gen) {
  if (gen !== undefined && gen !== PPROG.gen) return;
  clearInterval(PPROG.timer); PPROG.timer = 0; PPROG.text = '';
}
/** In place of the planner's page: a note (nothing read yet, or the planner can't be worked on here). */
function plannerNote(text, bad) {
  PL.note = [text, !!bad];
  if (S.sheet === 'planner') { sheetNote(text, bad); $('viewnote').textContent = ''; }
}
function plannerWho() {
  const i = PL.info;
  if (!i) return conn && conn.kind === 'helper' ? 'Your Lesson Planner, through your Teacher Toolkit' + (hub && hub.who ? ' · ' + hub.who : '') : '';
  return 'Connected to ' + i.name + (i.version ? ' (Lesson Planner ' + i.version + ')' : '') + ' through your Teacher Toolkit' + (PL.who ? ' · ' + PL.who : '') +
    (S.offline ? ' · offline: your planner as of ' + dayClock(PL.when) + ' from this Mac' : PL.from === 'mac' ? ' · opened from this Mac' : '');
}
/** What was read, how long it took, and the copy kept on this Mac (the line under the page). */
function plannerInfo() {
  if (S.sheet !== 'planner') return;
  const tm = $('times'), t = PL.t || {}, out = PL.loaded;
  tm.textContent = ''; $('check').textContent = ''; $('checkbadge').hidden = true;
  if (out) {
    const part = (label, ms) => { if (ms === undefined) return; tm.appendChild(document.createTextNode(label + ' ')); tm.appendChild(el('b', '', secs(ms))); tm.appendChild(document.createTextNode('   ·   ')); };
    part('Opened from this Mac', t.mac); part('Read from Google', t.read); part('Your planner\'s code', t.code); part('Worked out on this Mac', t.work);
    tm.appendChild(document.createTextNode((out.cells || 0).toLocaleString() + ' cells, code from ' + (PL.code && PL.code.name || 'your Toolkit folder') + ' · read ' + dayClock(PL.when) + (PL.checkedAt ? ' · checked ' + dayClock(PL.checkedAt) + ': nothing had changed' : '')));
    if (t.pieces || t.how === 'same') tm.appendChild(el('div', 'how', howRead(t)));
    if (out.replayed && out.replayed.conflicts) tm.appendChild(el('div', '', out.replayed.conflicts + ' change' + (out.replayed.conflicts === 1 ? '' : 's') + ' made since that read didn\'t fit the copy any more; your planner has what was saved, and the next read shows it.'));
    if (PL.info && PL.info.version && PL.code && PL.code.version && String(PL.info.version) !== String(PL.code.version)) tm.appendChild(el('div', '', 'Your Lesson Planner runs ' + PL.info.version + '; this used the code for ' + PL.code.version + ' from your Toolkit folder.'));
    if (out.macTz && out.tz && out.macTz !== out.tz) tm.appendChild(el('div', '', 'This Mac\'s time zone (' + out.macTz + ') isn\'t your planner\'s (' + out.tz + '): dates near midnight may land on the other day.'));
    if (PL.refused && PL.refused.length) tm.appendChild(el('div', '', 'Your helper didn\'t hand over: ' + PL.refused.join(', ') + '. Update the helper (Toolkit App, Start here).'));
    if (out.firstError) tm.appendChild(el('div', '', 'Drawing ' + PL.view + ' stopped: ' + String(out.firstError).slice(0, 200)));
  }
  plannerKeptLine();
}
function plannerKeptLine() {
  const k = $('kept'); if (!k || S.sheet !== 'planner') return;
  k.textContent = !vaultOn() ? '' : PL.keptError ? '⚠ The copy of your Lesson Planner couldn\'t be kept on this Mac: ' + PL.keptError
    : PL.kept ? '🔒 Kept on this Mac: your Lesson Planner as of ' + dayClock(PL.when || new Date(PL.kept.at)) + ' (' + Math.max(0.1, Math.round(PL.kept.size / 1e5) / 10) + ' MB, locked with your app key), so it opens at once, even offline.' : '';
}

// ---------------------------------------------------------------------------------------------- opening it
/** Your planner on screen: the copy in hand, or the one kept on this Mac (at once), then a check of your planner. */
function plannerOpen() {
  if (!PL.opening) PL.opening = plannerOpen0().catch(e => plannerSay(e.message, 'bad')).finally(() => { PL.opening = null; });
  return PL.opening;
}
async function plannerOpen0() {
  if (S.sheet !== 'planner' || !conn || S.gone) return;
  $('times').textContent = ''; $('check').textContent = '';
  if (conn.kind !== 'helper') return plannerNote('Your Lesson Planner comes through your Teacher Toolkit: connect with its link and key (Connect another way, at the bottom).');
  if (hub && hub.planner === false) return plannerNote(NOT_CONNECTED);
  const [st, tone] = PL.say; plannerSay(st, tone);
  if (!PL.loaded && !PL.macTried) {
    PL.macTried = true;
    if (vaultOn()) { plannerNote('Opening your Lesson Planner from this Mac…'); await plannerFromMac().catch(() => false); }
    if (S.sheet !== 'planner') return;
  }
  if (PL.loaded) {
    plannerInfo();
    if (PL.page && !PL.redraw) { plannerDraw(PL.page); if (PL.pageDay !== new Date().toDateString()) await plannerShow(PL.view, true); }
    else await plannerShow(PL.view, true);
  } else if (PL.note && !PL.busy) plannerNote(PL.note[0], PL.note[1]);
  else plannerNote(S.offline ? 'This Mac is offline, and your Lesson Planner hasn\'t been kept on it yet: it opens here once the Mac is back online.' : 'Reading your Lesson Planner…');
  if (!S.offline && (!PL.loaded || (PL.from === 'mac' && !PL.checked))) plannerRead();
}
/** Back online (app.js reconnect): your planner checks for changes too. */
function plannerOnline() { if (PL.loaded || S.sheet === 'planner') plannerRead(); }
function plannerReading() { return PL.busy && PL.readGen === PL.gen; }

/** The worker's first message: the copy, the planner's code, the Hub's School Calendar (its A/B days), what's on screen. */
function loadMsg(grid, cal, screen, ops) {
  return { op: 'load', tool: 'planner', grid, code: PL.code.text, email: PL.who || (hub && hub.who) || '', now: TEST_NOW || undefined,
    others: cal && cal.grid ? [cal] : [], screen: screen || {}, view: PL.view, ops: ops || [] };
}
function plannerScreen() { try { return JSON.parse(store.get('pscreen') || 'null') || null; } catch (e) { return null; } }
function menuLabels(menu) {
  const walk = items => (items || []).forEach(it => { if (it.sub) walk(it.sub.items); else if (it.fn) PLABELS[it.fn] = String(it.label || '').replace(/^[★✦\s]+|[…\s]+$/g, '').split(':')[0]; });
  (menu || []).forEach(m => walk(m.items));
}
function blockedWords(out) {
  return /needs Lesson Planner/.test(out.blocked) ? 'The Lesson Planner code in your Teacher Toolkit folder is ' + (out.version || 'older') + ', and the app needs 2.35 or later. Add the release with Lesson Planner 2.35 in your Toolkit sheet, paste it into your planner and use ★ Finish updating, then click ↻ Read again.'
    : NOT_FINISHED;
}

/** Opens the copy kept on this Mac, with the changes made since: true if it's on screen. */
async function plannerFromMac() {
  if (!vaultOn() || PL.loaded) return false;
  const gen = PL.gen, t0 = performance.now();
  let copy = null, log = null;
  try { copy = await VAULT.open(conn.key, 'pcopy'); } catch (e) { return false; }
  if (!copy || copy.helper !== connHelperId() || !copy.grid || !copy.code || !copy.info) return false;
  try { log = await VAULT.open(conn.key, 'plog'); } catch (e) { log = null; }
  const entries = log && log.helper === copy.helper && Array.isArray(log.entries) ? log.entries : [];
  const same = !!log && log.base === copy.when;   // the changes made since this very copy was read
  PL.code = copy.code; PL.who = copy.who || PL.who;
  const w = makeWorker();
  let out;
  try { out = await askOn(w, loadMsg(copy.grid, copy.hub, plannerScreen() || copy.screen, same ? entries.map(x => x.ops) : []), 180000); }
  catch (e) { endWorker(w); plannerSay('The copy of your Lesson Planner kept on this Mac didn\'t open (' + e.message + '). Reading your planner instead…'); return false; }
  if (PL.gen !== gen || S.gone || out.blocked) { endWorker(w); return false; }
  const old = PL.worker; PL.worker = w; if (old && old !== w) endWorker(old);
  Object.assign(PL, { loaded: out, info: copy.info, saves: copy.saves || [], when: new Date(copy.when), from: 'mac', checked: false, t: { mac: performance.now() - t0 },
    extents: edgesOf(copy.grid), refused: copy.refused || [], note: null, grid: copy.grid, digests: copy.digests || null, checkedAt: null, calKey: copy.hub && copy.hub.grid ? JSON.stringify(copy.hub.grid) : '' });
  menuLabels(out.menu);
  restoreJournal(copy.when, same ? entries : entries.filter(x => x.state !== 'done'), 'planner');
  try { PL.kept = await VAULT.about('pcopy'); } catch (e) { PL.kept = null; }
  if (LOCAL) window.__tkPlanner = out;
  if (out.patch) queueSave(out.patch, PL.view);
  $('connect').hidden = true; $('work').hidden = false; $('hidden-sec').hidden = true; $('nav').hidden = false; $('switch').hidden = false; $('waffle').hidden = false; $('tabs').hidden = false;
  S.hidden = false;
  plannerSay('Your Lesson Planner as of ' + dayClock(PL.when) + ', from this Mac. Checking for changes…');
  whoLine(); plannerInfo();
  if (out.page) plannerDraw(out.page);
  return true;
}

/** The Hub's School Calendar for your planner (its A/B days): from the Hub's copy, or read for the planner on its own. */
async function hubCalFor(stop) {
  if (!hub || !hub.id) return null;
  if (S.hubCal) return { id: hub.id, grid: S.hubCal };
  const g = (hub.grid || []).find(x => x.tab === 'School Calendar');
  if (!g || !g.rows) return null;
  try {
    const R = { T: { slowest: 0, piecesHelper: 0, bytes: 0, retries: 0, pieces: 0 }, step() {}, stop };
    const parts = await readPieces([{ tab: 'School Calendar', r0: 1, r1: Math.min(g.rows, 2000), c1: Math.max(1, Math.min(g.cols || 4, 4)) }], PIECE, R, { done: 0, total: 0, again: 0 });
    return { id: hub.id, grid: S.hubCal || parts.filter(Boolean) };
  } catch (e) { return null; }
}

/**
 * Reads your planner (its data tabs and Planner State, in pieces), gets its code from your Toolkit folder, and has a
 * worker work it out. With a copy on screen, it stays in use while your planner is read: saves made meanwhile wait, are
 * made on the new copy too, and go once it has taken over (as the Hub's read does).
 */
async function plannerRead() {
  if (plannerReading() || S.gone || !conn || conn.kind !== 'helper' || S.offline) return;
  const gen = PL.gen;
  // the planner's changes still on their way go first (a copy read now wouldn't have them)
  if (pendingOf('planner').length) {
    if (PL.sendingFirst === gen) return;
    PL.sendingFirst = gen;
    plannerProgress(gen, 'Sending your last changes to your Lesson Planner first…', !PL.loaded);
    await new Promise(r => { const iv = setInterval(() => { if (!pendingOf('planner').length || !conn || !conn.key || S.offline || PL.gen !== gen) { clearInterval(iv); r(); } }, 400); });
    if (PL.sendingFirst === gen) PL.sendingFirst = -1;
    if (S.offline || PL.gen !== gen) return;
  }
  PL.busy = true; PL.readGen = gen; runLabel();
  let quiet = !!PL.loaded;
  if (quiet) SAVES.holdP = gen;
  const stopper = new AbortController(), t = {}, stale = () => PL.gen !== gen;
  PL.stop = stopper;
  let w = null;
  try {
    const base = () => (quiet ? 'Checking your Lesson Planner for changes' : 'Reading your Lesson Planner');
    const step = what => plannerProgress(gen, base() + ': ' + what + '…' + (quiet ? ' (keep working: this copy stays in use)' : ''), !quiet);
    step('asking your helper');
    const t0 = performance.now();
    const h = await helperCall('hello', { sheet: 'planner' }, { stop: stopper.signal, doing: 'checking which Lesson Planner it reads' });
    if (stale()) return;
    PL.who = h.who || PL.who;
    if (!h.planner) { if (hub) hub.planner = false; const e = new Error(NOT_CONNECTED); e.note = true; throw e; }
    if (!h.planner.ready) { const e = new Error(NOT_FINISHED); e.note = true; throw e; }
    if (hub) hub.planner = true;
    if (PL.loaded && PL.info && PL.info.id && PL.info.id !== h.planner.id) { plannerDrop(); quiet = false; }   // your helper reads another planner now
    PL.info = h.planner; PL.saves = h.saves || [];
    whoLine();
    const full = !!PL.fullRead; PL.fullRead = false;
    const R = { stop: stopper.signal, T: t, sheet: 'planner', info: h.planner, known: quiet ? PL.extents : null, sized: PL.sized, newCode: false, step,
      doing: { sizes: 'measuring each tab of your Lesson Planner', grid: 'reading your Lesson Planner' },
      prev: quiet && !full && PL.grid ? { grid: PL.grid, digests: PL.digests } : null };   // 1.0: a check reads only the tabs that changed
    // its code alongside the read: again when its version changed, or it's over 12 hours old (it's kept with the copy)
    const ver = String(h.planner.version || '');
    const needCode = !PL.code || String(PL.code.forVer || '') !== ver || !(Date.now() - (PL.code.at || 0) < 12 * 3600000);
    if (PL.code && String(PL.code.forVer || '') !== ver) R.newCode = true;   // (a new version may have added columns: each tab from its top)
    const codeAsk = needCode ? (async () => {
      const c0 = performance.now(), c = await helperCall('code', { tool: 'planner' }, { stop: stopper.signal, doing: 'getting your Lesson Planner\'s code' });
      t.code = performance.now() - c0;
      return { name: c.name, path: c.path, version: c.version, text: c.text, forVer: ver, at: Date.now() };
    })() : null;
    const [grid, fresh, cal] = await Promise.all([(quiet ? readChanged : readInPieces)(h.planner.tabs || [], R), codeAsk, hubCalFor(stopper.signal)]);
    if (stale()) return;
    t.read = performance.now() - t0;
    if (fresh) PL.code = fresh;
    const calKey = cal && cal.grid ? JSON.stringify(cal.grid) : '';
    // 1.0: nothing changed since the copy on screen (its tabs, its code, the Hub's School Calendar, the day): it stays as it is
    if (R.same && !fresh && calKey === PL.calKey && PL.when && PL.when.toDateString() === new Date().toDateString()) {
      Object.assign(PL, { t, checkedAt: new Date(), checked: true });
      plannerProgressEnd(gen); plannerSay(''); plannerInfo();
      return;
    }
    if (!quiet) plannerProgress(gen, 'Working it out on this Mac…', true);
    const w0 = performance.now();
    w = makeWorker(); PL.readWorker = w;
    const out = await askOn(w, loadMsg(grid, cal, quiet ? null : plannerScreen()), 180000);
    if (stale()) return;
    t.work = performance.now() - w0;
    if (out.blocked) { const e = new Error(blockedWords(out)); e.note = true; throw e; }
    if (!quiet) closeAllDialogs('planner');
    // what's on screen goes over to the new copy, and the saves made during the read are made on it too
    const done = new Set();
    let held = [];
    const swapped = await plannerSwap(w, async old => {
      if (old && quiet) { try { const st = await askOn(old, { op: 'state' }, 20000); await askOn(w, { op: 'state', state: st.state }, 20000); } catch (e) { /* the new copy starts where the read began */ } }
      for (let k = 0; k < 5; k++) {
        const more = PJOURNAL.list.filter(x => x.state === 'waiting' && !done.has(x.wid));
        if (!more.length) break;
        more.forEach(x => done.add(x.wid));
        await askOn(w, { op: 'apply', batches: more.map(x => x.ops) });
      }
      held = PJOURNAL.list.filter(x => done.has(x.wid));
      return !stale();
    });
    if (PL.readWorker === w) PL.readWorker = null;
    w = null;   // (in use now, or ended by plannerSwap)
    if (!swapped || stale()) return;
    Object.assign(PL, { loaded: out, t, when: new Date(), from: 'hub', checked: true, extents: R.edges || edgesOf(grid), refused: R.refused || [], note: null,
      grid, digests: R.digests || null, checkedAt: null, calKey });   // 1.0: the copy as read, and what each tab held
    PJOURNAL.base = PL.when.getTime(); PJOURNAL.list = held;
    menuLabels(out.menu);
    if (!quiet) { S.lastUse = Date.now(); S.hidden = false; }
    if (LOCAL) window.__tkPlanner = out;
    plannerProgressEnd(gen);
    plannerSay('');
    if (out.patch && !quiet) queueSave(out.patch, PL.view);
    if (S.sheet === 'planner') { $('work').hidden = false; $('hidden-sec').hidden = true; $('nav').hidden = false; }
    whoLine(); plannerInfo();
    // the tab on screen, from the new copy (a first read drew it already; a check redraws it once nothing is open)
    if (!quiet && out.page) plannerDraw(out.page);
    else if (S.sheet === 'planner' && calm()) await plannerShow(PL.view, true);
    else PL.redraw = true;
    plannerKeep(grid, cal);
    keepLog('planner');
  } catch (e) {
    if (stale() || e.stopped) return;
    stopper.abort();   // the rest of this read's requests are let go too
    plannerProgressEnd(gen);
    if (e.note && !PL.loaded) plannerNote(e.message);
    else if (e.note) plannerSay(e.message, 'warn');
    else if (e.unreachable && PL.loaded) { goOffline(); plannerSay(''); }
    else if (e.slow && quiet) plannerSay('Checking your Lesson Planner for changes stopped, so this copy stays in use. ' + e.message, 'warn');
    else if (PL.loaded) plannerSay(e.message, 'bad');
    else { plannerSay(''); plannerNote(e.message, true); }
  } finally {
    plannerProgressEnd(gen);
    if (PL.stop === stopper) PL.stop = null;
    if (w) { if (PL.readWorker === w) PL.readWorker = null; endWorker(w); }
    if (PL.readGen === gen) PL.busy = false;
    runLabel();
    if (SAVES.holdP === gen) { SAVES.holdP = 0; pumpSaves(); }
  }
}
/** The new copy takes over once what the old one is doing is done (a click, a window's call), as the Hub's does. */
async function plannerSwap(w, ready) {
  const old = PL.worker, busyOn = x => [...S.asks.values()].some(a => a.w === x);
  for (let i = 0; i < 100 && old && old !== w && busyOn(old); i++) await new Promise(r => setTimeout(r, 100));
  if (ready && (await ready(old && old !== w ? old : null)) === false) { endWorker(w); return false; }
  PL.worker = w;
  if (old && old !== w) endWorker(old);
  return true;
}
/** ↻ Read again with your planner on screen; while a read is under way it starts it over. */
function plannerReadAgain() {
  if (plannerReading()) {
    const was = PL.readGen;
    PL.gen++;
    if (PL.stop) { PL.stop.abort(); PL.stop = null; }
    if (PL.readWorker) { endWorker(PL.readWorker, new Error('Stopped.')); PL.readWorker = null; }
    plannerProgressEnd();
    PL.busy = false;
    if (SAVES.holdP === was) { SAVES.holdP = 0; pumpSaves(); }   // (the saves it held go now; the new read waits for them)
  }
  if (S.offline) return reconnect();
  if (hub) hub.planner = undefined;   // (asked again: Connect my Lesson Planner may have been done since)
  PL.fullRead = true;   // 1.0: every tab (a check reads only the tabs that changed)
  plannerRead();
}
/** Keeps the copy just read (locked) on this Mac: the tabs as read, the planner's code, the Hub's School Calendar. */
function plannerKeep(grid, cal) {
  if (!vaultOn() || !grid || !PL.when) return;
  const g = PL.gen, when = PL.when.getTime();
  sealing++;
  setTimeout(async () => {
    try {
      if (PL.gen !== g || !vaultOn()) return;   // forgotten, hidden or started over meanwhile: not kept
      const rec = { helper: connHelperId(), info: PL.info, saves: PL.saves, who: PL.who, grid, code: PL.code, when, refused: PL.refused || [], hub: cal && cal.grid ? cal : null, screen: plannerScreen() || {}, digests: PL.digests || null };
      await VAULT.seal(conn.key, 'pcopy', rec);
      PL.kept = await VAULT.about('pcopy'); PL.keptError = '';
    } catch (e) { PL.keptError = e.message; }
    finally { sealing--; plannerKeptLine(); }
  }, 50);
}
/** Your helper reads another planner now: the copy kept here (and changes meant for the other planner) aren't used. */
function plannerDrop() {
  const lost = PJOURNAL.list.filter(x => x.state === 'waiting').length;
  forgetJournal('planner');
  if (PL.worker) { endWorker(PL.worker); PL.worker = null; }
  Object.assign(PL, { loaded: null, page: null, extents: null, sized: null, kept: null, grid: null, digests: null, calKey: '' });
  VAULT.del('pcopy').catch(() => {}); VAULT.del('plog').catch(() => {});
  if (lost) toast(lost + ' change' + (lost === 1 ? '' : 's') + ' made for the Lesson Planner kept on this Mac weren\'t sent: your helper reads another planner now.', 'bad');
}
/** Hidden, another window, Forget this Mac: the planner's copy goes from this window (the locked one stays on this Mac). */
function plannerStop() {
  PL.gen++;
  if (PL.stop) { PL.stop.abort(); PL.stop = null; }
  if (PL.readWorker) { endWorker(PL.readWorker, new Error('Stopped.')); PL.readWorker = null; }
  if (PL.worker) { endWorker(PL.worker, new Error('Stopped.')); PL.worker = null; }
  plannerProgressEnd();
  Object.assign(PL, { loaded: null, page: null, busy: false, macTried: false, redraw: false, note: null });
  if (typeof SAVES !== 'undefined') SAVES.holdP = 0;
  closeAllDialogs('planner');
}
/** A new connection: the planner's session starts again (what it is, its code). */
function plannerReset() {
  plannerStop();
  Object.assign(PL, { info: null, saves: [], who: '', code: null, kept: null, keptError: '', checked: false, sized: null, extents: null, say: ['', ''], grid: null, digests: null, calKey: '' });
}

// ---------------------------------------------------------------------------------------------- working in it
/** One of its tabs on screen: its own code draws it (only what's out of date), then the tab it made active. */
async function plannerShow(tab, quiet) {
  PL.view = tab || 'Home';
  if (PVIEWS[PL.view]) store.set('pview', PL.view);
  markPView();
  if (S.sheet !== 'planner' || !PL.loaded || !PL.worker) return;
  if (!quiet) touch();
  const n = ++PL.showN;
  try {
    const r = await pask({ op: 'view', name: PL.view });
    plannerAfter(r, PL.view, quiet, n !== PL.showN);   // (a later click overtook this one: only its save, if any)
  } catch (e) { plannerSay('Your Lesson Planner\'s code stopped while drawing ' + PL.view + ': ' + e.message, 'bad'); }
}
/** What an action, a pick or a click did: the save queued, its windows opened, its messages shown, the page drawn. */
function plannerAfter(r, label, quiet, noDraw) {
  if (!r) return r;
  if (r.prints && r.prints.length) openPrint(r.prints);
  if (r.refused) { if (!quiet) toast(r.error || 'That ' + plainWords(r.refused) + ', which the app doesn\'t save. Use it in your Lesson Planner in Sheets (nothing changed here).', 'bad'); }
  else if (r.error && !quiet) toast(r.error, 'bad');
  if (r.patch) queueSave(r.patch, label);
  (r.dialogs || []).forEach(d => openDialog(d, label, 'planner'));
  const words = (r.alerts || []).concat(r.toasts || []);
  if (words.length && !(r.error && !quiet)) toast(words.join('  ·  '));
  if (r.page && !noDraw) plannerDraw(r.page);
  return r;
}
function plannerDraw(page) {
  if (!page) return;
  Object.assign(PL, { page, pageDay: new Date().toDateString(), redraw: false, note: null });
  if (page.screen) store.set('pscreen', JSON.stringify(page.screen));
  if (page.tab) { PL.view = page.tab; if (PVIEWS[page.tab]) store.set('pview', page.tab); }
  if (S.sheet !== 'planner') return;
  if (typeof placeShown === 'function') placeShown('planner', PL.view);   // 1.0: the tab on screen
  markPView();
  drawPage(page);
  if (PL.sel && PL.sel.tab === page.tab && !PVIEWS[page.tab]) document.querySelectorAll('#sheet [data-rc="' + PL.sel.r + ',' + PL.sel.c + '"]').forEach(x => x.classList.add('tk-sel'));   // 1.2
  if (LOCAL) { window.__tkDrawn = (window.__tkDrawn || 0) + 1; window.__tkDrawnAt = performance.now(); }   // (tests only: served from this computer)
  plannerWarmSoon();
}
/**
 * Snappy: while you're not clicking, the main views are drawn ahead on the copy (engine/planner.js warm), one at a time,
 * so going to one shows it at once. Each is kept until something it's drawn from changes.
 */
const WARM = ['Home', 'Week', 'Day', 'Month'];
function plannerWarmSoon() {
  clearTimeout(PL.warmT);
  if (PL.worker && S.sheet === 'planner') PL.warmT = setTimeout(plannerWarm, LOCAL && QS.get('warm') === '0' ? 864e5 : 800);
}
async function plannerWarm() {
  const w = PL.worker, gen = PL.gen;
  for (const n of WARM) {
    if (n === PL.view) continue;
    if (!w || PL.worker !== w || PL.gen !== gen || S.sheet !== 'planner' || document.hidden || S.hidden) return;
    if (Date.now() - S.lastUse < 700 || [...S.asks.values()].some(a => a.w === w)) return plannerWarmSoon();   // you're working: a little later
    let r;
    try { r = await askOn(w, { op: 'warm', name: n }, 60000); } catch (e) { return; }
    if (r && r.patch) queueSave(r.patch, n);
  }
}
/** A click on a lesson in Day, Week, Month or Semester: the planner's own onSelectionChange (it becomes the one you're on). */
async function plannerCell(r, c, node) {
  const page = PL.page; if (!page || !PL.worker) return;
  touch();
  PL.sel = { tab: page.tab, r, c };   // 1.2: the cell picked (shown again after the page is drawn)
  if (node) node.classList.add('tk-busy');
  try { plannerAfter(await pask({ op: 'select', name: page.tab, a1: colA1(c) + r }), page.tab, true); }
  catch (e) { plannerSay(e.message, 'bad'); }
  finally { if (node) node.classList.remove('tk-busy'); }
}
/** One of its dropdowns or tick boxes (app.js pick): the value goes in, then its own onEdit, as in Sheets. */
async function plannerPick(a1, value) {
  const page = PL.page; if (!page || !PL.worker) return;
  touch();
  try {
    let answers = [], r;
    for (let k = 0; k < 8; k++) {
      r = await pask({ op: 'pick', name: page.tab, a1, value, answers });
      if (!r.ask) break;
      answers = answers.concat([await askUser(r.ask)]);
    }
    plannerAfter(r, page.tab + ' · ' + (value === true ? 'ticked' : value === false ? 'unticked' : String(value).slice(0, 40)));
  } catch (e) { plannerSay(e.message, 'bad'); }
}
function plannerButton(b) { return plannerAct(b.fn, [], PLABELS[b.fn] || String(b.alt || b.fn).replace(/^lp:/, '')); }
/** One of the planner's actions (a button, a menu item, a call from one of its windows), on its copy. */
async function plannerAct(fn, args, label, quiet) {
  touch();
  if (!PL.worker) { const r = { error: 'Your Lesson Planner isn\'t read yet: click ↻ Read again.' }; if (!quiet) toast(r.error, 'bad'); return r; }
  let answers = [], r;
  for (let k = 0; k < 8; k++) {
    try { r = await pask({ op: 'act', fn, args: args || [], answers }); }
    catch (e) { r = { error: e.message }; break; }
    if (!r.ask) break;
    answers = answers.concat([await askUser(r.ask)]);
  }
  // 1.2: what the copy can't do is done in your planner itself, by your helper, with the answers you gave already
  if (r && r.sheet && typeof hostRun === 'function') return hostRun('planner', fn, args, answers, label || PLABELS[fn] || fn, quiet);
  return plannerAfter(r, label || PLABELS[fn] || fn, quiet);
}
/** A link on one of its tabs: a tab of the planner opens here; anything else (your Hub, a file) in a new browser tab. */
async function plannerLink(url) {
  const id = hubIdFrom(url), m = /#gid=(\d+)/.exec(String(url || ''));
  if ((id && PL.info && id !== PL.info.id) || !m) { if (/^https:\/\//i.test(url)) window.open(url, '_blank', 'noopener'); return; }
  try { const r = await pask({ op: 'gid', gid: m[1] }); if (r.tab) return plannerShow(r.tab); } catch (e) { /* not in the copy */ }
  plannerSay('That link opens a tab of your Lesson Planner the app doesn\'t have: open your planner in Sheets for it.');
}
/** After a list, a question or the words you change close: the page a background read left waiting. */
function plannerCatchUp() { if (PL.redraw && PL.loaded && S.sheet === 'planner' && calm()) plannerShow(PL.view, true); }
