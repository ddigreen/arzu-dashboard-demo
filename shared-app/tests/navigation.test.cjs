/* eslint-disable @typescript-eslint/no-require-imports -- Exercise the real app's navigation guards without network access. */
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const dashboard = path.join(__dirname, '..', 'public/dashboard');

async function fixture({staff = false} = {}) {
  const node = () => ({
    innerHTML: '', firstChild: null, style: {}, dataset: {},
    classList: {add() {}, remove() {}, contains() { return false; }},
    addEventListener() {}, querySelector() { return null; }, querySelectorAll() { return []; },
  });
  const nodes = {app: node(), 'overlay-root': node(), toast: node(), 'login-form': node()};
  const state = {
    users: [{id: 'test-user', name: 'Тестовый пользователь', role: staff ? 'staff' : 'director', dept: staff ? 'production' : null, status: 'active'}],
    reports: [], events: [], invoices: [], revision: 1,
    settings: {dailyPlan: null, defectLimit: null, stockMin: null},
  };
  const document = {
    getElementById: id => nodes[id] || null,
    querySelector() { return null; }, querySelectorAll() { return []; },
    addEventListener() {}, body: {style: {}}, activeElement: null,
  };
  const controllers = [], events = {};
  const window = {
    ARZURemote: {ready: Promise.resolve(), today: '2026-10-27', pending: 0, status: 'online'},
    ARZUStore: {load: () => state, get: () => state},
    ARZUAuth: {getSession: () => 'test-user', getLogin: () => 'test'},
    ARZUTheme: {get: () => 'light', toggle() {}},
    ARZUViewMotion: {create() {
      const controller = {
        active: false, pending: null, starts: 0,
        change(commit) { this.active = true; this.pending = commit; this.starts++; },
        cancel() { this.active = false; this.pending = null; },
        finish() { const commit = this.pending; this.cancel(); commit?.(); },
      };
      controllers.push(controller); return controller;
    }},
    addEventListener: (name, listener) => { events[name] = listener; },
    scrollTo() {}, matchMedia: () => ({matches: false}),
  };
  const context = vm.createContext({window, document, Intl, Date, FormData, innerWidth: 1280, location: {}, setTimeout: () => 0, clearTimeout() {}});
  for (const file of ['data.js', 'scope.js', 'help.js', 'charts.js']) vm.runInContext(fs.readFileSync(path.join(dashboard, file), 'utf8'), context);
  let source = fs.readFileSync(path.join(dashboard, 'app.js'), 'utf8');
  const ending = '  render();\n})();', index = source.lastIndexOf(ending);
  assert.ok(index >= 0);
  source = source.slice(0, index) + `  window.__navigationTest = {
    action, render,
    snapshot: () => ({view, dept}),
    flags(options) {
      if ('dirty' in options) formDirty = options.dirty;
      if ('uploading' in options) uploadBusy = options.uploading;
    },
    replaceSaver(save) { saveDraft = save; }
  };\n` + source.slice(index);
  await vm.runInContext(source, context);
  const api = window.__navigationTest;
  return {
    api, state, nodes, events, motion: controllers[1],
    navigate: view => api.action({dataset: {action: 'nav', view}}),
  };
}

test('sidebar leaves the existing page in place until the exit animation commits navigation', async () => {
  const f = await fixture();
  const original = f.nodes.app.innerHTML;
  await f.navigate('finance');
  assert.equal(f.api.snapshot().view, 'overview');
  assert.equal(f.nodes.app.innerHTML, original);
  assert.equal(f.motion.active, true);
  f.motion.finish();
  assert.equal(f.api.snapshot().view, 'finance');
  assert.match(f.nodes.app.innerHTML, /<h1>Финансы<\/h1>/);
  assert.match(f.nodes.app.innerHTML, /data-section-stage/);
  assert.doesNotMatch(f.nodes.app.innerHTML, /class="page section-enter"/);
});

test('rapid sidebar choices finish on the latest requested section', async () => {
  const f = await fixture();
  await f.navigate('finance'); await f.navigate('production'); await f.navigate('reports');
  assert.equal(f.api.snapshot().view, 'overview');
  f.motion.finish();
  assert.equal(f.api.snapshot().view, 'reports');
  assert.match(f.nodes.app.innerHTML, /Реестр отчётов/);
});

test('a normal render invalidates an old navigation callback instead of restoring its page', async () => {
  const f = await fixture(); await f.navigate('finance');
  const oldCommit = f.motion.pending;
  f.api.render();
  assert.equal(f.motion.active, false);
  assert.equal(oldCommit(), false);
  assert.equal(f.api.snapshot().view, 'overview');
});

test('expired sessions clear pending navigation and cannot be resurrected by its completion', async () => {
  const f = await fixture(); await f.navigate('production');
  const oldCommit = f.motion.pending;
  f.events['arzu:remote']({detail: {type: 'session-expired'}});
  assert.equal(f.motion.active, false);
  assert.equal(oldCommit(), false);
  assert.match(f.nodes.app.innerHTML, /id="login-form"/);
});

test('upload or failed draft save prevents leaving the employee form', async () => {
  const f = await fixture({staff: true});
  f.api.flags({uploading: true}); await f.navigate('reports');
  assert.equal(f.motion.starts, 0); assert.equal(f.api.snapshot().view, 'daily');
  f.api.flags({uploading: false, dirty: true});
  f.api.replaceSaver(async () => false); await f.navigate('reports');
  assert.equal(f.motion.starts, 0); assert.equal(f.api.snapshot().view, 'daily');
});

test('a superseded async save cannot start navigation after the latest request', async () => {
  const f = await fixture({staff: true}), saves = [];
  f.api.flags({dirty: true});
  f.api.replaceSaver(() => new Promise(resolve => saves.push(resolve)));
  const first = f.navigate('reports'), second = f.navigate('daily');
  f.api.flags({dirty: false}); saves[1](true); await second;
  saves[0](true); await first;
  assert.equal(f.motion.starts, 0, 'last choice was the already open daily form');
  assert.equal(f.api.snapshot().view, 'daily');
});

test('opening another interface action settles pending navigation before it can steal focus', async () => {
  const f = await fixture(); await f.navigate('finance');
  await f.api.action({dataset: {action: 'toggle-theme'}});
  assert.equal(f.api.snapshot().view, 'finance');
  assert.equal(f.motion.active, false);
});
