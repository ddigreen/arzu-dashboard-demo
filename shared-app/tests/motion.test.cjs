/* eslint-disable @typescript-eslint/no-require-imports -- Node runs this isolated CommonJS regression test directly. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const dashboard = path.join(__dirname, '..', 'public', 'dashboard');

// Only the DOM operations used by dialogs are modeled. Business data, timers and
// focus are observable; no browser, network, CSS implementation or live API runs.
async function fixture({ reduced = false } = {}) {
  let document;
  class Node {
    constructor(tag = 'div', classes = []) {
      this.tagName = tag; this.classes = new Set(classes); this.children = [];
      this.parentNode = null; this.dataset = {}; this.style = {}; this.listeners = new Map();
      this.disabled = false; this.focusCount = 0; this.clearCount = 0; this.html = '';
      this.classList = {
        contains: name => this.classes.has(name),
        add: name => this.classes.add(name), remove: name => this.classes.delete(name),
      };
    }
    get className() { return [...this.classes].join(' '); }
    set className(value) { this.classes = new Set(value.split(/\s+/).filter(Boolean)); }
    get firstChild() { return this.children[0] || null; }
    get isConnected() { return this === document.body || !!this.parentNode?.isConnected; }
    get innerHTML() { return this.html; }
    set innerHTML(value) {
      this.html = value; this.clearCount += value === '' ? 1 : 0; this.replaceChildren();
      if (this.id !== 'overlay-root' || !value) return;
      const frame = new Node('div', ['overlay']);
      const panel = new Node('section', [value.includes('class="drawer"') ? 'drawer' : 'modal']);
      frame.appendChild(panel); this.appendChild(frame);
      const close = new Node('button'); panel.appendChild(close);
      if (value.includes('id="credential-form"')) {
        const form = new Node('form'); form.id = 'credential-form';
        form.dataset = { id: 'u-staff', baseRevision: '1' };
        const submit = new Node('button'); submit.type = 'submit'; form.appendChild(submit);
        const error = new Node('div'); error.id = 'credential-error'; form.appendChild(error);
        panel.appendChild(form);
      }
    }
    appendChild(child) {
      if (child.fragment) { [...child.children].forEach(entry => this.appendChild(entry)); return child; }
      child.remove(); child.parentNode = this; this.children.push(child); return child;
    }
    replaceChildren(...children) {
      this.children.forEach(child => { child.parentNode = null; }); this.children = [];
      children.forEach(child => this.appendChild(child));
    }
    remove() {
      if (this.parentNode) this.parentNode.children = this.parentNode.children.filter(child => child !== this);
      this.parentNode = null;
    }
    matches(selector) {
      return selector.split(',').some(part => {
        const candidate = part.trim();
        if (candidate.startsWith('.')) return this.classes.has(candidate.slice(1));
        if (candidate.startsWith('#')) return this.id === candidate.slice(1);
        if (candidate === '[type="submit"]') return this.type === 'submit';
        return this.tagName === candidate;
      });
    }
    querySelectorAll(selector) {
      return this.children.flatMap(child => [
        ...(child.matches(selector) ? [child] : []), ...child.querySelectorAll(selector),
      ]);
    }
    querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
    addEventListener(type, listener) { this.listeners.set(type, listener); }
    setAttribute() {}
    focus() { if (this.isConnected) { this.focusCount++; document.activeElement = this; } }
  }
  document = {
    body: new Node('body'), activeElement: null,
    createElement: tag => new Node(tag),
    createDocumentFragment() { const node = new Node(); node.fragment = true; return node; },
    querySelector(selector) { return this.body.querySelector(selector); },
    querySelectorAll(selector) { return this.body.querySelectorAll(selector); },
    getElementById(id) { return this.body.querySelector('#' + id); },
    addEventListener() {},
  };
  const app = new Node(); app.id = 'app'; document.body.appendChild(app);
  const overlay = new Node(); overlay.id = 'overlay-root'; document.body.appendChild(overlay);
  const toast = new Node(); toast.id = 'toast'; document.body.appendChild(toast);
  const origin = new Node('button'); document.body.appendChild(origin); origin.focus(); origin.focusCount = 0;
  const state = {
    users: [
      { id: 'u-admin', role: 'admin', status: 'active', name: 'Тестовый администратор' },
      { id: 'u-staff', role: 'staff', status: 'active', dept: 'production', name: 'Тестовый сотрудник' },
    ],
    reports: [], events: [], invoices: [], revision: 1, settings: {},
  };
  const timers = new Map(); let nextTimer = 0; let credentialCalls = 0; let formDataCalls = 0;
  const window = {
    ARZURemote: { ready: Promise.resolve(), today: '2026-10-27', status: 'online', pending: 0, clearConflict() {} },
    ARZUStore: { load: () => state, get: () => state },
    ARZUAuth: {
      getSession: () => 'u-admin', getLogin: () => 'test-worker',
      async upsertCredential() { credentialCalls++; throw new Error('Unexpected test mutation'); },
    },
    ARZUTheme: { get: () => 'light' },
    addEventListener() {}, scrollTo() {},
    matchMedia: () => ({ matches: reduced }),
    getComputedStyle: node => node.painted || { opacity: '1', transform: 'none' },
  };
  const context = vm.createContext({
    window, document, Intl, Date, innerWidth: 1280, location: {},
    FormData: class { constructor() { formDataCalls++; } get(name) { return name === 'login' ? 'test-worker' : 'TestOnly123'; } },
    setTimeout(fn, delay) { const id = ++nextTimer; timers.set(id, { fn, delay }); return id; },
    clearTimeout(id) { timers.delete(id); },
  });
  for (const file of ['data.js', 'scope.js', 'help.js', 'charts.js']) {
    vm.runInContext(fs.readFileSync(path.join(dashboard, file), 'utf8'), context, { filename: file });
  }
  let source = fs.readFileSync(path.join(dashboard, 'app.js'), 'utf8');
  const ending = '  render();\n})();'; const index = source.lastIndexOf(ending);
  assert.ok(index >= 0, 'app retains its final render/IIFE boundary');
  // Expose real closure functions and omit only the initial unrelated page render.
  source = source.slice(0, index) + `  window.__motionTest = {
    modal, showBlockHelp, closeModal, dismissModal, dialogIsClosing, credentialModal, bindPage, filesHTML,
    setSession(value) { userId = value; },
    setScope(nextDept) { view = 'overview'; dept = nextDept; from = to = '2026-10-27'; },
    hasHelpLayer() { return Boolean(helpLayer); }
  };\n})();` + source.slice(index + ending.length);
  await vm.runInContext(source, context, { filename: 'app.js' });
  return {
    api: window.__motionTest, document, overlay, origin, state,
    timerCount: delay => [...timers.values()].filter(timer => timer.delay === delay).length,
    flush(delay) {
      const ready = [...timers].filter(([, timer]) => timer.delay === delay);
      ready.forEach(([id, timer]) => { timers.delete(id); timer.fn(); });
    },
    button() { return new Node('button'); },
    chartDay() {
      const chart = new Node('g', ['chart-day']); chart.dataset.date = '2026-10-27';
      document.body.appendChild(chart); return chart;
    },
    credentialCalls: () => credentialCalls, formDataCalls: () => formDataCalls,
  };
}

test('rapid repeated dismissal closes once and reverses from the currently painted frame', async () => {
  const f = await fixture(); f.api.modal('Тест', '<p>Содержимое</p>');
  const original = f.overlay.firstChild, panel = original.querySelector('.modal');
  original.painted = { opacity: '.42', transform: 'none' };
  panel.painted = { opacity: '.63', transform: 'matrix(.99, 0, 0, .99, 0, 5)' };
  f.api.dismissModal(); f.api.dismissModal();
  assert.equal(f.overlay.firstChild, original, 'keep the current dialog until its user-dismissal exit finishes');
  assert.equal(f.api.dialogIsClosing(), true);
  assert.equal(original.style.opacity, '.42'); assert.equal(panel.style.transform, panel.painted.transform);
  assert.equal(f.timerCount(220), 1, 'a repeated close does not enqueue a second completion');
  f.flush(220);
  assert.equal(f.overlay.firstChild, null); assert.equal(f.origin.focusCount, 1);
  assert.equal(f.document.body.style.overflow, '');
});

test('a stale exit timer cannot clear a newly opened replacement dialog', async () => {
  const f = await fixture(); f.api.modal('Первое окно', 'Первое'); f.api.dismissModal();
  const old = f.overlay.firstChild;
  f.api.modal('Новое окно', 'Новое'); const replacement = f.overlay.firstChild;
  assert.notEqual(replacement, old); f.flush(220);
  assert.equal(f.overlay.firstChild, replacement); assert.equal(f.api.dialogIsClosing(), false);
  assert.equal(f.document.body.style.overflow, 'hidden');
});

test('animated help dismissal restores the existing parent dialog and its original trigger', async () => {
  const f = await fixture(); f.api.modal('Родитель', 'Исходное окно');
  const parent = f.overlay.firstChild, trigger = f.button(); parent.querySelector('.modal').appendChild(trigger); trigger.focus();
  f.api.showBlockHelp('finance'); f.flush(220); const help = f.overlay.firstChild;
  assert.notEqual(help, parent); assert.equal(f.api.hasHelpLayer(), true);
  f.api.dismissModal(); f.flush(220);
  assert.equal(f.overlay.firstChild, parent, 'restore the same nodes, preserving form values and listeners');
  assert.equal(f.document.activeElement, trigger); assert.equal(f.api.hasHelpLayer(), false);
  assert.equal(f.document.body.style.overflow, 'hidden');
});

test('synchronous help restoration is not undone by its already scheduled exit timer', async () => {
  const f = await fixture(); f.api.modal('Родитель', 'Исходное окно'); const parent = f.overlay.firstChild;
  f.api.showBlockHelp('finance'); f.flush(220); f.api.dismissModal();
  f.api.closeModal(); assert.equal(f.overlay.firstChild, parent);
  f.flush(220);
  assert.equal(f.overlay.firstChild, parent); assert.equal(f.api.dialogIsClosing(), false);
});

test('session change and immediate forced cleanup prevent delayed restoration of private help content', async () => {
  const f = await fixture(); f.api.modal('Приватное окно', 'Данные'); f.api.showBlockHelp('finance'); f.flush(220);
  f.api.dismissModal(); const oldHelp = f.overlay.firstChild;
  f.api.setSession(null); f.flush(220);
  assert.equal(f.overlay.firstChild, oldHelp, 'the old session callback must not restore its parent');
  f.api.closeModal(true);
  assert.equal(f.overlay.firstChild, null); assert.equal(f.api.hasHelpLayer(), false);
  assert.equal(f.document.body.style.overflow, '');

  f.api.setSession('u-admin'); f.api.modal('Снова приватное', 'Данные'); f.api.showBlockHelp('finance'); f.flush(220); f.api.dismissModal();
  f.api.setSession(null); f.api.closeModal(true); f.flush(220);
  assert.equal(f.overlay.firstChild, null); assert.equal(f.api.hasHelpLayer(), false);
});

test('reduced motion dismisses immediately without a decorative timer', async () => {
  const f = await fixture({ reduced: true }); f.api.modal('Тест', 'Содержимое');
  f.api.dismissModal();
  assert.equal(f.overlay.firstChild, null); assert.equal(f.timerCount(220), 0);
  assert.equal(f.origin.focusCount, 1); assert.equal(f.document.body.style.overflow, '');
});

test('nested help waits for parent exit and forced cleanup cancels a queued opening', async () => {
  const f = await fixture(); f.api.modal('Родитель', 'Форма');
  const parent = f.overlay.firstChild;
  f.api.showBlockHelp('finance');
  assert.equal(f.overlay.firstChild,parent);
  assert.equal(f.api.dialogIsClosing(),true);
  assert.equal(f.api.hasHelpLayer(),false);
  f.api.closeModal(true); f.flush(220);
  assert.equal(f.overlay.firstChild,null); assert.equal(f.api.hasHelpLayer(),false);
});

test('the credential form own submit handler refuses writes while its dialog is closing', async () => {
  const f = await fixture(); f.api.credentialModal('u-staff');
  const form = f.document.getElementById('credential-form'), submit = form.listeners.get('submit');
  assert.equal(typeof submit, 'function', 'exercise the real listener registered by credentialModal');
  f.api.dismissModal(); let prevented = false;
  await submit({ currentTarget: form, preventDefault() { prevented = true; } });
  assert.equal(prevented, true); assert.equal(f.formDataCalls(), 0);
  assert.equal(f.credentialCalls(), 0, 'closing must never initiate a credential mutation');
});

function populateFinance(f) {
  f.state.reports = [
    { id: 'r-sales', dept: 'sales', date: '2026-10-27', status: 'approved', values: { revenue: 100, units: 1, cost: 40 } },
    { id: 'r-finance', dept: 'finance', date: '2026-10-27', status: 'approved', values: { receipts: 200, payments: 50, opex: 10, transfers: 0 } },
  ];
  f.api.setScope('all'); const chart = f.chartDay(); f.api.bindPage();
  return chart.listeners.get('pointermove');
}

test('chart pointer movement reuses one tooltip while its screen position follows the pointer', async () => {
  const f = await fixture(); const move = populateFinance(f);
  move({ pointerType: 'mouse', clientX: 100, clientY: 300 });
  const tip = f.document.querySelector('.tooltip');
  assert.ok(tip); assert.match(tip.innerHTML, /Выручка/);
  assert.equal(tip.style.left, '113px');
  move({ pointerType: 'mouse', clientX: 240, clientY: 310 });
  assert.equal(f.document.querySelector('.tooltip'), tip, 'pointer updates must not remount and restart the tooltip entrance');
  assert.equal(tip.style.left, '253px'); assert.equal(tip.style.top, '193px');
  assert.equal(f.document.querySelectorAll('.tooltip').length, 1);
});

test('a returning pointer cancels tooltip fade-out without a stale timer removing it', async () => {
  const f=await fixture(), move=populateFinance(f);
  move({pointerType:'mouse',clientX:100,clientY:300});
  const tip=f.document.querySelector('.tooltip');
  f.document.querySelector('.chart-day').listeners.get('pointerleave')();
  assert.equal(f.document.querySelector('.tooltip'),tip);
  assert.equal(tip.classList.contains('tooltip-leaving'),true);
  move({pointerType:'mouse',clientX:110,clientY:310}); f.flush(220);
  assert.equal(f.document.querySelector('.tooltip'),tip);
  assert.equal(tip.classList.contains('tooltip-leaving'),false);
});

test('a reused same-day tooltip refreshes its figures and department-specific rows after data or scope changes', async () => {
  const f = await fixture(); const move = populateFinance(f);
  const event = { pointerType: 'mouse', clientX: 100, clientY: 300 }; move(event);
  const tip = f.document.querySelector('.tooltip'); const before = tip.innerHTML;
  f.state.reports[0].values.revenue = 456789; move(event);
  assert.equal(f.document.querySelector('.tooltip'), tip);
  assert.notEqual(tip.innerHTML, before);
  assert.ok(tip.innerHTML.includes(new Intl.NumberFormat('ru-RU').format(456789) + ' ₸'));
  f.api.setScope('finance'); move(event);
  assert.doesNotMatch(tip.innerHTML, /Выручка/); assert.match(tip.innerHTML, /Поступления/); assert.match(tip.innerHTML, /Выплаты/);
  f.state.reports[1].values.receipts = 987654; move(event);
  assert.ok(tip.innerHTML.includes(new Intl.NumberFormat('ru-RU').format(987654) + ' ₸'));
  assert.equal(f.document.querySelector('.tooltip'), tip, 'data and row refreshes keep the same tooltip node');
});


test('photo attachments render an inline protected image and an enlarge control; documents retain download only', async () => {
  const f=await fixture();
  const image=f.api.filesHTML([{id:'private-photo', name:'Смена.jpeg', type:'image/jpeg', size:1200}]);
  assert.match(image,/src="\/api\/files\/private-photo\?preview=1"/);
  assert.match(image,/data-action="view-photo"/); assert.match(image,/data-action="download-file"/);
  const document=f.api.filesHTML([{id:'private-sheet',name:'Данные.csv',type:'text\/csv'}]);
  assert.doesNotMatch(document,/<img/); assert.match(document,/download-file/);
  const svg=f.api.filesHTML([{id:'x',name:'disguised.jpeg',type:'image\/svg+xml'}]);
  assert.doesNotMatch(svg,/<img/);
});
