// Toolkit App · dialog.js (0.5)
// The frame a window of your Hub's opens in. The app hands it the window's page (the same page Sheets would show);
// this puts a stand-in for google.script.run in front of it and writes the page in. Each google.script.run call
// becomes a message to the app, which runs that function of your Hub's on this Mac's copy and answers. The frame is
// sandboxed (no access to the app, its storage or its key) and can't reach the network (connect-src 'none').
(function () {
  'use strict';
  // The stand-in, written into the window's page ahead of its own scripts (so it's there however the browser treats
  // a page written over another).
  function shim() {
    var seq = 0, waiting = {};
    var send = function (m) { parent.postMessage(m, '*'); };
    // 1.4: a window that puts the cursor in a box (🔎 Find a student's search) before this frame has the focus: Chrome
    // blocks that in a frame like this one, so the app gives the frame the focus and the box gets it then
    var wanted = null, focus0 = HTMLElement.prototype.focus;
    HTMLElement.prototype.focus = function () {
      if (!document.hasFocus()) { wanted = this; send({ t: 'focusme' }); return; }
      return focus0.apply(this, arguments);
    };
    window.addEventListener('message', function (e) {
      if (e.source !== parent || !e.data || e.data.t !== 'focus') return;
      var el = wanted || document.querySelector('[data-tk-autofocus]'); wanted = null;
      if (el && el.isConnected && document.activeElement !== el) { try { focus0.call(el); } catch (err) { /* gone */ } }
    });
    window.addEventListener('message', function (e) {
      if (e.source !== parent) return;
      var d = e.data || {};
      if (d.t !== 'done' || !waiting[d.n]) return;
      var w = waiting[d.n]; delete waiting[d.n];
      setTimeout(function () {
        if (d.ok) { if (w.ok) w.ok(d.value, w.user); }
        else if (w.fail) w.fail(new Error(d.error || 'Your Hub stopped.'), w.user);
        else if (window.console) console.error(d.error);
      }, 0);
    });
    var plain = function (a) {
      if (a && a.tagName === 'FORM') {   // a form, as google.script.run hands it over: its fields by name (not files)
        var o = {};
        Array.prototype.forEach.call(a.elements, function (el) {
          if (!el.name || el.disabled || el.type === 'file') return;
          if ((el.type === 'checkbox' || el.type === 'radio') && !el.checked) return;
          o[el.name] = el.value;
        });
        return o;
      }
      return a === undefined ? null : JSON.parse(JSON.stringify(a));
    };
    var runner = function (ok, fail, user) {
      return new Proxy({}, { get: function (t, k) {
        if (k === 'withSuccessHandler') return function (f) { return runner(f, fail, user); };
        if (k === 'withFailureHandler') return function (f) { return runner(ok, f, user); };
        if (k === 'withUserObject') return function (u) { return runner(ok, fail, u); };
        if (typeof k !== 'string' || k === 'then' || k === 'toJSON') return undefined;
        return function () {
          var n = ++seq; waiting[n] = { ok: ok, fail: fail, user: user };
          var args = Array.prototype.map.call(arguments, plain);
          send({ t: 'run', n: n, fn: k, args: args });
        };
      } });
    };
    window.google = { script: {
      run: runner(null, null, undefined),
      host: { close: function () { send({ t: 'close' }); }, setHeight: function (h) { send({ t: 'size', h: Number(h) || 0 }); }, setWidth: function (w) { send({ t: 'size', w: Number(w) || 0 }); }, editor: { focus: function () {} }, origin: '' },
      url: { getLocation: function (f) { f({ hash: '', parameter: {}, parameters: {} }); } },
      history: { push: function () {}, replace: function () {}, setChangeHandler: function () {} }
    } };
  }
  var started = false;
  window.addEventListener('message', function (e) {
    if (started || e.source !== parent) return;
    var d = e.data || {};
    if (d.t !== 'page' || typeof d.html !== 'string') return;
    started = true;
    // the app's own copy of your Hub's font (the frame doesn't reach Google Fonts, or anywhere else)
    var font = function (w) { return "@font-face{font-family:'Atkinson Hyperlegible';font-weight:" + w + ";src:url(fonts/atkinson-hyperlegible-latin-" + w + "-normal.woff2) format('woff2')}"; };
    var head = '<script>(' + shim.toString() + ')();<\/script><style>' + font(400) + font(700) + '</style>';
    var html = d.html.replace(/<link[^>]*fonts\.(googleapis|gstatic)\.com[^>]*>/gi, '').replace(/@import\s+url\(\s*['"]?https:\/\/fonts\.googleapis\.com[^)]*\)\s*;?/gi, '');
    // 1.4: a box marked autofocus gets the cursor the way the shim gives it (Chrome blocks autofocus in a frame like this)
    html = html.replace(/(<(?:input|textarea|select|button)\b[^>]*?)\sautofocus(?:=(?:"[^"]*"|'[^']*'|[^\s>]*))?/gi, '$1 data-tk-autofocus');
    head += '<script>document.addEventListener("DOMContentLoaded",function(){var el=document.querySelector("[data-tk-autofocus]");if(el)el.focus();});<\/script>';
    var at = html.search(/<head[^>]*>/i);
    html = at >= 0 ? html.replace(/<head[^>]*>/i, function (m) { return m + head; }) : head + html;
    document.open();
    document.write(html);
    document.close();
  });
  parent.postMessage({ t: 'ready' }, '*');
})();
