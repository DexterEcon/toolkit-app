// Toolkit App · tools_ui.js (1.1)
// Your other tools in the app, through their own code: Integrity Workshop and the Accommodation Logger first. Each one
// runs in your Toolkit Helper, on its own sheet (helper 1.1: toolrun.js): the app shows the tool's own tabs, menu,
// picture buttons, windows and questions, and what you do is done in the sheet itself at once (each click is a request
// to your helper: a second or two). Nothing of a tool's is kept on this Mac: its pages live in this window's memory and
// go when the app hides itself.
/* global $, el, S, TB, hub, conn, store, touch, toast, askUser, openDialog, closeAllDialogs, helperCall, sheetNote, drawPage,
   placeShown, tabsDraw, tabsSave, onEditCell, plainWords, TOOL_ICONS, sheetChrome, whoLine, runLabel, LOCAL */
'use strict';
const TL = { apps: [], open: {}, q: Promise.resolve(), say: ['', ''], working: 0, t0: 0, timer: 0 };
const toolKey = id => 't:' + id;
const toolIdOf = sheet => (/^t:/.test(String(sheet || '')) ? String(sheet).slice(2) : '');
const onTool = () => toolIdOf(S.sheet);
/** What the app knows of a tool sheet (from your helper's hello: your Hub's Toolkit Feed). */
function toolApp(id) { return TL.apps.find(a => a.id === id) || null; }
function toolName(id) { const a = toolApp(id) || TL.open[id]; return (a && a.tool) || 'Your tool'; }
function toolShort(id) { const n = toolName(id); return { 'Integrity Workshop': 'Integrity', 'Accommodation Logger': 'Logger' }[n] || n; }
function toolIcon(id) { return (typeof TOOL_ICONS !== 'undefined' && TOOL_ICONS[toolName(id)]) || '🧩'; }

// ---------------------------------------------------------------------------------------------- after hello
/** Your helper answered (app.js connect, through plannerAfterHello): the tool sheets it can open for the app. */
function toolsAfterHello(h) {
  TL.apps = h && Number(h.helper) >= 1.1 && Array.isArray(h.apps) ? h.apps.filter(a => a && a.id && a.tool) : [];
  const id = onTool();
  if (id && !toolApp(id)) {   // a tab from last time whose sheet your helper doesn't list now (or an older helper)
    TB.list = TB.list.filter(t => !toolIdOf(t.tool) || toolApp(toolIdOf(t.tool)));
    if (!TB.list.length) TB.list = [{ tool: 'hub', view: 'dashboard' }];
    TB.i = Math.min(TB.i, TB.list.length - 1); tabsSave(); tabsDraw();
    return setSheet(TB.list[TB.i].tool);
  }
  if (id) toolOpen(id);
}
/** The app hides itself (idle, another window): every tool's pages are forgotten. */
function toolsStop() { TL.open = {}; toolWorking(false); }

// ---------------------------------------------------------------------------------------------- what it says
function toolSay(text, tone) {
  TL.say = [text || '', tone || ''];
  if (!onTool()) return;
  const e = $('status'); e.textContent = text || ''; e.className = 'msg' + (tone ? ' ' + tone : '');
}
/** While your helper works in the sheet: a line with a clock, and the page dimmed a little. */
function toolWorking(on, words) {
  clearInterval(TL.timer); TL.timer = 0;
  document.body.classList.toggle('tool-working', !!on && !!onTool());
  if (!on) { if (TL.working) { TL.working = 0; toolSay(''); } return; }
  TL.working = 1; TL.t0 = performance.now();
  const paint = () => { if (TL.working) toolSay((words || 'Working in the sheet') + '…   ' + Math.floor((performance.now() - TL.t0) / 1000) + ' s'); };
  paint(); TL.timer = setInterval(paint, 1000);
}
const TOOL_WAIT = { topen: 'opening', tpage: 'reading the tab', trun: 'working in the sheet', tedit: 'putting your change in', tpart: 'sending a file in pieces' };
/** One request to your helper about a tool sheet, one at a time (a second click waits for the first). */
function toolCall(action, data, words) {
  const go = async () => {
    toolWorking(true, words);
    try { return await helperCall(action, data, { tries: action === 'tpage' || action === 'topen' ? 2 : 1, doing: TOOL_WAIT[action] + ' (' + toolName(data.id) + ')' }); }
    finally { toolWorking(false); }
  };
  const p = TL.q.then(go, go);
  TL.q = p.catch(() => {});
  return p;
}
const runId = () => { const b = new Uint8Array(10); crypto.getRandomValues(b); return Array.from(b, x => x.toString(16).padStart(2, '0')).join(''); };
/**
 * 1.2: a run whose words are too big for one request (a file sent from a window: a picture, an export) goes to your
 * helper in pieces first (each kept there 10 minutes), then the run names them. One request at a time as before; the
 * pieces themselves go three at a time.
 */
const BIG = { small: 4500, piece: 6000, wire: 6500, atOnce: 3 };   // (each request's address stays well under what Google takes: as saves' pieces)
function toolCallBig(data, words) {
  const big = { args: data.args || [] }; if (data.props) big.props = data.props;
  const body = JSON.stringify(big);
  if (body.length <= BIG.small) return toolCall('trun', data, words);
  const pieces = [];
  for (let i = 0; i < body.length;) { let n = BIG.piece; while (n > 600 && JSON.stringify(body.slice(i, i + n)).length > BIG.wire) n = Math.floor(n / 2); pieces.push(body.slice(i, i + n)); i += n; }
  const pid = 'p' + runId(), rest = Object.assign({}, data, { pid, parts: pieces.length });
  delete rest.args; delete rest.props;
  const go = async () => {
    toolWorking(true, (words || 'Working in the sheet') + ' (sending ' + Math.ceil(body.length / 1024) + ' KB)');
    try {
      let next = 0;
      const one = async () => { while (next < pieces.length) { const i = next++; await helperCall('tpart', { pid, i, n: pieces.length, s: pieces[i] }, { tries: 2, doing: TOOL_WAIT.tpart }); } };
      await Promise.all(Array.from({ length: Math.min(BIG.atOnce, pieces.length) }, one));
      return await helperCall('trun', rest, { tries: 1, doing: TOOL_WAIT.trun + ' (' + toolName(data.id) + ')' });
    } finally { toolWorking(false); }
  };
  const p = TL.q.then(go, go);
  TL.q = p.catch(() => {});
  return p;
}

// ---------------------------------------------------------------------------------------------- opening it, its tabs
/** A tool sheet on screen: its menu and tabs (opened once), then its tab: at once if drawn before, read again behind. */
async function toolOpen(id, tab) {
  const T = TL.open[id];
  if (tab && T) T.tab = tab;
  toolChrome(id);
  if (T && T.menu) return toolShow(id, T.tab, true);
  if (!conn || conn.kind !== 'helper') return sheetNote('Your tools open through your Teacher Toolkit: connect with its link and key.', true);
  if (!toolApp(id)) return sheetNote('Your helper doesn\'t list this sheet for the app now. In your Teacher Toolkit: 🧰 Toolkit ▸ Check my tools, then ↻ Read again.', true);
  sheetNote('Opening ' + toolName(id) + '…');
  let r;
  try { r = await toolCall('topen', { id, tab: tab || (T && T.tab) || '' }, 'Opening ' + toolName(id)); }
  catch (e) { if (onTool() === id) sheetNote(toolName(id) + ' didn\'t open: ' + plainWords(e.message), true); return; }
  const O = TL.open[id] = Object.assign(TL.open[id] || { pages: {} }, { id, sheet: r.sheet, tool: r.tool, version: r.version, menu: r.menu || [], tabs: r.tabs || [], tab: (r.page && r.page.tab) || tab || '' });
  if (r.error) toast(r.error, 'bad');
  // 1.2: your Hub or planner opened live without a tab: its first tab the app doesn't draw itself (its own views stay here)
  if (!tab && typeof hostPlace === 'function' && hostPlace(id, O.tab)) {
    const first = O.tabs.find(t => !hostPlace(id, t.name));
    if (first) { O.menu = O.menu || []; return toolShow(id, first.name); }
  }
  toolAfter(id, r, '', true);
  if (!r.page && onTool() === id) sheetNote(r.pageError ? 'That tab couldn\'t be drawn: ' + r.pageError : 'Nothing to show yet.', !!r.pageError);
  return O;
}
/** One of its tabs: the page drawn last time at once (if any), then the tab as it is now. */
async function toolShow(id, tab, quiet) {
  const T = TL.open[id]; if (!T) return toolOpen(id, tab);
  T.tab = tab || T.tab || (T.tabs[0] && T.tabs[0].name) || '';
  if (!quiet) touch();
  toolNav(id);
  const kept = T.pages[T.tab];
  if (kept) toolDraw(id, kept); else sheetNote('Reading ' + T.tab + '…');
  let r;
  try { r = await toolCall('tpage', { id, tab: T.tab }, 'Reading ' + T.tab); }
  catch (e) { if (!kept && onTool() === id) sheetNote(T.tab + ' couldn\'t be read: ' + plainWords(e.message), true); else toolSay(plainWords(e.message), 'bad'); return; }
  if (r.tabs) T.tabs = r.tabs;
  if (r.page) { T.pages[r.page.tab] = r.page; if (onTool() === id && T.tab === r.page.tab && (!kept || JSON.stringify(kept) !== JSON.stringify(r.page))) toolDraw(id, r.page); }
  toolNav(id);
}
function toolDraw(id, page) {
  const T = TL.open[id]; if (!T || onTool() !== id) return;
  if (T.tab !== page.tab) T.cell = '';
  T.tab = page.tab;
  if (typeof hostSheet === 'function' && hostSheet(id)) page.clicks = true;   // 1.2: a live tab of your Hub or planner: a click picks the cell, as in Sheets
  if (typeof placeShown === 'function') placeShown(toolKey(id), page.tab);
  $('where').textContent = toolName(id) + ' · ' + page.tab;
  drawPage(page);
  const note = page.more ? 'Showing the first ' + page.nR + ' rows of this tab (open it in Sheets for the rest).' : '';
  $('viewnote').textContent = note;
  toolNav(id);
}
/** The bar's buttons for a tool: its tabs, as in Sheets. */
function toolNav(id) {
  const box = $('tnav'); if (!box) return;
  box.textContent = '';
  const T = TL.open[id]; if (!T || onTool() !== id) return;
  T.tabs.forEach(t => {
    const b = el('button', '', t.name); b.type = 'button'; b.dataset.tview = t.name;
    b.setAttribute('aria-current', t.name === T.tab ? 'page' : 'false');
    b.addEventListener('click', e => {
      const own = typeof hostPlace === 'function' ? hostPlace(id, t.name) : null;   // 1.2: your Hub's or planner's own view: the app draws it
      if (own) return openPlace(own.tool, own.view, { newTab: !!(e.metaKey || e.ctrlKey) });
      if (e.metaKey || e.ctrlKey) return openPlace(toolKey(id), t.name, { newTab: true }); openPlace(toolKey(id), t.name);
    });
    box.appendChild(b);
  });
}
/** The words and buttons that go with a tool on screen (planner_ui.js sheetChrome calls this). */
function toolChrome(id) {
  const name = toolName(id), T = TL.open[id];
  $('menu-btn').textContent = '☰  ' + toolShort(id) + ' menu';
  $('what').textContent = 'Your ' + name + ' (' + ((T && T.sheet) || (toolApp(id) || {}).sheet || '') + '), run by its own code in its own sheet through your Teacher Toolkit. What you do here is done in the sheet itself, at once, as in Sheets: each click is a request to your helper (a second or two). Letters, files and emails it makes are made as they are in Sheets. Nothing of it is kept on this Mac.';
  $('where').textContent = name + (T && T.tab ? ' · ' + T.tab : '');
  $('watch').hidden = true; $('sheet').hidden = false; $('fit').hidden = false; $('checkbadge').hidden = true;
  document.querySelector('main').classList.add('wide');
  ['times', 'check', 'kept'].forEach(k => { $(k).textContent = ''; });
  $('who').textContent = 'Your ' + name + ', through your Teacher Toolkit' + (hub && hub.who ? ' · ' + hub.who : '') + (T && T.version ? ' · version ' + T.version : '');
  const s = TL.say; const e = $('status'); e.textContent = s[0]; e.className = 'msg' + (s[1] ? ' ' + s[1] : '');
  toolNav(id);
}

// ---------------------------------------------------------------------------------------------- doing things in it
/**
 * One of its functions (a menu item, a picture button, a call from one of its windows), run in the sheet by your
 * helper. A question stops the run; you answer here, and it runs again with your answers (the tools ask first).
 */
async function toolAct(id, fn, args, label, quiet) {
  touch();
  const T = TL.open[id];
  if (!T) { const r = { error: toolName(id) + ' isn\'t open yet.' }; if (!quiet) toast(r.error, 'bad'); return r; }
  let answers = [], r, shown = 0;
  for (let k = 0; k < 8; k++) {
    try { r = await toolCallBig({ id, fn, args: args || [], answers, tab: T.tab, cell: T.cell || '', rid: runId() }, label ? label : 'Working in ' + toolName(id)); }   // (1.2: in pieces when big; the cell picked)
    catch (e) { r = { error: plainWords(e.message) }; break; }
    if (!r.ask) break;
    for (const a of (r.alerts || []).slice(shown)) await askUser({ kind: 'alert', title: a.title || toolName(id), text: a.text, buttons: 'OK' });
    shown = (r.alerts || []).length;
    answers = answers.concat([await askUser({ kind: r.ask.kind, title: r.ask.title || toolName(id) + ' asks', text: r.ask.text, buttons: r.ask.buttons })]);
  }
  if (r && r.alerts) r.alerts = r.alerts.slice(shown);
  return toolAfter(id, r, label, quiet);
}
/** What a run did: its windows opened, its messages shown, the tab it went to drawn. */
function toolAfter(id, r, label, quiet) {
  if (!r) return r;
  const T = TL.open[id];
  if (typeof hostSheet === 'function' && hostSheet(id) && !r.ask) hostReadSoon(hostSheet(id));   // 1.2: a live page of your Hub or planner: the app's copy catches up
  if (r.error && !quiet) toast(r.sheetOnly ? r.error + ' (⋮⋮⋮ has its link: ' + toolName(id) + ' in Sheets ↗)' : r.error, 'bad');
  (r.dialogs || []).forEach(d => openDialog(d, label || '', toolKey(id)));
  if (r.toasts && r.toasts.length) toast(r.toasts.join('  ·  '));
  (async () => { for (const a of (r.alerts || [])) await askUser({ kind: 'alert', title: a.title || toolName(id), text: a.text, buttons: 'OK' }); })();
  if (T && r.tabs) T.tabs = r.tabs;
  if (T && r.went) T.tab = r.went;
  if (T && r.page) { T.pages[r.page.tab] = r.page; if (onTool() === id && (!r.went || r.page.tab === r.went)) toolDraw(id, r.page); }
  else if (T && (r.again || r.went) && onTool() === id) toolShow(id, T.tab, true);
  if (r.pageError && !quiet) toolSay('The tab couldn\'t be drawn again: ' + r.pageError, 'bad');
  return r;
}
function toolButton(b) { const id = onTool(); if (id) return toolAct(id, b.fn, [], String(b.alt || b.fn)); }
/** 1.2: a cell clicked on a live tab of your Hub or planner: the one the next menu item or button works on (as Sheets' selection). */
function toolCell(r, c, node) {
  const id = onTool(), T = TL.open[id]; if (!T) return;
  let col = '', n = c; while (n > 0) { const q = (n - 1) % 26; col = String.fromCharCode(65 + q) + col; n = Math.floor((n - 1) / 26); }
  T.cell = col + r;
  document.querySelectorAll('#sheet .tk-sel').forEach(x => x.classList.remove('tk-sel'));
  if (node) node.classList.add('tk-sel');
}
/** A dropdown, a checkbox, or words you typed (app.js pick): the value goes in, then the tool's own onEdit. */
async function toolPick(a1, value, sure) {
  const id = onTool(), T = TL.open[id], page = T && T.pages[T.tab];
  if (!page) return;
  touch();
  const m = /^([A-Z]+)(\d+)$/.exec(a1); if (!m) return;
  const c = m[1].split('').reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0), r0 = Number(m[2]);
  if (!sure && toolProtected(page, r0, c)) {
    const a = await askUser({ kind: 'alert', title: 'A protected part of ' + page.tab, text: 'The tool keeps this part up to date itself. Change it anyway?', buttons: 'OK_CANCEL' });
    if (a.button !== 'OK') return;
    sure = true;
  }
  let answers = [], r;
  for (let k = 0; k < 8; k++) {
    try { r = await toolCall('tedit', { id, tab: page.tab, r: r0, c, value, answers, sure: !!sure, rid: runId() }, 'Putting your change in'); }
    catch (e) { r = { error: plainWords(e.message) }; break; }
    if (r.warn) {   // (the sheet's protection, found by your helper)
      const a = await askUser({ kind: 'alert', title: 'A protected part of ' + page.tab, text: r.warn, buttons: 'OK_CANCEL' });
      if (a.button !== 'OK') return; sure = true; continue;
    }
    if (!r.ask) break;
    answers = answers.concat([await askUser({ kind: r.ask.kind, title: r.ask.title || toolName(id) + ' asks', text: r.ask.text, buttons: r.ask.buttons })]);
  }
  return toolAfter(id, r, page.tab + ' · ' + a1);
}
function toolProtected(page, r, c) {
  return (page.protect || []).some(p => r >= p.r1 && r <= p.r2 && c >= p.c1 && c <= p.c2 && !(p.free || []).some(f => r >= f.r1 && r <= f.r2 && c >= f.c1 && c <= f.c2));
}
/** A link in one of its tabs: another of its tabs opens here; anything else in a new browser tab. */
function toolLink(url) {
  const id = onTool(), T = TL.open[id], m = /#gid=(\d+)/.exec(String(url || ''));
  const t = m && T ? T.tabs.find(x => String(x.gid) === m[1]) : null;
  if (t && (!/\/spreadsheets\/d\//.test(url) || url.indexOf(id) >= 0)) return openPlace(toolKey(id), t.name);
  if (/^https:\/\//i.test(url)) window.open(url, '_blank', 'noopener');
}
/** Its menu (from its own onOpen), for the ☰ button (actions.js renderMenu). */
function toolMenus() { const T = TL.open[onTool()]; return T ? T.menu : []; }
/** ↻ Read again on a tool: its tab, read again (and its menu, if it never opened). */
function toolReadAgain() { const id = onTool(); if (!id) return; if (!TL.open[id] || !TL.open[id].menu) return toolOpen(id); return toolShow(id, TL.open[id].tab); }

// ---------------------------------------------------------------------------------------------- typing in a cell
/**
 * Double-click a cell of a tool's tab to type in it, as in Sheets (a dropdown or a checkbox works with one click).
 * Not a cell a formula works out; a protected part asks first.
 */
document.addEventListener('dblclick', e => {
  const id = onTool(); if (!id) return;
  const T = TL.open[id], page = T && T.pages[T.tab], layer = e.target.closest && e.target.closest('#sheet .tk-head, #sheet .tk-body');
  if (!page || !layer || e.target.closest('.tk-btn, .tk-pick, a')) return;
  const inner = layer.closest('.tk-page'), z = Number(inner && inner.style.zoom) || 1, box = layer.getBoundingClientRect();
  const head = layer.classList.contains('tk-body') ? (parseFloat((inner.querySelector('.tk-head') || {}).style ? inner.querySelector('.tk-head').style.height : 0) || 0) : 0;
  const x = (e.clientX - box.left) / z, y = (e.clientY - box.top) / z + head;
  let c = 0, acc = 0; for (let j = 0; j < page.nC; j++) { const w = page.hiddenCols[j] ? 0 : page.colW[j]; if (x < acc + w) { c = j + 1; break; } acc += w; }
  let r = 0; acc = 0; for (let i = 0; i < page.nR; i++) { const h = page.rowH[i] || 0; if (y < acc + h) { r = i + 1; break; } acc += h; }
  if (!r || !c) return;
  const mg = (page.merges || []).find(m => r >= m[0] && r < m[0] + m[2] && c >= m[1] && c < m[1] + m[3]); if (mg) { r = mg[0]; c = mg[1]; }
  if ((page.formulaCells || []).indexOf(r + ',' + c) >= 0) { toast('That cell is worked out by a formula.'); return; }
  if ((page.pickers || []).some(p => p.r === r && p.c === c)) return;
  const cell = page.cells.find(x => x[0] === r && x[1] === c), col = (n => { let s = ''; while (n > 0) { const q = (n - 1) % 26; s = String.fromCharCode(65 + q) + s; n = Math.floor((n - 1) / 26); } return s; })(c);
  const rect = { left: box.left + (x - 0) * z, top: box.top + (y - head) * z, right: box.left + (x + 40) * z, bottom: box.top + (y - head + 20) * z, width: 200, height: 20 };
  e.preventDefault();
  onEditCell({ a1: col + r, r, c, text: cell ? String(cell[2]) : '' }, rect);
});

// ---------------------------------------------------------------------------------------------- tests only
if (typeof LOCAL !== 'undefined' && LOCAL) window.__tkTools = TL;
