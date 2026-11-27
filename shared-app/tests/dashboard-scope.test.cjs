/* eslint-disable @typescript-eslint/no-require-imports -- Node executes this CommonJS regression test directly. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const dashboard = path.join(__dirname, '..', 'public', 'dashboard');
const day = '2026-10-27';
const report = (dept, values) => ({
  id: 'r-' + dept, version: 1, dept, date: day, status: 'approved',
  author: 'Ответственный', values, files: [], history: [],
});

async function harness() {
  const node = () => ({
    innerHTML: '', dataset: {}, firstChild: null, style: {},
    addEventListener() {}, querySelector() { return null; }, querySelectorAll() { return []; },
    classList: { contains() { return false; } }, setAttribute() {},
  });
  const nodes = { app: node(), 'overlay-root': node(), toast: node() };
  const state = {
    users: [{ id: 'u-dir', name: 'Руководитель', email: 'director@example.test', role: 'director', status: 'active', dept: null }],
    reports: [
      report('production', { output: 100, defects: 2, raw: 45 }),
      report('warehouse', { stock: 300, received: 60, issued: 45 }),
      report('sales', { units: 80, revenue: 1000000, cost: 400000 }),
      report('finance', { receipts: 1000000000000, payments: 100000000000, opex: 100, transfers: 0 }),
    ],
    events: [], invoices: [], revision: 1,
    settings: { dailyPlan: 120, defectLimit: 3, stockMin: 200, openingBalance: null },
  };
  const document = {
    getElementById: id => nodes[id] || null,
    querySelector() { return null; }, querySelectorAll() { return []; },
    addEventListener() {}, body: { style: {} }, activeElement: null,
  };
  const window = {
    ARZURemote: { ready: Promise.resolve(), today: day, status: 'online', pending: 0 },
    ARZUStore: { load: () => state, get: () => state },
    ARZUAuth: { getSession: () => 'u-dir', getLogin: () => 'director' },
    ARZUTheme: { get: () => 'light' },
    addEventListener() {}, scrollTo() {}, matchMedia() { return { matches: false }; },
  };
  const context = vm.createContext({
    window, document, Intl, Date, FormData,
    setTimeout: () => 0, clearTimeout() {}, innerWidth: 1280, location: {},
  });
  for (const file of ['data.js', 'scope.js', 'help.js', 'charts.js', 'product-math.js', 'operations-view.js']) {
    vm.runInContext(fs.readFileSync(path.join(dashboard, file), 'utf8'), context, { filename: file });
  }
  const calls = { finance: [], production: [], payments: [] };
  for (const [name, method] of [['finance', 'financeSVG'], ['production', 'productionCard'], ['payments', 'paymentsCard']]) {
    const original = window.ARZUCharts[method];
    window.ARZUCharts[method] = (...args) => { calls[name].push(args); return original(...args); };
  }
  // Expose the existing closure's functions in this VM only; source files remain unchanged.
  let source = fs.readFileSync(path.join(dashboard, 'app.js'), 'utf8');
  const ending = '  render();\n})();';
  const index = source.lastIndexOf(ending);
  assert.ok(index >= 0, 'the app must retain its final render/IIFE boundary');
  source = source.slice(0, index) + `  window.__dashboardScopeTest = {
    overview, finances, production, warehouse, financeChart, agg, currentReports, content,
    setScope(nextView, nextDept, start, end) {
      view = nextView; dept = nextDept; from = start; to = end;
      seriesOn = window.ARZUScope.defaultSeries(nextDept);
    },
    selection() { return {view, dept}; }
  };\n` + source.slice(index);
  await vm.runInContext(source, context, { filename: 'app.js' });
  const api = window.__dashboardScopeTest;
  function select(view, dept) {
    api.setScope(view, dept, day, day);
    calls.finance.length = 0; calls.production.length = 0; calls.payments.length = 0;
  }
  return { api, calls, state, select };
}

function kpiKeys(html) {
  return [...html.matchAll(/class="kpi-main"[^>]+data-key="([^"]+)"[^>]+data-help="([^"]+)"/g)].map(match => match[2]);
}

test('overview renders only the five department-specific KPI and chart sets', async () => {
  const { api, calls, select } = await harness();
  const cases = {
    all: ['output', 'units', 'receipts', 'payments'],
    production: ['output'],
    sales: ['units', 'revenue'],
    finance: ['receipts', 'payments', 'balance'],
    warehouse: ['stock', 'received', 'issued', 'stockMin'],
  };
  for (const [dept, expected] of Object.entries(cases)) {
    select('overview', dept);
    const html = api.overview();
    assert.deepEqual(kpiKeys(html), expected, dept + ': KPI set');
    assert.equal(calls.finance.length, ['all', 'sales', 'finance'].includes(dept) ? 1 : 0, dept + ': finance chart');
    assert.equal(calls.production.length, ['all', 'production'].includes(dept) ? 1 : 0, dept + ': production chart');
    assert.equal(calls.payments.length, ['all', 'finance'].includes(dept) ? 1 : 0, dept + ': payment breakdown');
    assert.equal(html.includes('>Движение сырья</h2>'), dept === 'warehouse');
    if (calls.finance.length) {
      const options = calls.finance[0][1];
      const allowed = dept === 'sales' ? ['revenue'] : dept === 'finance' ? ['receipts', 'payments'] : ['revenue', 'receipts', 'payments'];
      assert.deepEqual(Array.from(options.allowedSeries), allowed);
      for (const key of ['revenue', 'receipts', 'payments']) {
        if (!allowed.includes(key)) assert.equal(options.seriesOn[key], false, key + ' must not affect the scale');
      }
    }
    if (dept === 'production') assert.match(html, /data-view="settings"/);
  }
});

test('thematic pages show their own data and reject incompatible department rendering', async () => {
  const { api, calls, select } = await harness();
  for (const dept of ['all', 'sales', 'finance']) {
    select('finance', dept);
    const expected = dept === 'sales' ? ['units', 'revenue'] : dept === 'finance' ? ['receipts', 'payments', 'balance'] : ['units', 'revenue', 'receipts', 'payments', 'balance'];
    assert.deepEqual(kpiKeys(api.finances()), expected);
    assert.equal(calls.production.length, 0);
    assert.equal(calls.payments.length, dept === 'sales' ? 0 : 1);
  }
  const departments = ['all', 'production', 'warehouse', 'sales', 'finance'];
  for (const [view, method, allowed] of [['production', 'production', ['all', 'production']], ['warehouse', 'warehouse', ['all', 'warehouse']]]) {
    for (const dept of departments.filter(value => !allowed.includes(value))) {
      select(view, dept);
      assert.equal(kpiKeys(api[method]()).length, 0);
      assert.equal(calls.finance.length + calls.production.length + calls.payments.length, 0);
    }
  }
  for (const dept of ['production', 'warehouse']) {
    select('finance', dept);
    assert.equal(kpiKeys(api.finances()).length, 0);
    assert.equal(calls.finance.length, 0);
  }
});

test('real aggregate and content normalization constrain records and completeness to the page scope', async () => {
  const { api, select } = await harness();
  select('finance', 'all');
  let aggregate = api.agg();
  assert.equal(aggregate.approvedCount, 2);
  assert.equal(aggregate.expectedCount, 2);
  assert.equal(aggregate.coverage, 100);
  assert.deepEqual(Array.from(api.currentReports(), entry => entry.dept), ['sales', 'finance']);
  assert.equal(aggregate.output, 0);
  assert.equal(aggregate.stock, null);

  select('production', 'finance');
  api.content();
  assert.equal(api.selection().dept, 'production');
  aggregate = api.agg();
  assert.equal(aggregate.approvedCount, 1);
  assert.equal(aggregate.expectedCount, 1);
  assert.equal(aggregate.coverage, 100);
  assert.deepEqual(Array.from(api.currentReports(), entry => entry.dept), ['production']);

  select('warehouse', 'sales');
  api.content();
  assert.equal(api.selection().dept, 'warehouse');
  aggregate = api.agg();
  assert.equal(aggregate.approvedCount, 1);
  assert.equal(aggregate.expectedCount, 1);
  assert.equal(aggregate.stock, 300);
  assert.deepEqual(Array.from(api.currentReports(), entry => entry.dept), ['warehouse']);

  select('overview', 'sales');
  aggregate = api.agg();
  assert.equal(aggregate.approvedCount, 1);
  assert.equal(aggregate.expectedCount, 1);
  assert.equal(aggregate.revenue, 1000000);
  assert.equal(aggregate.output, 0);
  assert.equal(aggregate.series[0].output, null);
  assert.deepEqual(Array.from(api.currentReports(), entry => entry.dept), ['sales']);
});

test('director plan settings expose only dailyPlan while admin settings retain all three fields', async () => {
  const { api, state, select } = await harness();
  select('settings', 'all');
  let html = api.content();
  assert.match(html, /name="dailyPlan"/);
  assert.doesNotMatch(html, /name="defectLimit"/);
  assert.doesNotMatch(html, /name="stockMin"/);
  state.users[0].role = 'admin';
  select('settings', 'all');
  html = api.content();
  for (const name of ['dailyPlan', 'defectLimit', 'stockMin']) assert.ok(html.includes('name="' + name + '"'));
});
