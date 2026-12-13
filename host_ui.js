// Toolkit App · host_ui.js (1.2)
// What the app's copy of your Teacher Hub or Lesson Planner can't do is done in the sheet itself: Drive, Canvas, Google
// Calendar and Tasks, another of your sheets, a tab the app doesn't save or doesn't have. Your Toolkit Helper runs the
// same function there, with the sheet's own code, as Sheets would (helper 1.2: toolrun.js, your Hub and planner as
// "host" sheets). The order is the same each time: your changes still on their way go first; the function runs in the
// sheet, asking its questions here; its windows open here and their buttons run in the sheet too; the app then reads
// the tabs that changed. A tab the app doesn't draw itself (the planner's Canvas tools, the seating chart, the School
// Calendar) opens here live from the sheet, as your other tools do (tools_ui.js).
/* global $, S, PL, TL, hub, conn, store, toast, askUser, openDialog, openPlace, toolKey, toolCallBig, toolApp, runId,
   plainWords, pendingOf, pumpSaves, readAll, plannerRead, touch */
'use strict';
const HOST = { read: {}, waiting: 0 };
const HOST_WORDS = { hub: 'your Hub', planner: 'your Lesson Planner' };
// the app's own views of each (drawn here from the copy): a run that goes to one of these shows it here
const HUB_VIEW_OF = { 'Dashboard': 'dashboard', 'Student Overview': 'student', 'Students to Watch': 'watch', 'MTSS Planning': 'mtss', 'Parent Email': 'email' };
const PLANNER_OWN = ['Home', 'Day', 'Week', 'Month', 'Semester', 'Lessons', 'Files', 'Units', 'Standards', 'Calendar', 'Settings', 'Sections', 'Section Notes',
  'Bell Schedules', 'Reflections', 'History', 'Workflow Note'];

/** The sheet's ID ('' when it isn't connected or read yet). */
function hostId(w) { return w === 'planner' ? (typeof PL !== 'undefined' && PL.info && PL.info.id) || '' : (hub && hub.id) || ''; }
/** 'hub' or 'planner' for one of their IDs, else ''. */
function hostSheet(id) { if (!id) return ''; if (hub && hub.id === id) return 'hub'; if (typeof PL !== 'undefined' && PL.info && PL.info.id === id) return 'planner'; return ''; }
/** Where the app shows one of their tabs itself: { tool, view }, or null (it opens live from the sheet). */
function hostPlace(id, tab) {
  const w = hostSheet(id);
  if (w === 'hub' && HUB_VIEW_OF[tab]) return { tool: 'hub', view: HUB_VIEW_OF[tab] };
  if (w === 'planner' && PLANNER_OWN.indexOf(tab) >= 0) return { tool: 'planner', view: tab };
  return null;
}

/**
 * One of their functions, done in the sheet itself (the copy said it can't: r.sheet). answers: the ones you gave on
 * the copy already (the sheet asks the same questions in the same order: you aren't asked twice). where: the tab and
 * cell picked on a live tab (its menu runs there, as in Sheets). Returns what a run on the copy returns to a window:
 * { ok, value } or { error }.
 */
async function hostRun(w, fn, args, answers, label, quiet, where) {
  touch();
  const id = hostId(w), words = HOST_WORDS[w];
  const fail = msg => { if (!quiet) toast(msg, 'bad'); return { error: msg }; };
  if (!conn || conn.kind !== 'helper') return fail('That one is done in ' + words + ' itself, through your Teacher Toolkit: connect the app with its link and key.');
  if (!id || !(TL.apps || []).some(a => a.id === id && a.host)) return fail('That one is done in ' + words + ' itself, by your Teacher Toolkit 3.0 (or a Toolkit Helper 1.2 or later): update it (★ Finish updating, then Deploy ▸ Manage deployments ▸ ✏️ ▸ New version), then ↻ Read again.');
  if (S.offline) return fail('That one is done in ' + words + ' itself, on Google: it waits until you\'re back online.');
  // your changes still on their way go first, so the sheet has them before it runs
  if (typeof pendingOf === 'function' && pendingOf(w).length) {
    toast('Sending your last changes to ' + words + ' first…');
    if (typeof pumpSaves === 'function') pumpSaves(true);
    const t0 = Date.now();
    while (pendingOf(w).length && Date.now() - t0 < 90000 && !S.offline) await new Promise(r => setTimeout(r, 400));
    if (pendingOf(w).length) return fail('Your last changes haven\'t reached ' + words + ' yet, so that one waits (it would run without them). Try again in a moment.');
  }
  const props = w === 'planner' ? hostScreen() : null;
  let r, shown = 0;
  answers = (answers || []).slice();
  for (let k = 0; k < 8; k++) {
    try { r = await toolCallBig(Object.assign({ id, fn, args: args || [], answers, rid: runId(), noPage: true }, props ? { props } : {}, where ? { tab: where.tab || '', cell: where.cell || '' } : {}), (label || fn) + ' (in ' + words + ')'); }
    catch (e) { r = { error: plainWords(e.message) }; break; }
    if (!r.ask) break;
    for (const a of (r.alerts || []).slice(shown)) await askUser({ kind: 'alert', title: a.title || capital(words), text: a.text, buttons: 'OK' });
    shown = (r.alerts || []).length;
    answers = answers.concat([await askUser({ kind: r.ask.kind, title: r.ask.title || capital(words) + ' asks', text: r.ask.text, buttons: r.ask.buttons })]);
  }
  if (r && r.alerts) r.alerts = r.alerts.slice(shown);
  return hostAfter(w, id, r || { error: 'Stopped.' }, label, quiet, where);
}
const capital = t => t.charAt(0).toUpperCase() + t.slice(1);
/** What the planner has on screen (the lesson you're on, the week…), for a run in the sheet. */
function hostScreen() {
  try { if (PL.page && PL.page.screen) return PL.page.screen; return JSON.parse(store.get('pscreen') || '{}') || {}; } catch (e) { return {}; }
}
/** After a run in the sheet: its windows and words here, the tab it went to, and the app's copy catching up. */
function hostAfter(w, id, r, label, quiet, where) {
  const words = HOST_WORDS[w];
  if (r.error && !quiet) toast(r.sheetOnly ? r.error + ' (⋮⋮⋮ has its link: ' + capital(words.replace(/^your /, '')) + ' in Sheets ↗)' : r.error, 'bad');
  (r.dialogs || []).forEach(d => { const D = openDialog(d, label || '', 'h:' + w); if (D && where) D.where = where; });   // (its calls work on the same tab and cell)
  if (r.toasts && r.toasts.length) toast(r.toasts.join('  ·  '));
  (async () => { for (const a of (r.alerts || [])) await askUser({ kind: 'alert', title: a.title || capital(words), text: a.text, buttons: 'OK' }); })();
  if (!r.error || r.alerts) hostReadSoon(w);
  if (r.went) {
    const own = hostPlace(id, r.went);
    if (own) openPlace(own.tool, own.view);
    else if (typeof toolApp === 'function' && toolApp(id)) openPlace(toolKey(id), r.went);   // a tab the app doesn't draw: live from the sheet
  }
  return r.error ? { error: r.error, sheetOnly: !!r.sheetOnly } : { ok: true, value: r.value === undefined ? null : r.value, insheet: true };
}
/** The app's copy reads what changed in the sheet (only the tabs that changed), a moment after the last run. */
function hostReadSoon(w) {
  clearTimeout(HOST.read[w]);
  HOST.read[w] = setTimeout(() => {
    try { if (w === 'planner') { if (typeof plannerRead === 'function') plannerRead(); } else if (typeof readAll === 'function') readAll(); }
    catch (e) { /* the next check reads it */ }
  }, 1500);
}

if (typeof LOCAL !== 'undefined' && LOCAL) window.__tkHost = HOST;   // (tests only)
