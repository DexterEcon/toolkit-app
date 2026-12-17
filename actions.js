// Toolkit App · actions.js (0.5, 0.6)
// Your Hub's actions in the app. Its buttons, its menu and the saves in its windows run on this Mac's copy at once
// (the worker), so a window opens and a note is saved without waiting on Google. Its windows open here, each in a
// sealed frame (dialog.html: no network, no way to the app or its key). Each save then goes to your Hub in the
// background through your Teacher Toolkit: in order, one at a time, retried if the network drops (never done twice),
// and listed under the saves button with an undo. 0.5: saves waited only in this window's memory.
// 0.6: the changes made since the copy was read (sent or still waiting) are kept with the locked copy on this Mac
// (vault.js), so a change made offline isn't lost if the app closes; it goes when the Mac is back online (0.7: family
// email records too). A PDF your Hub would make in Drive opens here to print or save as a PDF.
// 0.9: your Lesson Planner's saves go in the same list, in order, each to its own sheet (patch.sheet), with its own
// record of changes kept with its own locked copy ('plog'); its windows and menu run on its copy (planner_ui.js).
/* global $, el, S, ask, conn, hub, say, show, drawPage, askHelper, VIEWS, LOCAL, pick, touch, VAULT, vaultOn, connHelperId, calm, TKdraw, PL, pask, plannerAct, plannerAfter, plannerCatchUp, plannerDraw */
'use strict';

// ---------------------------------------------------------------------------------------------- saves to your Hub
const SAVES = { list: [], busy: false, timer: null, tries: 0, hold: 0, holdP: 0 };   // list: newest first; each { wid, label, ops, what, state, sheet, … }; hold: a read of your Hub under way (holdP: of your planner)
const UNDO_MIN = 30;
const wid = () => { const b = new Uint8Array(10); crypto.getRandomValues(b); return 'w' + Array.from(b, x => x.toString(16).padStart(2, '0')).join(''); };
const pending = () => SAVES.list.filter(x => x.state === 'waiting' || x.state === 'sending');
const sheetOf = x => (x && x.sheet === 'planner' ? 'planner' : 'hub');
const pendingOf = sheet => pending().filter(x => sheetOf(x) === sheet);   // 0.9
const SHEET_WORDS = { hub: 'your Hub', planner: 'your Lesson Planner' };
const plainWords = s => String(s || '').replace(/^Error:\s*/, '');

// 0.6: the changes made on the copy since it was read, in order (each a save, or an undo your Hub took), kept locked
// with the copy so the app can open with them, and send the ones still waiting, after it closes.
const JOURNAL = { base: 0, list: [] };   // list: { wid, label, what, at, ops, state: 'waiting' | 'done' }
const PJOURNAL = { base: 0, list: [] };  // 0.9: your Lesson Planner's (each entry also has backup: 'Lessons' when it moved lessons)
const journalOf = sheet => (sheet === 'planner' ? PJOURNAL : JOURNAL);
let logChain = Promise.resolve(), logging = 0;
function keepLog(sheet) {
  if (typeof vaultOn !== 'function' || !vaultOn()) return;
  const J = journalOf(sheet);
  const rec = { helper: connHelperId(), base: J.base, entries: J.list.map(x => ({ wid: x.wid, label: x.label, what: x.what, at: x.at, ops: x.ops, state: x.state, backup: x.backup || undefined })) };
  const key = conn.key, name = sheet === 'planner' ? 'plog' : 'log';
  logging++;
  logChain = logChain.then(() => VAULT.seal(key, name, rec)).catch(e => { if (sheet === 'planner') PL.keptError = 'changes: ' + e.message; else S.keptError = 'changes: ' + e.message; }).finally(() => { logging--; });
}
function journalState(wid, state, sheet) {
  const J = journalOf(sheet), i = J.list.findIndex(x => x.wid === wid);
  if (i < 0) return;
  if (state === 'gone') J.list.splice(i, 1); else J.list[i].state = state;
  keepLog(sheet);
}
/** After the app opens the copy kept here: the changes made since (already made on it), the waiting ones queued again. */
function restoreJournal(base, entries, sheet) {
  const J = journalOf(sheet);
  J.base = base;
  J.list = entries.map(x => Object.assign({}, x, { state: x.state === 'done' ? 'done' : 'waiting' }));
  const have = new Set(SAVES.list.map(x => x.wid));
  J.list.filter(x => x.state === 'waiting' && !have.has(x.wid)).forEach(x => {
    SAVES.list.unshift({ wid: x.wid, label: x.label, ops: x.ops, what: x.what, state: 'waiting', at: x.at, tries: 0, kept: true, sheet: sheet === 'planner' ? 'planner' : undefined, backup: x.backup || undefined });
  });
  renderSaves();
}
/** The copy kept here won't be used (another Hub or planner, a new key): what was waiting for it isn't sent. */
function forgetJournal(sheet) {
  const J = journalOf(sheet), gone = new Set(J.list.filter(x => x.state === 'waiting').map(x => x.wid));
  SAVES.list = SAVES.list.filter(x => !(gone.has(x.wid) && x.state === 'waiting'));
  J.list = []; J.base = 0;
  renderSaves();
}

/** A change the app made on its copy, to send to your Hub (0.9: or to your Lesson Planner: patch.sheet 'planner'). */
function queueSave(patch, label) {
  if (!patch || !patch.ops || !patch.ops.length) return;
  const sheet = patch.sheet === 'planner' ? 'planner' : 'hub', P = sheet === 'planner';
  const allowed = P ? (typeof PL !== 'undefined' && PL.saves) || [] : (hub && hub.saves) || [];
  if (!allowed.length) {
    const old = !P && hub && hub.helper && Number(hub.helper) < 0.5;
    const why = conn && conn.kind !== 'helper' ? 'Signed in with Google, the app only reads. Saves go through your Teacher Toolkit, so this stayed on this Mac.'
      : old ? 'Your Toolkit Helper is ' + hub.helper + ', older than the app: it can\'t save yet, so this stayed on this Mac. Update the helper (Start here, "Updating from 0.4"), then ↻ Read again and make the change again.'
      : 'Saves from the app are off in your Teacher Toolkit (its App Settings tab), so this stayed on this Mac. Turn them on, then ↻ Read again and make the change again.';
    SAVES.list.unshift({ wid: wid(), label, ops: patch.ops, what: patch.what, state: 'failed', at: Date.now(), why, sheet: P ? 'planner' : undefined });
    renderSaves(); return;
  }
  const it = { wid: wid(), label: String(label || 'A change').slice(0, 60), ops: patch.ops, what: patch.what, state: 'waiting', at: Date.now(), tries: 0,
    sheet: P ? 'planner' : undefined, backup: P && patch.backup ? patch.backup : undefined };
  SAVES.list.unshift(it);
  journalOf(sheet).list.push({ wid: it.wid, label: it.label, what: it.what, at: it.at, ops: it.ops, state: 'waiting', backup: it.backup });
  keepLog(sheet);
  renderSaves();
  pumpSaves();
}
/** One request to the helper, by whichever link works: its answer, or null if it couldn't be reached. */
async function helperTry(action, data) {
  for (const url of (conn.links || [conn.url])) {
    const r = await askHelper(url, action, data);
    if (r.j) { if (conn.links) { conn.url = url; conn.links = null; } return r.j; }
  }
  return null;
}
/** Sends one save (in pieces if it's big): { saved, undo } · { conflicts } · { refused } · null (not reached: try again). */
async function sendSave(it) {
  const body = JSON.stringify({ ops: it.ops });
  const to = it.sheet === 'planner' ? { sheet: 'planner', backup: it.backup || undefined } : {};   // 0.9: which sheet (and a backup of Lessons first)
  let j;
  if (body.length <= 2600) j = await helperTry('write', Object.assign({ wid: it.wid, label: it.label, ops: it.ops }, to));   // a link stays under about 4,000 characters
  else {
    const CH = 2400, n = Math.ceil(body.length / CH);
    for (let i = 0; i < n; i++) {
      const p = await helperTry('wpart', { wid: it.wid, i, n, s: body.slice(i * CH, (i + 1) * CH) });
      if (!p) return null;
      if (!p.ok) return { refused: p.error };
    }
    j = await helperTry('write', Object.assign({ wid: it.wid, label: it.label, parts: n }, to));
  }
  if (!j) return null;
  if (!j.ok) return /busy|try again|didn't arrive|waited over/i.test(j.error || '') ? null : { refused: j.error };
  return j.saved ? { saved: true, undo: j.undo || [], done: j.done || [] } : { conflicts: j.conflicts || [] };
}
async function pumpSaves(now) {
  if (now && SAVES.timer) { clearTimeout(SAVES.timer); SAVES.timer = null; }   // 0.6: the Mac is back online: now, not at the next try
  if (SAVES.busy || SAVES.timer || S.gone || !conn || !conn.key) return;
  // oldest first, but not a sheet being read again in the background (0.9: each sheet's saves wait for its own read)
  const held = x => (sheetOf(x) === 'planner' ? SAVES.holdP : SAVES.hold);
  const it = SAVES.list.slice().reverse().find(x => x.state === 'waiting' && !held(x));
  if (!it) return;
  SAVES.busy = true; it.state = 'sending'; renderSaves();
  let r = null;
  try { r = await sendSave(it); } catch (e) { r = null; }
  SAVES.busy = false;
  if (!r) {   // not reached: the same save (same ID) again soon; the helper does a save only once
    it.state = 'waiting'; it.tries++;
    const wait = (S.offline ? 60 : [2, 5, 15, 30, 60][Math.min(it.tries - 1, 4)]) * 1000;
    it.why = S.offline ? 'This Mac is offline: kept here (locked) until it\'s back.' : 'Couldn\'t reach your helper (try ' + it.tries + '). Trying again in ' + wait / 1000 + ' s; kept on this Mac meanwhile.';
    SAVES.timer = setTimeout(() => { SAVES.timer = null; pumpSaves(); }, wait);
  } else if (r.saved) {
    Object.assign(it, { state: 'saved', undo: r.undo, savedAt: Date.now(), why: '' });
    journalState(it.wid, 'done', sheetOf(it));
  } else if (r.conflicts) {
    const w = SHEET_WORDS[sheetOf(it)];
    it.state = 'failed';
    it.why = 'Not saved: ' + w + ' changed after the app read it (' + r.conflicts.map(c => c.why).join(' ') + ') Click ↻ Read again to see ' + w + ' as it is, then make the change again.';
    journalState(it.wid, 'gone', sheetOf(it));
  } else {
    it.state = 'failed'; it.why = 'Not saved: ' + plainWords(r.refused);
    journalState(it.wid, 'gone', sheetOf(it));
  }
  renderSaves();
  if (it.state !== 'waiting') pumpSaves();
}
/** Puts a save back: the helper's undo for it, sent like any save; once your Hub has it, the copy takes it too. */
async function undoSave(it) {
  if (!it.undo || !it.undo.length) return;
  it.state = 'undoing'; renderSaves();
  const sheet = sheetOf(it), u = { wid: wid(), label: 'Undo: ' + it.label, ops: it.undo, sheet: sheet === 'planner' ? 'planner' : undefined };
  let r = null;
  for (let k = 0; k < 3 && !r; k++) { try { r = await sendSave(u); } catch (e) { r = null; } if (!r) await new Promise(x => setTimeout(x, 2000)); }
  if (r && r.saved) {
    it.state = 'undone'; it.why = '';
    journalOf(sheet).list.push({ wid: u.wid, label: u.label, what: 'Undo', at: Date.now(), ops: u.ops, state: 'done' }); keepLog(sheet);
    if (sheet === 'planner') { try { const a = await pask({ op: 'apply', ops: it.undo }); if (a.page) plannerDraw(a.page); } catch (e) { /* the copy catches up at the next read */ } }
    else { try { const a = await ask({ op: 'apply', ops: it.undo, view: S.view }); if (a.page) { S.pages = {}; S.pages[S.view] = a.page; if (S.sheet === 'hub') drawPage(a.page); } } catch (e) { /* the copy catches up at the next read */ } }
  } else { it.state = 'saved'; it.why = 'Undo didn\'t go in: ' + (r ? plainWords(r.refused || (r.conflicts || []).map(c => c.why).join(' ')) : 'your helper couldn\'t be reached') + '.'; }
  renderSaves();
}
function renderSaves() {
  const b = $('saves'), p = pending(), bad = SAVES.list.filter(x => x.state === 'failed' && !x.seen);
  const both = SAVES.list.some(x => sheetOf(x) === 'planner') && SAVES.list.some(x => sheetOf(x) === 'hub'), only = SAVES.list.length ? sheetOf(SAVES.list[0]) : 'hub';
  b.hidden = !SAVES.list.length;
  b.className = 'saves' + (bad.length ? ' bad' : p.length ? ' busy' : ' ok');
  b.textContent = bad.length ? '⚠ ' + bad.length + ' not saved' : p.length && S.offline ? '⏸ ' + p.length + ' waiting (offline)' : p.length ? '⟳ Saving ' + p.length + '…' : both ? '✓ All saved' : only === 'planner' ? '✓ Saved to your planner' : '✓ Saved to your Hub';
  const list = $('savelist'); list.textContent = '';
  SAVES.list.slice(0, 40).forEach(it => {
    const li = el('li', 'save ' + it.state), P = sheetOf(it) === 'planner', where = P ? 'your planner' : 'your Hub';
    const when = new Date(it.savedAt || it.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    li.appendChild(el('div', 'what', (both ? (P ? '🗓️ ' : '🏠 ') : '') + it.label));
    li.appendChild(el('div', 'muted', (it.what || '') + ' · ' + when));
    const state = { waiting: 'Waiting to send', sending: 'Sending…', saved: '✓ In ' + where, failed: '⚠ Not saved', undoing: 'Undoing…', undone: '↶ Undone in ' + where }[it.state];
    li.appendChild(el('div', 'state', state));
    if (it.why) li.appendChild(el('div', 'why', it.why));
    if (it.state === 'saved' && it.undo && it.undo.length && Date.now() - it.savedAt < UNDO_MIN * 60000) {
      const u = el('button', 'link', '↶ Undo'); u.type = 'button'; u.addEventListener('click', () => undoSave(it)); li.appendChild(u);
    }
    if (it.state === 'failed') { const d = el('button', 'link', 'Dismiss'); d.type = 'button'; d.addEventListener('click', () => { it.seen = true; SAVES.list.splice(SAVES.list.indexOf(it), 1); renderSaves(); }); li.appendChild(d); }
    list.appendChild(li);
  });
}
// 0.6: closing the app is fine while changes wait: they're kept on this Mac (a change still being written here asks first)
window.addEventListener('beforeunload', e => {
  const kept = typeof vaultOn === 'function' && vaultOn();
  if ((pending().length && !kept) || (kept && logging)) { e.preventDefault(); e.returnValue = ''; }
});

// ---------------------------------------------------------------------------------------------- your Hub's actions
const LABELS = {};   // a function's name in your Hub's own words (its menu), for the saves list
/**
 * Runs one of your Hub's actions on the copy (a button, a menu item, a window's call) and does what it asks:
 * questions answered (then it runs again with the answers), windows opened, messages shown, the save queued.
 */
async function runAct(fn, args, label, quiet) {
  touch();
  let answers = [], r;
  for (let k = 0; k < 8; k++) {
    try { r = await ask({ op: 'act', fn, args: args || [], answers, view: S.view }); }
    catch (e) { r = { error: e.message }; break; }
    if (!r.ask) break;
    answers = answers.concat([await askUser(r.ask)]);
  }
  label = label || LABELS[fn] || fn;
  // 1.2: what the copy can't do is done in your Hub itself, by your helper, with the answers you gave already
  if (r && r.sheet && typeof hostRun === 'function') return hostRun('hub', fn, args, answers, label, quiet);
  if (r.prints && r.prints.length) openPrint(r.prints);   // 0.6: a PDF your Hub would make in Drive: here, to print or save
  if (r.refused) { if (!quiet) toast(r.error || 'That ' + plainWords(r.refused) + ', which the app doesn\'t save. Use it in your Hub in Sheets (nothing changed here).', 'bad'); return r; }
  if (r.error) { if (!quiet) toast(r.error, r.prints && r.prints.length ? '' : 'bad'); return r; }
  if (r.patch) queueSave(r.patch, label);
  if (r.patch || (r.local && r.local.length) || r.view) { const keep = r.page; S.pages = {}; if (keep) S.pages[r.view || S.view] = keep; }
  (r.dialogs || []).forEach(d => openDialog(d, fn));
  const words = (r.alerts || []).concat(r.toasts || []);
  if (words.length) toast(words.join('  ·  '));
  if (r.view && r.view !== S.view) await show(r.view);
  else if (r.page && S.view !== 'watch') drawPage(r.page);
  return r;
}
// what your Hub's buttons say (their pictures carry the words): for the saves list
const BUTTON_WORDS = { openDashNote: '✏️ Quick note', openDashAccommodation: '🧩 Accommodation used', openQuickNote: '✏️ Quick note', openFindStudent: '🔎 Find a student',
  openSupports: '🛟 Supports', openFlagChanges: '🚩 Who\'s flagged', openMtssLookup: '➕ MTSS: add a student', peStartOver: '↺ Start over (family email)',
  openParentEmailCopy: '⧉ Copy for Gmail', peMarkSentMenu: '✅ Mark as sent (family email)' };
async function onButton(b) { await runAct(b.fn, [], BUTTON_WORDS[b.fn] || LABELS[b.fn] || String(b.alt || b.fn).replace(/^hub:/, '')); }

// ---------------------------------------------------------------------------------------------- questions
let qWait = null;
/** Your Hub's question (Yes/No, OK/Cancel, or a box to type in): resolves with { button, text }. */
function askUser(q) {
  return new Promise(resolve => {
    $('qtitle').textContent = q.title || (S.sheet === 'planner' ? 'Your Lesson Planner asks' : 'Your Hub asks');
    $('qtext').textContent = q.text || '';
    const input = $('qinput'); input.hidden = q.kind !== 'prompt'; input.value = '';
    const btns = $('qbtns'); btns.textContent = '';
    const set = { OK: ['OK'], OK_CANCEL: ['OK', 'CANCEL'], YES_NO: ['YES', 'NO'], YES_NO_CANCEL: ['YES', 'NO', 'CANCEL'] }[q.buttons] || ['OK'];
    const words = { OK: 'OK', CANCEL: 'Cancel', YES: 'Yes', NO: 'No' };
    const done = b => { $('qback').hidden = true; qWait = null; resolve({ button: b, text: input.value }); catchUp(); };
    set.forEach((b, i) => { const x = el('button', i ? 'link' : 'primary', words[b]); x.type = 'button'; x.addEventListener('click', () => done(b)); btns.appendChild(x); });
    qWait = () => done(set.indexOf('CANCEL') >= 0 ? 'CANCEL' : set.indexOf('NO') >= 0 ? 'NO' : 'CLOSE');
    $('qback').hidden = false;
    (q.kind === 'prompt' ? input : btns.firstChild).focus();
    input.onkeydown = e => { if (e.key === 'Enter') done(set[0]); };
  });
}
document.addEventListener('keydown', e => { if (e.key === 'Escape' && qWait) qWait(); });

function toast(text, tone) {
  const t = $('toast');
  t.textContent = text; t.className = 'toast' + (tone ? ' ' + tone : ''); t.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { t.hidden = true; }, tone === 'bad' ? 12000 : 6000);
}

// ---------------------------------------------------------------------------------------------- your Hub's windows
const DLGS = [];
/** One of your Hub's windows (a dialog, or a sidebar at the right), its own page in a sealed frame. 0.9: or your Lesson Planner's (sheet). */
function openDialog(d, fn, sheet) {
  const side = d.kind === 'sidebar';
  DLGS.filter(x => x.side === side).forEach(closeDialog);   // one sidebar and one dialog at a time, as in Sheets (0.9: a dialog opened from another takes its place)
  const box = el('div', 'dlg ' + (side ? 'side' : 'modal'));
  const bar = el('div', 'dlgbar');
  bar.appendChild(el('span', 'dlgtitle', d.title || ''));
  const x = el('button', 'link dlgx', '✕'); x.type = 'button'; x.title = 'Close'; x.setAttribute('aria-label', 'Close');
  bar.appendChild(x); box.appendChild(bar);
  const fr = document.createElement('iframe');
  fr.setAttribute('sandbox', 'allow-scripts allow-popups allow-popups-to-escape-sandbox allow-modals allow-downloads');
  fr.setAttribute('allow', 'clipboard-write');
  fr.setAttribute('referrerpolicy', 'no-referrer');
  fr.title = d.title || (sheet === 'planner' ? 'Your Lesson Planner\'s window' : /^t:/.test(String(sheet || '')) ? 'Your tool\'s window' : 'Your Hub\'s window');
  fr.src = 'dialog.html';
  const w = Math.min(side ? 320 : Math.max(320, d.w || 480), window.innerWidth - 24), h = Math.min(Math.max(220, d.h || 520), window.innerHeight - 90);
  fr.style.width = side ? '100%' : w + 'px'; fr.style.height = side ? 'calc(100% - 40px)' : h + 'px';
  box.appendChild(fr);
  const back = side ? null : el('div', 'dlgback');
  if (back) { back.appendChild(box); $('dlgs').appendChild(back); } else $('dlgs').appendChild(box);
  const D = { fr, box, back, side, html: d.html, title: d.title || '', fn, sent: false, sheet: sheet === 'planner' || /^[th]:/.test(String(sheet || '')) ? sheet : 'hub' };   // (1.1: or a tool's: 't:<id>'; 1.2: opened by a run in your Hub or planner: 'h:hub', 'h:planner')
  DLGS.push(D);
  x.addEventListener('click', () => closeDialog(D));
  document.body.classList.toggle('with-side', DLGS.some(z => z.side));
  return D;
}
function closeDialog(D) {
  const i = DLGS.indexOf(D); if (i < 0) return;
  DLGS.splice(i, 1);
  (D.back || D.box).remove();
  document.body.classList.toggle('with-side', DLGS.some(z => z.side));
}
function closeAllDialogs(sheet) { DLGS.slice().filter(D => !sheet || D.sheet === sheet).forEach(closeDialog); }   // 0.9: one sheet's only, when named
window.addEventListener('message', async e => {
  const D = DLGS.find(z => z.fr.contentWindow === e.source);
  if (!D) return;
  const m = e.data || {};
  if (m.t === 'ready' && !D.sent) { D.sent = true; D.fr.contentWindow.postMessage({ t: 'page', html: D.html }, '*'); return; }
  // 1.4: the window asked for the cursor (Chrome lets a frame like this put it in a box only once it has the focus)
  if (m.t === 'focusme') { try { D.fr.focus(); } catch (e) { /* closed */ } D.fr.contentWindow.postMessage({ t: 'focus' }, '*'); return; }
  if (m.t === 'close') return closeDialog(D);
  if (m.t === 'size') { if (!D.side && m.h) D.fr.style.height = Math.min(m.h, window.innerHeight - 90) + 'px'; if (!D.side && m.w) D.fr.style.width = Math.min(m.w, window.innerWidth - 24) + 'px'; return; }
  if (m.t !== 'run' || typeof m.fn !== 'string') return;
  if (/^h:/.test(D.sheet)) {   // 1.2: a window your Hub or planner opened in the sheet itself: its calls run there too
    const r = await hostRun(D.sheet.slice(2), m.fn, Array.isArray(m.args) ? m.args : [], [], D.title || m.fn, true, D.where);
    const ok = !!(r && r.ok);
    if (DLGS.indexOf(D) >= 0) D.fr.contentWindow.postMessage({ t: 'done', n: m.n, ok, value: ok ? r.value : null, error: ok ? '' : (r && r.error) || 'Stopped.' }, '*');
    return;
  }
  if (/^t:/.test(D.sheet)) {   // 1.1: one of your tools' windows: its function, run in its own sheet by your helper
    const r = await toolAct(D.sheet.slice(2), m.fn, Array.isArray(m.args) ? m.args : [], D.title || m.fn, true);
    const ok = !!(r && !r.error && !r.ask);
    if (DLGS.indexOf(D) >= 0) D.fr.contentWindow.postMessage({ t: 'done', n: m.n, ok, value: ok ? (r.value === undefined ? null : r.value) : null, error: ok ? '' : (r && r.error) || 'Stopped.' }, '*');
    return;
  }
  if (D.sheet === 'planner') {   // 0.9: one of your Lesson Planner's windows: its function, on its copy
    const r = await plannerAct(m.fn, Array.isArray(m.args) ? m.args : [], D.title || m.fn, true);
    const ok = !!(r && r.ok);
    const error = r ? (r.refused ? r.error || 'That ' + plainWords(r.refused) + ', which the app doesn\'t save. Use it in your Lesson Planner in Sheets.' : r.error) : 'Stopped.';
    if (DLGS.indexOf(D) >= 0) D.fr.contentWindow.postMessage({ t: 'done', n: m.n, ok, value: ok ? r.value : null, error: ok ? '' : error }, '*');
    return;
  }
  // a call from the window: your Hub's function, on the copy; the answer goes back to the window that asked
  // 0.6: a grade intervention's student, with Family emails in the app on: the counselor's and administrator's emails come first
  if (m.fn === 'interventionLoad' && Array.isArray(m.args) && hub && hub.family) await ensureFamily(m.args[0]);
  const r = await runAct(m.fn, Array.isArray(m.args) ? m.args : [], D.title || LABELS[D.fn] || m.fn, true);
  const ok = !!(r && r.ok);
  const error = r ? (r.refused ? r.error || 'That ' + plainWords(r.refused) + ', which the app doesn\'t save. Use it in your Hub in Sheets.' : r.error) : 'Stopped.';
  if (DLGS.indexOf(D) >= 0) D.fr.contentWindow.postMessage({ t: 'done', n: m.n, ok, value: ok ? r.value : null, error: ok ? '' : error }, '*');
});

// ---------------------------------------------------------------------------------------------- your Hub's menu
function renderMenu() {
  const pop = $('menupop'); pop.textContent = '';
  const P = S.sheet === 'planner' && typeof PL !== 'undefined';   // 0.9: your Lesson Planner's menu when it's on screen
  let T = /^t:/.test(String(S.sheet || '')) && typeof toolMenus === 'function' ? S.sheet.slice(2) : '';   // 1.1: a tool's own menu
  // 1.2: a live tab of your Hub or planner: their own menu, each item done in the sheet with the tab and cell you picked
  const HT = T && typeof hostSheet === 'function' ? hostSheet(T) : '', LIVE = HT ? TL.open[T] || {} : null;
  if (HT) T = '';
  const PP = P || HT === 'planner';
  const menus = T ? toolMenus() || [] : PP ? (PL.loaded && PL.loaded.menu) || [] : (S.loaded && S.loaded.menu) || [];
  const add = (items, depth) => items.forEach(it => {
    if (it.sep) { pop.appendChild(el('hr')); return; }
    if (it.sub) { pop.appendChild(el('div', 'menuhead' + (depth ? ' sub' : ''), it.sub.name)); add(it.sub.items, depth + 1); return; }
    if (!PP && !T) LABELS[it.fn] = it.label;
    const b = el('button', 'menuitem' + (depth ? ' sub' : ''), it.label); b.type = 'button'; b.setAttribute('role', 'menuitem');
    b.addEventListener('click', () => {
      pop.hidden = true;
      if (LIVE) return hostRun(HT, it.fn, [], [], it.label.replace(/[…\s]+$/, ''), false, { tab: LIVE.tab, cell: LIVE.cell });
      if (T) toolAct(T, it.fn, [], it.label.replace(/[…\s]+$/, '')); else if (PP) plannerAct(it.fn, [], it.label.replace(/[…\s]+$/, '')); else runAct(it.fn, [], it.label);
    });;
    pop.appendChild(b);
  });
  menus.forEach(m => { pop.appendChild(el('div', 'menuhead top', m.name)); add(m.items, 0); });
  // 1.2: every other tab of your Hub or planner (the seating chart, the School Calendar, a Canvas tool…), live from the sheet
  const own = !T && typeof hostId === 'function' ? (PP ? 'planner' : 'hub') : '', ownId = own ? hostId(own) : '';
  if (ownId && typeof toolApp === 'function' && toolApp(ownId) && !LIVE) {
    pop.appendChild(el('hr'));
    const b = el('button', 'menuitem', '📑  Every tab of your ' + (own === 'planner' ? 'Lesson Planner' : 'Hub') + ', live from the sheet'); b.type = 'button'; b.setAttribute('role', 'menuitem');
    b.addEventListener('click', () => { pop.hidden = true; openPlace(toolKey(ownId), ''); });
    pop.appendChild(b);
  }
  // 1.4: this Mac's connection, always at hand (not only at the foot of the page, under your whole Hub)
  if (!T && !LIVE) {
    pop.appendChild(el('hr')); pop.appendChild(el('div', 'menuhead top', 'This Mac'));
    [['🔑  Change the app\'s link and key…', 'switch'], ['🗑️  Forget this Mac…', 'forget']].forEach(([label, id]) => {
      const b = el('button', 'menuitem', label); b.type = 'button'; b.setAttribute('role', 'menuitem');
      b.addEventListener('click', () => { pop.hidden = true; $(id).hidden = false; $(id).click(); });
      pop.appendChild(b);
    });
  }
  if (!menus.length) pop.appendChild(el('p', 'muted', T ? 'Its menu shows here once it has opened.' : PP ? 'Your Lesson Planner\'s menu shows here after a read.' : 'Your Hub\'s menu shows here after a read.'));
  if (T) { pop.appendChild(el('p', 'muted small', 'Each item runs in the sheet itself, through your Teacher Toolkit (a second or two each), as it does in Sheets. Setting the sheet up and its timers stay in Sheets: those items say so.')); return; }
  if (LIVE) { pop.appendChild(el('p', 'muted small', 'This tab is live from ' + (HT === 'planner' ? 'your Lesson Planner' : 'your Hub') + ': each item runs there, through your Teacher Toolkit, with the cell you clicked (as in Sheets).')); return; }
  pop.appendChild(el('p', 'muted small', PP ? 'Each item runs on this Mac at once, and what it saves goes to your Lesson Planner in the background. One that reaches outside your planner (Canvas, Drive, Claude, Google Calendar, other sheets) or changes a tab the app doesn\'t keep is done in your planner itself, through your Teacher Toolkit (it shows the clock while it works).'
    : 'Each item runs on this Mac at once, and what it saves goes to your Hub in the background. One that reaches outside your Hub (Canvas, Drive, Google Tasks, other sheets) or changes a tab the app doesn\'t keep is done in your Hub itself, through your Teacher Toolkit (it shows the clock while it works).'));
}
$('menu-btn').addEventListener('click', e => {
  const pop = $('menupop');
  if (!pop.hidden) { pop.hidden = true; return; }
  renderMenu();
  const r = e.currentTarget.getBoundingClientRect();
  pop.hidden = false;
  pop.style.left = Math.max(8, Math.min(window.innerWidth - pop.offsetWidth - 8, r.left)) + 'px';
  pop.style.top = (r.bottom + 4) + 'px';
});
$('saves').addEventListener('click', e => {
  const pop = $('savepop');
  if (!pop.hidden) { pop.hidden = true; return; }
  SAVES.list.forEach(x => { if (x.state === 'failed') x.seen = true; });
  renderSaves();
  const r = e.currentTarget.getBoundingClientRect();
  pop.hidden = false;
  pop.style.left = Math.max(8, Math.min(window.innerWidth - pop.offsetWidth - 8, r.right - pop.offsetWidth)) + 'px';
  pop.style.top = (r.bottom + 4) + 'px';
});
document.addEventListener('mousedown', e => {
  ['menupop', 'savepop'].forEach(id => { const p = $(id); if (!p.hidden && !p.contains(e.target) && !e.target.closest('#menu-btn,#saves')) p.hidden = true; });
});

// ---------------------------------------------------------------------------------------------- words you change
let editing = null;
function onEditCell(cell, rect) {
  editing = cell;
  const pop = $('editpop'), t = $('edittext');
  t.value = cell.text || '';
  pop.hidden = false;
  const W = Math.max(320, Math.min(640, rect.width + 40));
  pop.style.width = W + 'px';
  pop.style.left = Math.max(8, Math.min(window.innerWidth - W - 8, rect.left)) + 'px';
  const below = rect.bottom + 4, h = pop.offsetHeight;
  pop.style.top = (below + h < window.innerHeight - 8 ? below : Math.max(8, rect.top - h - 4)) + 'px';
  t.focus(); t.setSelectionRange(t.value.length, t.value.length);
}
$('editcancel').addEventListener('click', () => { $('editpop').hidden = true; editing = null; catchUp(); });
$('editsave').addEventListener('click', () => {
  const c = editing; $('editpop').hidden = true; editing = null;
  if (c && $('edittext').value !== c.text) pick(c.a1, $('edittext').value);
});
$('edittext').addEventListener('keydown', e => { if (e.key === 'Escape') $('editcancel').click(); if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) $('editsave').click(); });

// ---------------------------------------------------------------------------------------------- family emails (opt-in)
/**
 * With Family emails in the app on (your helper's Settings): before a student is picked on Student Overview or the
 * Family email view, that one family's contacts and email record (and the counselor's and administrator's emails
 * for the copy) come from your Hub. Kept in this window's memory only, like the rest of the copy.
 */
async function ensureFamily(student) {
  student = String(student || '').trim();
  if (!student || !hub || !hub.family || !S.loaded || S.familyWhole) return;   // 0.7: the whole family tabs came with the read
  S.family = S.family || {};
  if (S.family[student]) return;
  say('status', 'Getting this student\'s family contacts from your Hub…');
  try {
    const people = await ask({ op: 'people', student });
    const j = await helperTry('family', { student, staff: people.staff || [] });
    if (!j) throw new Error('your helper couldn\'t be reached');
    if (!j.ok) throw new Error(j.error);
    await ask({ op: 'family', data: j });
    S.family[student] = true; S.pages = {};
    say('status', '');
  } catch (e) { say('status', 'Family contacts didn\'t come: ' + plainWords(e.message) + '.', 'bad'); }
}

// ---------------------------------------------------------------------------------------------- 0.6: print on this Mac
/** A view caught up after a background read, once nothing is open that a redraw would pull out from under you. */
function catchUp() {
  if (typeof plannerCatchUp === 'function') plannerCatchUp();   // 0.9
  if (S.redraw && S.loaded && calm() && S.sheet === 'hub') { S.redraw = false; S.pages = {}; show(S.view); }
}

/**
 * A page your Hub would have saved as a PDF in your Drive (a grade intervention's agreement, the PDFs for a meeting),
 * drawn here as your Hub laid it out, a sheet of paper at a time. Chrome's print window prints it or saves it as a
 * PDF (its file name is your Hub's). Nothing is sent anywhere.
 */
const PAPER = { w: 8.5 * 96, h: 11 * 96, mx: 0.35 * 96, my: 0.4 * 96 };
function paperChunks(page, maxH) {
  const out = [], inMerge = r => page.merges.some(m => m[0] < r && r <= m[0] + m[2] - 1);
  const words = new Set(page.cells.filter(c => c[2] !== '' && c[2] !== null && c[2] !== undefined).map(c => c[0]));
  let r0 = 1, h = 0;
  for (let r = 1; r <= page.nR; r++) {
    const rh = page.rowH[r - 1] || 0;
    if (h + rh > maxH && r > r0) {
      let cut = r; while (cut > r0 + 1 && inMerge(cut)) cut--;   // never through a merged cell
      if (cut > r0 + 1 && !words.has(cut - 1) && words.has(cut)) cut--;   // a blank line (to sign on) stays with the words under it
      out.push([r0, cut - 1]); r0 = cut; h = 0; for (let q = cut; q < r; q++) h += page.rowH[q - 1] || 0;
    }
    h += rh;
  }
  out.push([r0, page.nR]);
  return out.map(([a, b]) => Object.assign({}, page, {
    nR: b - a + 1, rowH: page.rowH.slice(a - 1, b), frozenR: 0, pickers: [], buttons: [],
    cells: page.cells.filter(c => c[0] >= a && c[0] <= b).map(c => [c[0] - a + 1].concat(c.slice(1).map((v, i) => (i === 3 && v && typeof v === 'object' ? Object.assign({}, v, { pick: undefined, edit: undefined }) : v)))),
    merges: page.merges.filter(m => m[0] >= a && m[0] <= b).map(m => [m[0] - a + 1, m[1], Math.min(m[2], b - m[0] + 1), m[3]])
  }));
}
/** Rows your Hub never sized grow to fit their wrapped words, as Sheets shows them (measured here, as draw.js measures). */
const measure = document.createElement('canvas').getContext('2d');
function fitRows(page) {
  const auto = new Set(page.autoRows || []); if (!auto.size) return page;
  const PT = 4 / 3, LH = 1.25, rowH = page.rowH.slice();
  const multi = new Set(); page.merges.forEach(m => { for (let i = 0; i < m[2]; i++) for (let j = 0; j < m[3]; j++) if (i || j) multi.add((m[0] + i) + ',' + (m[1] + j)); });
  const span = new Map(page.merges.map(m => [m[0] + ',' + m[1], m]));
  page.cells.forEach(c => {
    const [r, col, text, k] = c, f = page.fmts[k] || {};
    if (!auto.has(r) || !text || f.wrap !== 'WRAP' || multi.has(r + ',' + col)) return;
    const m = span.get(r + ',' + col); if (m && m[2] > 1) return;
    let w = 0; for (let j = 0; j < (m ? m[3] : 1); j++) w += page.hiddenCols[col - 1 + j] ? 0 : page.colW[col - 1 + j] || 0;
    measure.font = (f.style === 'italic' ? 'italic ' : '') + (f.weight === 'bold' ? '700 ' : '400 ') + ((f.size || 10) * PT) + 'px ' + (f.family ? '"' + f.family + '", ' : '') + 'Arial, sans-serif';
    let lines = 0;
    String(text).split('\n').forEach(par => {
      let line = '';
      par.split(/(\s+)/).forEach(word => { const t = line + word; if (line && measure.measureText(t.trimEnd()).width > w - 7) { lines++; line = word.trimStart(); } else line = t; });
      lines++;
    });
    rowH[r - 1] = Math.max(rowH[r - 1], Math.ceil(lines * (f.size || 10) * PT * LH + 5));
  });
  return Object.assign({}, page, { rowH });
}
function openPrint(prints) {
  const host = $('printpages'); host.textContent = '';
  prints.forEach((p, i) => {
    const pg = p.page ? fitRows(p.page) : null; if (!pg) return;
    const land = !!p.landscape, W = (land ? PAPER.h : PAPER.w) - 2 * PAPER.mx, H = (land ? PAPER.w : PAPER.h) - 2 * PAPER.my - 8;
    const width = pg.colW.reduce((t, w, c) => t + (pg.hiddenCols[c] ? 0 : w), 0), tall = pg.rowH.reduce((t, h) => t + h, 0);
    let z = Math.min(1, W / Math.max(1, width));
    if (tall * z > H && tall * z <= H / 0.9) z = H / tall;   // a page just over one sheet is made a little smaller to stay on one
    const doc = el('section', 'printdoc' + (land ? ' land' : '')); doc.dataset.i = i;
    const bar = el('div', 'printhead');
    bar.appendChild(el('span', 'printname', String(p.name || p.title || 'Page').replace(/\.pdf$/i, '')));
    const go = el('button', 'primary', '🖨 Print or save as PDF'); go.type = 'button'; go.addEventListener('click', () => printOne(i, p));
    bar.appendChild(go); doc.appendChild(bar);
    paperChunks(pg, H / z).forEach(ch => {
      const sheet = el('div', 'paper'); sheet.style.width = W + 'px';
      const inner = el('div', 'tk-page'); inner.style.zoom = z; sheet.appendChild(inner);
      TKdraw.draw(inner, ch, {});
      doc.appendChild(sheet);
    });
    host.appendChild(doc);
  });
  $('printback').hidden = false;
  $('printclose').focus();
}
function printOne(i, p) {
  const docs = [...document.querySelectorAll('#printpages .printdoc')];
  docs.forEach(d => d.classList.toggle('noprint', Number(d.dataset.i) !== i));
  const st = $('printpage'); st.textContent = '@page { size: letter ' + (p.landscape ? 'landscape' : 'portrait') + '; margin: 0.4in 0.35in; }';
  const was = document.title; document.title = String(p.name || 'Toolkit App').replace(/\.pdf$/i, '');   // the file name Chrome offers
  const back = () => { document.title = was; docs.forEach(d => d.classList.remove('noprint')); window.removeEventListener('afterprint', back); };
  window.addEventListener('afterprint', back);
  window.print();
}
$('printclose').addEventListener('click', () => { $('printback').hidden = true; $('printpages').textContent = ''; });
document.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('printback').hidden) $('printclose').click(); });
