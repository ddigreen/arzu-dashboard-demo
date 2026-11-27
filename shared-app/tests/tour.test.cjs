/* eslint-disable @typescript-eslint/no-require-imports -- Node executes this isolated CommonJS test directly. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const dashboard = path.join(__dirname, '..', 'public', 'dashboard');
const account = (role, dept = null, id = 'tour-test-user') => ({ id, role, dept, status: 'active', name: 'Тестовый пользователь' });
function catalog() {
  const context = vm.createContext({ window: {} });
  vm.runInContext(fs.readFileSync(path.join(dashboard, 'tour-steps.js'), 'utf8'), context, { filename: 'tour-steps.js' });
  return context.window.ARZUTourSteps;
}

test('role tour catalogs have unique, meaningful steps targeting explicit tour anchors', () => {
  const steps = catalog();
  for (const user of [account('director'), account('admin'), account('staff', 'production'), account('staff', 'warehouse'), account('staff', 'sales'), account('staff', 'finance')]) {
    const entries = steps.forUser(user);
    assert.ok(Array.isArray(entries)); assert.ok(entries.length > 0, `${user.role}/${user.dept} needs useful onboarding`);
    const ids = new Set();
    for (const entry of entries) {
      for (const field of ['id', 'view', 'selector', 'title', 'body']) assert.equal(typeof entry[field], 'string', `${user.role}: ${field} is text`);
      assert.ok(entry.title.trim() && entry.body.trim(), `${entry.id} explains a real action`);
      assert.equal(ids.has(entry.id), false, `${user.role}: duplicate step ${entry.id}`); ids.add(entry.id);
      assert.match(entry.selector, /\[data-tour(?:[\s=\]])/, `${entry.id} uses a stable explicit UI anchor`);
      assert.equal(Object.hasOwn(entry, 'password'), false);
      assert.doesNotMatch(entry.title + ' ' + entry.body, /\b(?:password|пароль)\s*[:=]\s*[A-Za-z\d!@#$%^&*._-]{6,}/i, `${entry.id} must not embed a login secret`);
    }
  }
});

test('director and employee tour catalogs never send users into administrator pages', () => {
  const steps = catalog();
  for (const user of [account('director'), ...['production', 'warehouse', 'sales', 'finance'].map(dept => account('staff', dept))]) {
    const entries = steps.forUser(user);
    for (const entry of entries) {
      const forbidden = ['team', 'users', 'roles', 'access'];
      if (user.role === 'staff') forbidden.push('settings', 'journal', 'audit');
      assert.equal(forbidden.includes(entry.view), false, `${user.role} cannot tour ${entry.view}`);
    }
  }
});

test('empty and unsupported accounts have no role tour and returned catalog arrays are independent', () => {
  const steps = catalog();
  for (const user of [null, undefined, {}, account('unknown'), account('__proto__')]) assert.equal(steps.forUser(user).length, 0);
  const first = steps.forUser(account('director')); const count = first.length; first.length = 0;
  assert.equal(steps.forUser(account('director')).length, count);
});

// Minimal DOM contract for tour behavior; no app, business data, layout engine or network is booted.
class FakeElement {
  constructor(tag, ownerDocument) {
    this.tagName = tag.toUpperCase(); this.ownerDocument = ownerDocument;
    this.children = []; this.parentNode = null; this.attributes = new Map();
    this.dataset = new Proxy({}, { set: (target, key, value) => { target[key] = String(value); this.attributes.set('data-' + key.replace(/[A-Z]/g, char => '-' + char.toLowerCase()), String(value)); return true; } });
    this.style = { setProperty(name, value) { this[name] = String(value); }, removeProperty(name) { delete this[name]; } }; this.listeners = new Map(); this.hidden = false; this.disabled = false;
    this.value = ''; this._text = ''; this.scrollTop = 0;
  }
  get className() { return this.getAttribute('class') || ''; }
  set className(value) { this.setAttribute('class', value); }
  get id() { return this.getAttribute('id') || ''; }
  set id(value) { this.setAttribute('id', value); }
  get textContent() { return this._text + this.children.map(child => child.textContent).join(''); }
  set textContent(value) { this._text = String(value); this.replaceChildren(); }
  get classList() {
    return {
      add: (...names) => { this.className = [...new Set([...this.className.split(/\s+/).filter(Boolean), ...names])].join(' '); },
      remove: (...names) => { this.className = this.className.split(/\s+/).filter(name => !names.includes(name)).join(' '); },
      contains: name => this.className.split(/\s+/).includes(name),
      toggle: (name, force) => { const add = force ?? !this.classList.contains(name); this.classList[add ? 'add' : 'remove'](name); return add; },
    };
  }
  setAttribute(name, value) {
    const string = String(value); this.attributes.set(name, string);
    if (name.startsWith('data-')) this.dataset[name.slice(5).replace(/-([a-z])/g, (_, char) => char.toUpperCase())] = string;
  }
  getAttribute(name) { return this.attributes.has(name) ? this.attributes.get(name) : null; }
  removeAttribute(name) { this.attributes.delete(name); }
  hasAttribute(name) { return this.attributes.has(name); }
  appendChild(child) { child.remove?.(); this.children.push(child); child.parentNode = this; return child; }
  append(...children) { children.forEach(child => this.appendChild(typeof child === 'string' ? this.ownerDocument.text(child) : child)); }
  replaceChildren(...children) { this.children.forEach(child => { child.parentNode = null; }); this.children = []; this.append(...children); }
  remove() { if (this.parentNode) { this.parentNode.children = this.parentNode.children.filter(child => child !== this); this.parentNode = null; } }
  contains(node) { return node === this || this.children.some(child => child.contains?.(node)); }
  get isConnected() { return this === this.ownerDocument.body || this.ownerDocument.body.contains(this); }
  getClientRects() { return this.isConnected && !this.hidden ? [this.getBoundingClientRect()] : []; }
  getBoundingClientRect() { return { x: 40, y: 60, left: 40, top: 60, right: 340, bottom: 160, width: 300, height: 100 }; }
  get offsetWidth() { return this.hidden ? 0 : 300; }
  get offsetHeight() { return this.hidden ? 0 : 100; }
  scrollIntoView() {}
  focus() { this.ownerDocument.activeElement = this; }
  matches(selector) {
    return selector.split(',').some(part => {
      let candidate = part.trim(); if (!candidate) return false;
      const negative = [...candidate.matchAll(/:not\(([^)]+)\)/g)];
      if (negative.some(match => this.matches(match[1]))) return false;
      candidate = candidate.replace(/:not\([^)]+\)/g, '');
      const tag = candidate.match(/^[a-z][\w-]*/i)?.[0]; if (tag && tag.toUpperCase() !== this.tagName) return false;
      for (const match of candidate.matchAll(/\.([\w-]+)/g)) if (!this.classList.contains(match[1])) return false;
      const id = candidate.match(/#([\w-]+)/)?.[1]; if (id && this.id !== id) return false;
      for (const match of candidate.matchAll(/\[([^\]\s=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\]\s]+)))?\]/g)) {
        if (!this.hasAttribute(match[1])) return false;
        const expected = match[2] ?? match[3] ?? match[4]; if (expected !== undefined && this.getAttribute(match[1]) !== expected) return false;
      }
      if (candidate.includes(':disabled') && !this.disabled) return false;
      return true;
    });
  }
  querySelectorAll(selector) {
    const found = [];
    for (const child of this.children) { if (child.matches?.(selector)) found.push(child); found.push(...(child.querySelectorAll?.(selector) || [])); }
    return found;
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
  closest(selector) { return this.matches(selector) ? this : this.parentNode?.closest(selector) || null; }
  addEventListener(type, listener) { if (!this.listeners.has(type)) this.listeners.set(type, new Set()); this.listeners.get(type).add(listener); }
  removeEventListener(type, listener) { this.listeners.get(type)?.delete(listener); }
  dispatchEvent(event) {
    event.target ||= this; event.currentTarget = this;
    event.preventDefault ||= () => { event.defaultPrevented = true; };
    event.stopPropagation ||= () => { event.cancelBubble = true; };
    event.stopImmediatePropagation ||= () => { event.cancelBubble = true; event.immediatePropagationStopped = true; };
    for (const listener of this.listeners.get(event.type) || []) { listener(event); if (event.immediatePropagationStopped) break; }
    if (!event.cancelBubble && event.bubbles !== false) this.parentNode?.dispatchEvent(event);
    return !event.defaultPrevented;
  }
  click() { this.dispatchEvent({ type: 'click', target: this }); }

}

function browserFixture({ blockedStorage = false, savedValues = [] } = {}) {
  const document = {
    listeners: new Map(),
    createElement(tag) { return new FakeElement(tag, this); },
    text(value) { const node = new FakeElement('text', this); node.textContent = value; return node; },
    querySelector(selector) { return this.body.matches(selector) ? this.body : this.body.querySelector(selector); },
    querySelectorAll(selector) { return this.body.querySelectorAll(selector); },
    getElementById(id) { return this.querySelector('#' + id); },
    addEventListener: FakeElement.prototype.addEventListener,
    removeEventListener: FakeElement.prototype.removeEventListener,
    dispatchEvent: FakeElement.prototype.dispatchEvent,
  };
  document.body = document.createElement('body'); document.documentElement = document.createElement('html');
  document.documentElement.clientWidth = 1280; document.documentElement.clientHeight = 800;
  document.activeElement = document.body;
  const app = document.createElement('main'); app.id = 'app'; document.body.appendChild(app);
  const overlay = document.createElement('div'); overlay.id = 'overlay-root'; document.body.appendChild(overlay);
  const values = new Map(savedValues);
  const storage = {
    getItem(key) { if (blockedStorage) throw new Error('Storage blocked'); return values.get(key) ?? null; },
    setItem(key, value) { if (blockedStorage) throw new Error('Storage blocked'); values.set(key, String(value)); },
    removeItem(key) { if (blockedStorage) throw new Error('Storage blocked'); values.delete(key); },
  };
  const window = {
    localStorage: storage, innerWidth: 1280, innerHeight: 800, scrollX: 0, scrollY: 0,
    addEventListener() {}, removeEventListener() {},
    getComputedStyle: element => ({ display: element.hidden ? 'none' : 'block', visibility: 'visible', position: 'static' }),
    matchMedia: () => ({ matches: true }), scrollTo() {},
  };
  window.requestAnimationFrame = callback => setTimeout(callback, 0); window.cancelAnimationFrame = clearTimeout;
  const context = vm.createContext({ window, document, Intl, Date, console, setTimeout, clearTimeout,
    requestAnimationFrame: callback => setTimeout(callback, 0), cancelAnimationFrame: clearTimeout,
    getComputedStyle: window.getComputedStyle, localStorage: storage, Element: FakeElement, HTMLElement: FakeElement,
  });
  vm.runInContext(fs.readFileSync(path.join(dashboard, 'tour.js'), 'utf8'), context, { filename: 'tour.js' });
  function target(name) { const element = document.createElement('section'); element.setAttribute('data-tour', name); app.appendChild(element); return element; }
  return { document, window, storage, values, context, api: context.window.ARZUTour, target };
}

const settle = async () => { await new Promise(resolve => setTimeout(resolve, 25)); };
const simpleSteps = [
  { id: 'first', view: 'overview', selector: '[data-tour="first"]', title: 'Первый раздел', body: 'Здесь начинается работа.' },
  { id: 'second', view: 'reports', selector: '[data-tour="second"]', title: 'Ваши отчёты', body: 'Откройте отчёт для проверки.' },
];
function controller(fixture, hooks = {}) {
  const restored = [], prepared = [];
  const snapshot = { view: 'daily', from: '2026-10-01', to: '2026-10-27', dept: 'production' };
  const tour = fixture.api.create({
    stepsFor: () => simpleSteps,
    beforeStart: () => true,
    capture: () => snapshot,
    prepare: async step => { prepared.push(step.id); },
    restore: state => { restored.push(state); },
    fallbackFocus: () => fixture.document.getElementById('app'),
    ...hooks,
  });
  return { tour, restored, prepared, snapshot };
}
function buttons(fixture) { return fixture.document.querySelectorAll('button'); }
function buttonFor(fixture, text) { return buttons(fixture).find(button => text.test(button.textContent + ' ' + (button.getAttribute('aria-label') || ''))); }

test('first automatic tour is remembered locally, later visits skip it and manual replay always works', async () => {
  const fixture = browserFixture(); fixture.target('first'); fixture.target('second');
  const { tour } = controller(fixture); const user = account('director');
  tour.maybeStart(user); await settle(); assert.equal(tour.active, true); assert.equal(fixture.values.size, 1);
  assert.equal(JSON.parse([...fixture.values.values()][0]).status, 'seen', 'The first displayed step marks the introduction seen before finishing');
  tour.stop({ restore: true, remember: true }); await settle(); assert.equal(tour.active, false);
  tour.maybeStart(user); await settle(); assert.equal(tour.active, false);
  const reopened = browserFixture({ savedValues: fixture.values }); reopened.target('first'); reopened.target('second');
  const restarted = controller(reopened).tour;
  restarted.maybeStart(user); await settle(); assert.equal(restarted.active, false, 'A fresh page must respect the persisted preference, independently of in-memory attempts');
  assert.equal(await restarted.start(user, { manual: true }), true); assert.equal(restarted.active, true);
  restarted.stop({ restore: true, remember: true });
});

test('automatic tour preferences are isolated between accounts, roles and assigned departments', async () => {
  const fixture = browserFixture(); fixture.target('first'); fixture.target('second'); const { tour } = controller(fixture);
  const users = [account('staff', 'production', 'one'), account('staff', 'production', 'two'), account('director', null, 'one'), account('staff', 'sales', 'one')];
  for (const user of users) {
    tour.maybeStart(user); await settle(); assert.equal(tour.active, true, `${user.id}/${user.role}/${user.dept} must get its own first tour`);
    tour.stop({ restore: false, remember: true });
  }
  assert.equal(fixture.values.size, users.length);
  tour.maybeStart(users[0]); await settle(); assert.equal(tour.active, false);
});

test('blocked local storage cannot break a manual tour or stopping it', async () => {
  const fixture = browserFixture({ blockedStorage: true }); fixture.target('first'); fixture.target('second');
  const { tour, restored } = controller(fixture);
  assert.equal(await tour.start(account('director'), { manual: true }), true);
  assert.equal(tour.active, true);
  assert.doesNotThrow(() => tour.stop({ restore: true, remember: true }));
  await settle(); assert.equal(tour.active, false); assert.equal(restored.length, 1);
  tour.maybeStart(account('director')); await settle(); assert.equal(tour.active, false, 'The in-memory fallback prevents repeated automatic tours');
});

test('a cancelled preparation cannot present a late tour or mark an unseen tour as completed', async () => {
  const fixture = browserFixture(); fixture.target('first');
  let release;
  const pending = new Promise(resolve => { release = resolve; });
  const { tour } = controller(fixture, { prepare: () => pending });
  const started = tour.start(account('director'), { manual: true });
  await Promise.resolve(); await Promise.resolve();
  tour.stop({ restore: true, remember: false }); release();
  assert.equal(await started, false); await settle();
  assert.equal(tour.active, false); assert.equal(fixture.values.size, 0);
  assert.equal(fixture.document.querySelector('[role="dialog"]'), null);
});

test('missing targets are skipped without breaking the remaining tour', async () => {
  const fixture = browserFixture(); fixture.target('second');
  const { tour, prepared } = controller(fixture);
  assert.equal(await tour.start(account('director'), { manual: true }), true);
  assert.deepEqual(prepared, ['first', 'second']);
  assert.match(fixture.document.querySelector('[role="dialog"]').textContent, /Ваши отчёты/);
  tour.stop({ restore: true, remember: true });
});

test('empty tours and missing targets do not create a false completion preference', async () => {
  const fixture = browserFixture();
  const { tour } = controller(fixture, { stepsFor: () => [] });
  assert.equal(await tour.start(account('director'), { manual: true }), false); assert.equal(tour.active, false);
  assert.equal(fixture.values.size, 0);
  const missing = controller(fixture).tour;
  assert.equal(await missing.start(account('director'), { manual: true }), false); assert.equal(missing.active, false);
  assert.equal(fixture.values.size, 0);
});

test('unsaved-work refusal prevents navigation, rendering and completion preferences', async () => {
  const fixture = browserFixture(); fixture.target('first');
  const { tour, prepared, restored } = controller(fixture, { beforeStart: () => false });
  assert.equal(await tour.start(account('director'), { manual: true }), false);
  assert.equal(tour.active, false); assert.deepEqual(prepared, []); assert.deepEqual(restored, []); assert.equal(fixture.values.size, 0);
});

test('tour controls are non-submitting buttons and keyboard focus stays in the dialog', async () => {
  const fixture = browserFixture(); fixture.target('first'); fixture.target('second');
  const { tour } = controller(fixture); await tour.start(account('director'), { manual: true });
  const dialog = fixture.document.querySelector('[role="dialog"]'); assert.ok(dialog);
  assert.equal(dialog.getAttribute('aria-modal'), 'true');
  const allControls = dialog.querySelectorAll('button');
  const controls = allControls.filter(button => !button.disabled && !button.hidden); assert.ok(controls.length >= 2);
  for (const button of allControls) assert.equal(button.type || button.getAttribute('type'), 'button');
  controls.at(-1).focus();
  fixture.document.dispatchEvent({ type: 'keydown', key: 'Tab', shiftKey: false, target: controls.at(-1) });
  assert.ok(dialog.contains(fixture.document.activeElement)); assert.notEqual(fixture.document.activeElement, controls.at(-1));
  controls[0].focus();
  fixture.document.dispatchEvent({ type: 'keydown', key: 'Tab', shiftKey: true, target: controls[0] });
  assert.ok(dialog.contains(fixture.document.activeElement)); assert.notEqual(fixture.document.activeElement, controls[0]);
  const background = fixture.document.getElementById('app'); background.focus();
  fixture.document.dispatchEvent({ type: 'focusin', target: background });
  assert.ok(dialog.contains(fixture.document.activeElement), 'Programmatic focus cannot escape the modal');
  fixture.document.dispatchEvent({ type: 'keydown', key: 'Escape', target: fixture.document.activeElement });
  assert.equal(tour.active, false); assert.equal(fixture.document.querySelector('[role="dialog"]'), null);
  assert.equal(background.inert, false, 'Closing the tour releases the application');
});

test('finishing or skipping restores only the captured navigation and preserves an unfinished form', async () => {
  for (const finish of [false, true]) {
    const fixture = browserFixture(); fixture.target('first'); fixture.target('second');
    const input = fixture.document.createElement('input'); input.value = 'Несохранённое измерение 123'; fixture.document.getElementById('app').appendChild(input);
    const { tour, restored, snapshot } = controller(fixture);
    await tour.start(account('director'), { manual: true });
    if (finish) {
      const next = buttonFor(fixture, /Далее|Следующ/); assert.ok(next); next.click(); await settle();
      const done = buttonFor(fixture, /Завершить|Готово/); assert.ok(done); done.click();
    } else {
      const skip = buttonFor(fixture, /Пропустить/); assert.ok(skip); skip.click();
    }
    await settle(); assert.equal(tour.active, false); assert.equal(restored.length, 1); assert.deepEqual(restored[0], snapshot);
    assert.equal(input.value, 'Несохранённое измерение 123'); assert.ok(input.isConnected);
    assert.equal(fixture.document.querySelector('[role="dialog"]'), null);
  }
});


test('stopping during the initial navigation guard prevents a stale account tour from starting later', async () => {
  const fixture = browserFixture(); fixture.target('first');
  let release;
  const pending = new Promise(resolve => { release = resolve; });
  const { tour, prepared, restored } = controller(fixture, { beforeStart: () => pending });
  const started = tour.start(account('director'), { manual: true }); assert.equal(tour.active, true);
  tour.stop({ restore: false, remember: false }); release(true);
  assert.equal(await started, false); await settle();
  assert.equal(tour.active, false); assert.deepEqual(prepared, []); assert.deepEqual(restored, []);
  assert.equal(fixture.values.size, 0); assert.equal(fixture.document.querySelector('[role="dialog"]'), null);
});

async function appIntegration(user) {
  const fixture = browserFixture(); const { context, window } = fixture;
  const state = { schemaVersion: 1, revision: 1, today: '2026-10-27', users: [user], reports: [], events: [], invoices: [], settings: { dailyPlan: null, defectLimit: null, stockMin: null, openingBalance: null } };
  let hooks;
  Object.assign(window, {
    ARZURemote: { ready: Promise.resolve(), today: state.today, status: 'online', pending: 0 },
    ARZUStore: { load: () => state, get: () => state },
    ARZUAuth: { getSession: () => user.id, getLogin: () => 'test-login' },
    ARZUTheme: { get: () => 'light' },
    ARZUTour: { create: host => { hooks = host; return { active: false, maybeStart() {}, stop() {} }; } },
  });
  context.FormData = class {
    constructor(form) { this.entries = form?.formEntries || []; }
    [Symbol.iterator]() { return this.entries[Symbol.iterator](); }
  };
  for (const filename of ['data.js', 'help.js', 'scope.js', 'charts.js', 'tour-steps.js']) vm.runInContext(fs.readFileSync(path.join(dashboard, filename), 'utf8'), context, { filename });
  let source = fs.readFileSync(path.join(dashboard, 'app.js'), 'utf8');
  // Expose only a test entry at the final boot call. Renderers and onboarding hooks remain
  // the production functions; browser layout, listeners and network are outside this test.
  const finalBoot = /  render\(\);\s*\}\)\(\);\s*$/;
  assert.match(source, finalBoot, 'The test entry attaches to the app boot, not a copied renderer');
  source = source.replace(finalBoot, `
    bindPage = () => {}; syncSidebar = () => {}; syncPendingIndicators = () => {};
    window.__tourIntegration = {
      renderView(nextView) { view = nextView; dept = "all"; render(); return app.innerHTML; },
      configure(next) { if (next.view !== undefined) view = next.view; if (next.dept !== undefined) dept = next.dept; if (next.seriesOn) seriesOn = {...next.seriesOn}; },
      state() { return {view, dept, seriesOn: {...seriesOn}}; },
      busy(next) { formDirty = !!next.formDirty; draftTimer = next.draftTimer || null; uploadBusy = !!next.uploadBusy; submitBusy = !!next.submitBusy; }
    };
  })();`);
  await vm.runInContext(source, context, { filename: 'app.js' });
  return { ...fixture, app: window.__tourIntegration, hooks };
}

test('every catalog selector exists in the actual renderer for its role and target view', async () => {
  for (const user of [account('director'), account('admin'), ...['production', 'warehouse', 'sales', 'finance'].map(dept => account('staff', dept))]) {
    const { app, window } = await appIntegration(user);
    for (const step of window.ARZUTourSteps.forUser(user)) {
      const html = app.renderView(step.view);
      assert.equal(app.state().view, step.view, `${user.role}/${step.id} may not fall back from an unauthorized view`);
      const anchor = step.selector.match(/^\[data-tour=["']([^"']+)["']\]$/)?.[1];
      assert.ok(anchor, `${user.role}/${step.id} uses the documented stable selector`);
      assert.ok(html.includes(`data-tour="${anchor}"`) || html.includes(`data-tour='${anchor}'`), `${user.role}/${user.dept}: ${step.id} has no rendered target in ${step.view}`);
    }
  }
});

test('actual onboarding integration restores selected chart series after visiting scoped production pages', async () => {
  const { app, hooks } = await appIntegration(account('director'));
  app.configure({ view: 'finance', dept: 'finance', seriesOn: { revenue: false, receipts: true, payments: true } });
  const snapshot = hooks.capture();
  hooks.prepare({ view: 'production' }); hooks.prepare({ view: 'warehouse' }); hooks.prepare({ view: 'overview' });
  hooks.restore(snapshot);
  const restored = JSON.parse(JSON.stringify(app.state()));
  assert.deepEqual(restored, { view: 'finance', dept: 'finance', seriesOn: { revenue: false, receipts: true, payments: true } });
});

test('actual start guard refuses pending drafts and unsaved settings while accepting unchanged settings', async () => {
  const user = account('director'), fixture = await appIntegration(user), { app, hooks, document } = fixture;
  for (const busy of [{ formDirty: true }, { draftTimer: 1 }, { uploadBusy: true }, { submitBusy: true }]) {
    app.busy(busy); assert.equal(hooks.beforeStart({ manual: false, user }), false);
  }
  app.busy({}); assert.equal(hooks.beforeStart({ manual: false, user }), true);
  const settings = document.createElement('form'); settings.id = 'settings-form'; settings.formEntries = [['dailyPlan', '500']];
  settings.dataset.initialValues = JSON.stringify(settings.formEntries); document.getElementById('app').appendChild(settings);
  assert.equal(hooks.beforeStart({ manual: false, user }), true);
  settings.formEntries = [['dailyPlan', '600']];
  assert.equal(hooks.beforeStart({ manual: false, user }), false);
  assert.deepEqual(settings.formEntries, [['dailyPlan', '600']], 'Refusing the tour must preserve the entered value');
});

test('app fallback focus chooses the visible training control instead of a closed mobile sidebar', async () => {
  const { document, hooks } = await appIntegration(account('director'));
  const sidebar = document.createElement('aside'); sidebar.className = 'sidebar'; sidebar.inert = true; sidebar.hidden = true;
  const hidden = document.createElement('button'); hidden.setAttribute('data-action', 'start-tour'); sidebar.appendChild(hidden);
  const visible = document.createElement('button'); visible.className = 'tour-launch'; visible.setAttribute('data-action', 'start-tour'); visible.setAttribute('data-tour', 'training');
  const app = document.getElementById('app'); app.append(sidebar, visible);
  assert.equal(hooks.fallbackFocus(), visible);
});
