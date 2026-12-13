// Toolkit App · shell.js (1.1)
// The front door. Your tools: the ⋮⋮⋮ in the band (like Google's), with every sheet your Teacher Toolkit knows (the
// Hub's Toolkit Feed tab): the ones in the app open here, the rest open their sheet in a browser tab until they come
// into the app, and each tool in the app has "Open in Sheets ↗" for when you need the sheet itself. The places you have
// open: tabs under the band (a tool and one of its views); the bar's buttons move the tab you're on, or jump to a tab
// that already shows that view; ⌘-click (or the middle button) opens a new tab. The tabs are remembered on this Mac.
/* global $, el, S, PL, VIEWS, PVIEWS, store, touch, show, setSheet, plannerShow, hub, conn, closePop, LOCAL, ask, TL, toolIdOf, toolApp, toolName, toolShort, toolIcon, toolShow */
'use strict';
const TOOLS = { hub: { name: 'Teacher Hub', short: 'Hub', icon: '🏫', first: 'dashboard' }, planner: { name: 'Lesson Planner', short: 'Planner', icon: '📘', first: 'Home' } };
// the Teacher Hub's own icons for each tool (its Quick links use the same)
const TOOL_ICONS = { 'Teacher Hub': '🏫', 'Lesson Planner': '📘', 'Assessment Workshop': '📝', 'Project Workshop': '🧪', 'Game Workshop': '🎲', 'Integrity Workshop': '⚖️',
  'Accommodation Logger': '🧩', 'Hall Pass': '🚻', 'Teacher Toolkit': '🧰', 'Toolkit App': '🔗' };
const TOOL_ORDER = ['Teacher Hub', 'Lesson Planner', 'Assessment Workshop', 'Project Workshop', 'Game Workshop', 'Integrity Workshop', 'Accommodation Logger', 'Hall Pass', 'Teacher Toolkit', 'Toolkit App'];
const TAB_MAX = 12;
const TB = { list: [], i: 0 };   // the open places: { tool, view }; i: the one on screen
const viewWords = (tool, view) => (toolIdOf(tool) ? String(view || '') : (tool === 'hub' ? (VIEWS[view] || view || '') : (PVIEWS[view] || view || '')).replace(/^\S+\s+/, ''));
// 1.1: a tool sheet in the app (tools_ui.js) is 't:<its id>'; its name and icon come from your helper's list
const toolMeta = tool => { const id = toolIdOf(tool); return id ? { name: toolName(id), short: toolShort(id), icon: toolIcon(id) } : TOOLS[tool]; };
const plannerReady = () => !!(hub && Number(hub.helper) >= 0.9 && conn && conn.kind === 'helper');

// ---------------------------------------------------------------------------------------------- tabs
/** At start-up (app.js): the tabs from last time (or the sheet and view you were on), the waffle and the tabs wired. */
function shellStart() {
  let saved = null; try { saved = JSON.parse(store.get('tabs') || 'null'); } catch (e) { saved = null; }
  const ok = t => t && (TOOLS[t.tool] || toolIdOf(t.tool)) && typeof t.view === 'string' && t.view;   // (1.1: a tool's tab is checked against your helper's list once it answers)
  if (saved && Array.isArray(saved.list)) TB.list = saved.list.filter(ok).slice(0, TAB_MAX);
  if (!TB.list.length) {   // from 0.9: the sheet and the views you were on
    TB.list = [{ tool: 'hub', view: S.view || 'dashboard' }];
    if (store.get('sheet') === 'planner') TB.list.push({ tool: 'planner', view: PVIEWS[store.get('pview')] ? store.get('pview') : 'Home' });
    TB.i = TB.list.length - 1;
  } else TB.i = Math.max(0, Math.min(TB.list.length - 1, Number(saved.i) || 0));
  const cur = TB.list[TB.i];
  S.sheet = cur.tool;
  if (cur.tool === 'hub' && VIEWS[cur.view]) S.view = cur.view;
  if (cur.tool === 'planner') PL.view = cur.view;
  if (toolIdOf(cur.tool)) TL.open[toolIdOf(cur.tool)] = { id: toolIdOf(cur.tool), pages: {}, tabs: [], tab: cur.view };   // 1.1: opened once your helper answers
  $('waffle').addEventListener('click', e => { e.stopPropagation(); toggleWaffle(); });
  document.addEventListener('mousedown', e => { const p = $('wafflepop'); if (!p.hidden && !p.contains(e.target) && !e.target.closest('#waffle,.addtab')) closeWaffle(); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('wafflepop').hidden) closeWaffle(); });
  // the bar's buttons: this tab moves there (or the tab that shows it already comes up); ⌘-click: a new tab
  const wire = (b, tool, view) => {
    b.addEventListener('click', e => openPlace(tool, view(), { newTab: e.metaKey || e.ctrlKey || e.shiftKey }));
    b.addEventListener('auxclick', e => { if (e.button === 1) { e.preventDefault(); openPlace(tool, view(), { newTab: true }); } });
  };
  document.querySelectorAll('#nav [data-view]').forEach(b => wire(b, 'hub', () => b.dataset.view));
  document.querySelectorAll('#nav [data-pview]').forEach(b => wire(b, 'planner', () => b.dataset.pview));
  $('about').addEventListener('click', () => { const w = $('what'); w.hidden = !w.hidden; $('about').setAttribute('aria-expanded', String(!w.hidden)); });
  tabsDraw();
}
function tabsSave() { store.set('tabs', JSON.stringify({ list: TB.list, i: TB.i })); }
function tabsDraw() {
  const bar = $('tabs'); bar.textContent = '';
  TB.list.forEach((t, j) => {
    const b = el('button', 'tab'); b.type = 'button'; b.setAttribute('role', 'tab'); b.setAttribute('aria-selected', String(j === TB.i));
    const M = toolMeta(t.tool);
    b.title = M.name + ' · ' + viewWords(t.tool, t.view) + (j === TB.i ? '' : '   (⌘-click a view to open it in a new tab)');
    b.appendChild(el('span', 'ic', M.icon));
    b.appendChild(el('span', 'lbl', M.short + ' · ' + viewWords(t.tool, t.view)));
    if (TB.list.length > 1) {
      const x = el('span', 'x', '✕'); x.setAttribute('role', 'button'); x.setAttribute('aria-label', 'Close this tab'); x.title = 'Close';
      x.addEventListener('click', e => { e.stopPropagation(); closeTab(j); });
      b.appendChild(x);
    }
    b.addEventListener('click', () => { if (j !== TB.i) activateTab(j); });
    b.addEventListener('auxclick', e => { if (e.button === 1 && TB.list.length > 1) { e.preventDefault(); closeTab(j); } });
    bar.appendChild(b);
  });
  const add = el('button', 'addtab', '+'); add.type = 'button'; add.title = 'Open a tool in a new tab'; add.setAttribute('aria-label', 'Open a tool in a new tab');
  add.addEventListener('click', e => { e.stopPropagation(); toggleWaffle(true); });
  bar.appendChild(add);
}
/** Goes to a place (the bar, a tile, a tab): the tab showing it comes up; else this tab moves there (or a new one opens). */
function openPlace(tool, view, o) {
  o = o || {};
  touch();
  if (tool === 'planner' && !plannerReady()) return;
  const j = TB.list.findIndex(t => t.tool === tool && t.view === view);
  if (j >= 0) TB.i = j;
  else {
    const cur = TB.list[TB.i];
    if (o.newTab || !cur || cur.tool !== tool) { TB.list.splice(TB.i + 1, 0, { tool, view }); TB.i = Math.min(TB.i + 1, TB.list.length - 1); trimTabs(); }
    else cur.view = view;
  }
  tabsSave(); tabsDraw();
  return goPlace(TB.list[TB.i]);
}
function activateTab(j) { TB.i = j; tabsSave(); tabsDraw(); return goPlace(TB.list[j]); }
function closeTab(j) {
  if (TB.list.length < 2) return;
  const was = TB.i;
  TB.list.splice(j, 1);
  if (j < TB.i || TB.i >= TB.list.length) TB.i = Math.max(0, TB.i - 1);
  tabsSave(); tabsDraw();
  if (j === was) goPlace(TB.list[TB.i]);
}
function trimTabs() {
  while (TB.list.length > TAB_MAX) { const k = TB.i === 0 ? 1 : 0; TB.list.splice(k, 1); if (k < TB.i) TB.i--; }
}
function goPlace(t) {
  if (!t) return;
  const id = toolIdOf(t.tool);
  if (S.sheet !== t.tool) {
    if (t.tool === 'hub') S.view = VIEWS[t.view] ? t.view : 'dashboard';
    else if (id) { TL.open[id] = TL.open[id] || { id, pages: {}, tabs: [] }; TL.open[id].tab = t.view; }   // 1.1
    else PL.view = t.view;
    return setSheet(t.tool);
  }
  return t.tool === 'hub' ? show(t.view) : id ? toolShow(id, t.view) : plannerShow(t.view);
}
/** After a view is drawn (by any route: a link inside it, an action that opened another tab): the tab on screen says so. */
function placeShown(tool, view) {
  if (S.sheet !== tool || !view) return;
  const cur = TB.list[TB.i];
  if (cur && cur.tool === tool) { if (cur.view === view) return; cur.view = view; }
  else {
    const j = TB.list.findIndex(t => t.tool === tool && t.view === view);
    if (j >= 0) TB.i = j; else { TB.list.splice(TB.i + 1, 0, { tool, view }); TB.i = Math.min(TB.i + 1, TB.list.length - 1); trimTabs(); }
  }
  tabsSave(); tabsDraw();
}
/** After your helper answers: the waffle, the tabs; a planner tab only with a 0.9 helper. */
function shellAfterHello() {
  $('waffle').hidden = false; $('tabs').hidden = false;
  if (!plannerReady() && TB.list.some(t => t.tool === 'planner')) {
    TB.list = TB.list.filter(t => t.tool !== 'planner');
    if (!TB.list.length) TB.list = [{ tool: 'hub', view: 'dashboard' }];
    TB.i = Math.min(TB.i, TB.list.length - 1); tabsSave(); tabsDraw();
  }
}
/** Hidden (no use for a while, another window): the waffle closes and the tabs go too until your Hub is shown again. */
function shellHide() { closeWaffle(); $('tabs').hidden = true; $('waffle').hidden = true; }

// ---------------------------------------------------------------------------------------------- your tools (the waffle)
function toggleWaffle(newTab) {
  const p = $('wafflepop');
  if (!p.hidden && !newTab) return closeWaffle();
  p.dataset.newTab = newTab ? '1' : '';
  drawWaffle();
  p.hidden = false; $('waffle').setAttribute('aria-expanded', 'true');
  if (S.loaded && !S.feed && !S.feedAsked) loadFeed().then(() => { if (!p.hidden) drawWaffle(); });
  const first = p.querySelector('.tile'); if (first) first.focus();
}
function closeWaffle() { $('wafflepop').hidden = true; $('waffle').setAttribute('aria-expanded', 'false'); }
/** Every sheet your Teacher Toolkit knows, from the Hub's Toolkit Feed tab (Sheet · Tool · Runs · Newest · Status · Link · Role). */
async function loadFeed() {
  S.feedAsked = true;
  try { const r = await ask({ op: 'feed' }); S.feed = (r.rows || []).map(x => ({ sheet: String(x[0] || ''), tool: String(x[1] || ''), status: String(x[4] || ''), link: String(x[5] || ''), role: String(x[6] || '') })).filter(x => x.sheet && /^https:\/\/docs\.google\.com\//.test(x.link)); }
  catch (e) { S.feed = null; }
  finally { S.feedAsked = false; }
}
const sheetIdOf = u => { const m = String(u || '').match(/\/spreadsheets\/d\/([a-zA-Z0-9_-]{20,})/); return m ? m[1] : ''; };
function drawWaffle() {
  const box = $('tiles'); box.textContent = '';
  const newTab = $('wafflepop').dataset.newTab === '1';
  const section = (title, tiles) => { if (!tiles.length) return; box.appendChild(el('h4', '', title)); const g = el('div', 'tilegrid'); tiles.forEach(t => g.appendChild(t)); box.appendChild(g); };
  const tile = (icon, name, sub, o) => {
    const t = o.href ? el('a', 'tile sheets') : el('button', 'tile');
    if (o.href) { t.href = o.href; t.target = '_blank'; t.rel = 'noopener noreferrer'; t.addEventListener('click', () => closeWaffle()); }
    else { t.type = 'button'; t.addEventListener('click', () => { closeWaffle(); o.go(); }); }
    if (o.current) t.setAttribute('aria-current', 'page');
    t.appendChild(el('span', 'ic', icon)); t.appendChild(el('span', 'nm', name)); if (sub) t.appendChild(el('span', 'sub', sub));
    if (o.badge) { const b = el('span', 'badge', o.badge); b.title = o.badgeTitle || ''; t.appendChild(b); }
    t.title = o.title || name;
    return t;
  };
  // in the app
  const inApp = [tile(TOOLS.hub.icon, 'Teacher Hub', 'in the app', { go: () => openTool('hub', newTab), current: S.sheet === 'hub', title: 'Your Teacher Hub, here in the app' })];
  // 1.1: your tools that run here through their own code (your helper lists them: your Hub's Toolkit Feed)
  const appIds = new Set((TL.apps || []).map(a => a.id));
  if (plannerReady()) inApp.push(tile(TOOLS.planner.icon, 'Lesson Planner', hub.planner === false ? 'connect it in your helper' : 'in the app', { go: () => openTool('planner', newTab), current: S.sheet === 'planner', title: 'Your Lesson Planner, here in the app' }));
  (TL.apps || []).filter(a => !a.host).sort((a, b) => (TOOL_ORDER.indexOf(a.tool) + 1 || 99) - (TOOL_ORDER.indexOf(b.tool) + 1 || 99) || a.sheet.localeCompare(b.sheet)).forEach(a => {   // (1.2: not your Hub or planner again: they're above)
    const more = TL.apps.filter(x => x.tool === a.tool && !x.host).length > 1;
    inApp.push(tile(TOOL_ICONS[a.tool] || '🧩', a.tool, more ? a.sheet : 'in the app', { go: () => openTool('t:' + a.id, newTab), current: S.sheet === 't:' + a.id,
      title: a.sheet + ', here in the app (its own code runs in its sheet, through your helper)', badge: /update ready/i.test(a.status) ? '⬆' : '', badgeTitle: 'Update ready: your Teacher Toolkit has a newer version' }));
  });
  section('In the app', inApp);
  // the rest, in Sheets (until they come into the app)
  // (not the sheets the app has: yours, by their link, or the only Hub or planner your Toolkit lists)
  const mine = new Set([hub && hub.id, PL.info && PL.info.id].filter(Boolean)), live = (S.feed || []).filter(x => x.role !== 'master' && x.role !== 'archived');
  const only = t => live.filter(x => x.tool === t).length === 1, here = new Set(['Teacher Hub'].concat(plannerReady() ? ['Lesson Planner'] : []));
  const rows = live.filter(x => !mine.has(sheetIdOf(x.link)) && !appIds.has(sheetIdOf(x.link)) && !(here.has(x.tool) && only(x.tool)));
  rows.sort((a, b) => (TOOL_ORDER.indexOf(a.tool) + 1 || 99) - (TOOL_ORDER.indexOf(b.tool) + 1 || 99) || a.sheet.localeCompare(b.sheet));
  section('Open in Sheets', rows.map(x => tile(TOOL_ICONS[x.tool] || '📄', x.tool || x.sheet, x.sheet === x.tool ? '' : x.sheet.replace(new RegExp('^' + x.tool.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*[-·:]?\\s*', 'i'), ''), {
    href: x.link, title: x.sheet + ' (opens in Sheets, in a new browser tab)', badge: /update ready/i.test(x.status) ? '⬆' : '', badgeTitle: 'Update ready: your Teacher Toolkit has a newer version' })));
  if (!S.feed) box.appendChild(el('p', 'muted small', S.loaded ? (S.feedAsked ? 'Looking for your other sheets…' : 'Your other tools show here once your Teacher Toolkit has listed them in your Hub (🧰 Toolkit ▸ Check my tools).') : 'Your other tools show here once your Hub is read.'));
  else if (!rows.length) box.appendChild(el('p', 'muted small', 'Your Teacher Toolkit lists no other sheets yet.'));
  // the sheets themselves, for when you need them (the emergency way in)
  const foot = el('div', 'foot');
  const link = (text, href) => { if (!href) return; const a = el('a', '', text + ' ↗'); a.href = href; a.target = '_blank'; a.rel = 'noopener noreferrer'; a.addEventListener('click', () => closeWaffle()); foot.appendChild(a); };
  link('Teacher Hub in Sheets', hub && hub.url);
  if (PL.info && PL.info.url) link('Lesson Planner in Sheets', PL.info.url);
  const onT = toolIdOf(S.sheet); if (onT) link(toolName(onT) + ' in Sheets', 'https://docs.google.com/spreadsheets/d/' + onT + '/edit');   // 1.1
  if (foot.childNodes.length) box.appendChild(foot);
}
/** A tool from the waffle: its tab comes up (the one used last), or a new tab opens on the view you were on. */
function openTool(tool, newTab) {
  if (!newTab) {
    for (let j = TB.list.length - 1; j >= 0; j--) if (TB.list[j].tool === tool) { if (tool === S.sheet && j === TB.i) return; return activateTab(j); }
  }
  const id = toolIdOf(tool);
  const view = tool === 'hub' ? (VIEWS[S.view] ? S.view : 'dashboard') : id ? ((TL.open[id] && TL.open[id].tab) || 'Home') : (PL.view || 'Home');
  return openPlace(tool, view, { newTab: true });
}
