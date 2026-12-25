// Start-up check. For a few seconds after a site update a file of the new version may not have
// reached every server yet; then the page would stay empty. Instead: wait and load again with
// fresh files after 2, 4, 8 and 15 seconds (per tab, shared with src/client/lazyLoad.ts), then
// show «Обновить». Once the app's main file has run, lazyLoad.ts takes over.
(function () {
  var KEY = 'arzu:recover', WINDOW = 180000, DELAYS = [2, 4, 8, 15];
  function tries() {
    try {
      return JSON.parse(sessionStorage.getItem(KEY) || '[]').filter(function (t) { return Date.now() - t < WINDOW; });
    } catch (e) { return []; }
  }
  function fresh(full) {
    var go = function () { location.reload(); };
    var steps = [];
    if (window.caches) steps.push(caches.keys().then(function (names) { return Promise.all(names.map(function (n) { return caches.delete(n); })); }));
    if (full && navigator.serviceWorker) steps.push(navigator.serviceWorker.getRegistration().then(function (r) { return r && r.unregister(); }));
    Promise.all(steps).then(go, go);
  }
  function offer() {
    var root = document.getElementById('root');
    if (!root || document.getElementById('arzu-retry')) return;
    root.innerHTML = '<div style="max-width:440px;margin:18vh auto 0;padding:24px;border-radius:12px;background:#1d2127;color:#e8eaed;font:16px/1.5 system-ui,-apple-system,sans-serif;text-align:center">' +
      '<p style="font-size:20px;font-weight:700;margin:0 0 8px">Сайт не загрузился</p>' +
      '<p style="margin:0 0 18px;opacity:.75">Скорее всего, он только что обновился или пропал интернет. Нажмите «Обновить».</p>' +
      '<button id="arzu-retry" type="button" style="font:inherit;font-weight:600;padding:10px 22px;border-radius:8px;border:0;background:#4f6ef7;color:#fff;cursor:pointer">Обновить</button></div>';
    document.getElementById('arzu-retry').onclick = function () { fresh(true); };
  }
  window.addEventListener('error', function (e) {
    var el = e.target, url = el && (el.src || el.href) || '';
    if (!/\/assets\//.test(url)) return;
    var styles = el.tagName === 'LINK' && el.rel === 'stylesheet';
    if (window.arzuStarted && !styles) return;
    var list = tries();
    if (list.length >= DELAYS.length) { offer(); return; }
    list.push(Date.now());
    try { sessionStorage.setItem(KEY, JSON.stringify(list)); } catch (err) { /* private mode */ }
    setTimeout(function () { fresh(false); }, 1000 * DELAYS[list.length - 1]);
  }, true);
})();
