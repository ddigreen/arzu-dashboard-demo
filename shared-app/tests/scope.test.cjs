/* eslint-disable @typescript-eslint/no-require-imports -- Node executes this isolated CommonJS test directly. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const dashboard = path.join(__dirname, '..', 'public', 'dashboard');
const plain = value => JSON.parse(JSON.stringify(value));
function modules() {
  const context = vm.createContext({ window: { ARZUHelp: { button: () => '' } }, Intl, Date });
  for (const filename of ['scope.js', 'charts.js']) {
    vm.runInContext(fs.readFileSync(path.join(dashboard, filename), 'utf8'), context, { filename });
  }
  return { scope: context.window.ARZUScope, charts: context.window.ARZUCharts };
}
const departments = ['production', 'warehouse', 'sales', 'finance'];

test('page scope exposes only the departments whose data the page represents', () => {
  const { scope } = modules();
  assert.deepEqual(plain(scope.options('finance')), ['sales', 'finance']);
  assert.deepEqual(plain(scope.options('production')), ['production']);
  assert.deepEqual(plain(scope.options('warehouse')), ['warehouse']);
  for (const view of ['overview', 'reports', 'unknown-view', '__proto__', 'constructor', null, undefined]) assert.deepEqual(plain(scope.options(view)), departments);
});

test('normalization preserves valid choices, clears foreign choices and fixes single-department pages', () => {
  const { scope } = modules();
  for (const dept of ['sales', 'finance', 'all']) assert.equal(scope.normalize('finance', dept), dept);
  for (const dept of ['production', 'warehouse', 'missing', '', null, undefined, '__proto__']) assert.equal(scope.normalize('finance', dept), 'all');
  for (const dept of [...departments, 'all', 'missing', null]) {
    assert.equal(scope.normalize('production', dept), 'production');
    assert.equal(scope.normalize('warehouse', dept), 'warehouse');
  }
  for (const view of ['overview', 'reports']) {
    for (const dept of departments) assert.equal(scope.normalize(view, dept), dept);
    assert.equal(scope.normalize(view, 'foreign-department'), 'all');
  }
});

test('selected departments expand all only within the current page scope', () => {
  const { scope } = modules();
  assert.deepEqual(plain(scope.selected('finance', 'all')), ['sales', 'finance']);
  assert.deepEqual(plain(scope.selected('finance', 'production')), ['sales', 'finance']);
  assert.deepEqual(plain(scope.selected('finance', 'sales')), ['sales']);
  assert.deepEqual(plain(scope.selected('production', 'all')), ['production']);
  assert.deepEqual(plain(scope.selected('warehouse', 'finance')), ['warehouse']);
  assert.deepEqual(plain(scope.selected('reports', 'all')), departments);
});

test('callers cannot mutate future department options or selected arrays through returned values', () => {
  const { scope } = modules();
  const finance = scope.options('finance'); finance.push('production'); finance[0] = 'warehouse';
  assert.deepEqual(plain(scope.options('finance')), ['sales', 'finance']);
  const all = scope.selected('overview', 'all'); all.length = 0;
  assert.deepEqual(plain(scope.selected('overview', 'all')), departments);
  const production = scope.options('production'); production[0] = 'finance';
  assert.equal(scope.normalize('production', 'all'), 'production');
});

test('financial series exclude foreign departments rather than merely hiding legend labels', () => {
  const { scope } = modules();
  assert.deepEqual(plain(scope.financeSeries('sales')), ['revenue']);
  assert.deepEqual(plain(scope.financeSeries('finance')), ['receipts', 'payments']);
  assert.deepEqual(plain(scope.financeSeries('all')), ['revenue', 'receipts', 'payments']);
  for (const dept of ['production', 'warehouse', 'missing', undefined]) assert.deepEqual(plain(scope.financeSeries(dept)), []);
  const returned = scope.financeSeries('finance'); returned.push('revenue');
  assert.deepEqual(plain(scope.financeSeries('finance')), ['receipts', 'payments']);
});

test('default financial visibility enables both money-flow series and only revenue for sales', () => {
  const { scope } = modules();
  assert.deepEqual(plain(scope.defaultSeries('finance')), { revenue: false, receipts: true, payments: true });
  assert.deepEqual(plain(scope.defaultSeries('sales')), { revenue: true, receipts: false, payments: false });
  assert.deepEqual(plain(scope.defaultSeries('all')), { revenue: true, receipts: true, payments: false });
  assert.deepEqual(plain(scope.defaultSeries('missing')), { revenue: false, receipts: false, payments: false });
  const flags = scope.defaultSeries('finance'); flags.revenue = true;
  assert.equal(scope.defaultSeries('finance').revenue, false);
});

const hugeRows = [
  { date: '2026-10-25', revenue: 120, receipts: 9000000000000, payments: 7000000000000 },
  { date: '2026-10-26', revenue: 240, receipts: 8000000000000, payments: 6000000000000 },
];
const allEnabled = { revenue: true, receipts: true, payments: true };

test('sales-only finance charts ignore huge foreign money flows in marks, scale and accessible values', () => {
  const { charts } = modules();
  const salesOnlyRows = hugeRows.map(row => ({ ...row, receipts: null, payments: null }));
  for (const type of ['line', 'area', 'bar']) {
    const options = { type, seriesOn: allEnabled, allowedSeries: ['revenue'] };
    const actual = charts.financeSVG(hugeRows, options);
    assert.equal(actual, charts.financeSVG(salesOnlyRows, options), `${type}: foreign values must have no effect, including the y-axis or accessible titles`);
    assert.match(actual, /Выручка/);
    assert.doesNotMatch(actual, /Поступления|Выплаты|data-series=["'](?:receipts|payments)["']/);
    assert.doesNotMatch(actual, /NaN|Infinity/);
  }
});

test('money-flow finance charts exclude revenue from marks, scale and accessible values', () => {
  const { charts } = modules();
  const financialRows = hugeRows.map(row => ({ ...row, revenue: 990000000000000, receipts: 100, payments: 50 }));
  const withoutRevenue = financialRows.map(row => ({ ...row, revenue: null }));
  for (const type of ['line', 'area', 'bar']) {
    const options = { type, seriesOn: allEnabled, allowedSeries: ['receipts', 'payments'] };
    const actual = charts.financeSVG(financialRows, options);
    assert.equal(actual, charts.financeSVG(withoutRevenue, options), `${type}: revenue must not affect finance-only scale or accessible values`);
    assert.match(actual, /Поступления/); assert.match(actual, /Выплаты/);
    assert.doesNotMatch(actual, /Выручка|data-series=["']revenue["']/);
    assert.doesNotMatch(actual, /NaN|Infinity/);
  }
});
