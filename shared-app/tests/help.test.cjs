/* eslint-disable @typescript-eslint/no-require-imports -- Node runs this CommonJS test file directly. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const dashboard = path.join(__dirname, '..', 'public', 'dashboard');
function loadHelp() {
  const context = vm.createContext({ window: {}, Intl, Date });
  vm.runInContext(fs.readFileSync(path.join(dashboard, 'help.js'), 'utf8'), context, { filename: 'help.js' });
  return context.window.ARZUHelp;
}

test('contextual help loads independently and exposes complete topics', () => {
  const help = loadHelp();
  assert.equal(typeof help.button, 'function');
  assert.equal(typeof help.render, 'function');
  assert.equal(typeof help.topics, 'object');
  assert.ok(Object.keys(help.topics).length > 0, 'Contextual help needs actual topics');
  for (const [key, topic] of Object.entries(help.topics)) {
    for (const field of ['title', 'purpose', 'source']) {
      assert.equal(typeof topic[field], 'string', `${key}.${field} is human-readable text`);
      assert.ok(topic[field].trim().length > 0, `${key}.${field} is not empty`);
    }
    assert.ok(Array.isArray(topic.steps), `${key} explains the next actions`);
    assert.ok(topic.steps.length > 0, `${key} includes at least one action`);
    assert.ok(topic.steps.every(step => typeof step === 'string' && step.trim()), `${key} action steps are text`);
  }
});

test('every help trigger is a native non-submitting button with an accessible name', () => {
  const help = loadHelp();
  for (const key of Object.keys(help.topics)) {
    const button = help.button(key);
    assert.equal(typeof button, 'string');
    assert.match(button, /^\s*<button\b/i, `${key} uses native keyboard button behavior`);
    assert.match(button, /\btype\s*=\s*["']button["']/i, `${key} cannot submit its enclosing report form`);
    assert.match(button, /\baria-label\s*=\s*["'][^"']+/, `${key} has an accessible name`);
    assert.match(button, /<\/button>\s*$/i);
    assert.equal((button.match(/<button\b/gi) || []).length, 1);
    assert.doesNotMatch(button, /\bon\w+\s*=/i, `${key} uses the delegated app action handler`);
    assert.doesNotMatch(button, /\btabindex\s*=\s*["']-\d/i, `${key} remains in the keyboard tab order`);
  }
});

const content = topic => [topic.purpose, topic.source, ...(topic.steps || []), topic.formula || '', topic.note || ''].join(' ');

function connectedHelpKeys() {
  // Parse actual UI call sites instead of maintaining a second hand-written list of wired topics.
  const ts = require('typescript');
  const connected = new Set();
  const literal = node => node && (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) ? node.text : null;
  const collectMapping = node => {
    while (node && ts.isParenthesizedExpression(node)) node = node.expression;
    if (node && ts.isElementAccessExpression(node)) return collectMapping(node.expression);
    if (node && ts.isObjectLiteralExpression(node)) for (const property of node.properties) {
      if (ts.isPropertyAssignment(property)) { const key = literal(property.initializer); if (key) connected.add(key); }
    }
  };
  for (const filename of ['app.js', 'charts.js']) {
    const source = ts.createSourceFile(filename, fs.readFileSync(path.join(dashboard, filename), 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
    function visit(node) {
      if (ts.isCallExpression(node)) {
        const callee = node.expression.getText(source);
        if (/^(?:H|window\.ARZUHelp)\.button$/.test(callee)) { const key = literal(node.arguments[0]); if (key) connected.add(key); }
        if (callee === 'helpTitle') {
          const key = literal(node.arguments[1]);
          if (key) connected.add(key); else collectMapping(node.arguments[1]);
        }
        if (callee === 'kpi') for (const index of [3, 6]) { const key = literal(node.arguments[index]); if (key) connected.add(key); }
        if (ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === 'includes' && node.arguments[0]?.getText(source) === 'action' && ts.isArrayLiteralExpression(node.expression.expression)) {
          for (const argument of node.expression.expression.elements) { const key = literal(argument); if (key) connected.add(key); }
        }
      }
      if (ts.isVariableDeclaration(node) && node.name.getText(source) === 'headingHelp') collectMapping(node.initializer);
      ts.forEachChild(node, visit);
    }
    visit(source);
  }
  return connected;
}

test('all connected chart, KPI, department form and action help keys resolve to real topics', () => {
  const help = loadHelp(), connected = connectedHelpKeys();
  assert.ok(connected.size > 20, 'The check covers the actual dashboard rather than a token topic');
  for (const key of connected) {
    assert.ok(Object.hasOwn(help.topics, key), `UI key ${key} has no help topic`);
    assert.ok(help.button(key), `UI key ${key} produces no trigger`);
    assert.match(help.render(key), /<li>/i, `UI key ${key} explains an action`);
  }
  // These are supplied dynamically by their rendering helpers rather than H.button("literal").
  for (const key of ['revenue', 'receipts', 'payments', 'balance', 'output', 'stock', 'received', 'issued', 'stockMin', 'dailyProduction', 'dailyWarehouse', 'dailySales', 'dailyFinance', 'team', 'access', 'journal', 'compare', 'export']) {
    assert.ok(connected.has(key), `Dynamic UI key ${key} escaped the connection check`);
  }
});

test('unknown topics, including prototype property names, fail safely without creating triggers', () => {
  const help = loadHelp();
  for (const key of ['missing-topic', '__proto__', 'constructor', 'toString', '<img src=x onerror=alert(1)>', null, undefined, {}, 42]) {
    assert.equal(help.button(key), '');
    const html = help.render(key);
    assert.equal(typeof html, 'string');
    assert.ok(html.trim());
    assert.doesNotMatch(html, /<(?:script|img|iframe|svg)\b|\bonerror\s*=/i);
  }
});

test('untrusted period context cannot create executable HTML or inherited department labels', () => {
  const help = loadHelp();
  const attack = '\"><img src=x onerror="alert(1)"><script>alert(2)</script>&';
  for (const key of Object.keys(help.topics)) {
    const html = help.render(key, { from: attack, to: attack, dept: attack, days: attack });
    assert.doesNotMatch(html, /<(?:script|img|iframe|svg)\b|\bonerror\s*=/i, key);
    assert.equal(html.includes(attack), false, key);
    assert.doesNotMatch(help.render(key, { dept: '__proto__' }), /\[object Object\]/, key);
    assert.doesNotThrow(() => help.render(key, null), key);
  }
});

test('topic content and accessible button names are escaped before HTML interpolation', () => {
  const help = loadHelp(), topic = help.topics.revenue;
  const attack = '\"><img src=x onerror="alert(1)">&\'';
  topic.title = attack; topic.purpose = attack; topic.source = attack;
  topic.steps = [attack]; topic.formula = attack; topic.note = attack;
  for (const html of [help.button('revenue'), help.render('revenue')]) {
    assert.doesNotMatch(html, /<img\b|<script\b/i);
    assert.ok(html.includes('&lt;img'), 'Unsafe HTML is displayed as text');
    assert.ok(html.includes('&quot;'), 'Attribute delimiters are escaped');
    assert.ok(html.includes('&amp;'), 'Ampersands are escaped');
  }
});

test('period explanations use calendar days and the selected department count', () => {
  const help = loadHelp(), context = { from: '2026-10-01', to: '2026-10-27', days: 27, dept: 'all' };
  const all = help.render('coverage', context);
  assert.match(all, /27[^<]*4[^<]*108/);
  assert.match(help.render('coverage', { ...context, dept: 'production' }), /27[^<]*1[^<]*27/);
  assert.match(help.render('coverage', { from: '2026-10-01', to: '2026-10-27', dept: 'all' }), /27[^<]*4[^<]*108/, 'Valid dates supply a count when days is omitted');
  assert.doesNotMatch(help.render('coverage', { from: '2026-02-30', to: '2026-03-01', dept: 'all' }), /NaN|Invalid Date/);
  assert.doesNotMatch(help.render('coverage', { days: 999999999, dept: 'all' }), /999999999/);
  const plan = content(help.topics.plan);
  assert.match(plan, /суточн/i);
  assert.match(plan, /календарн/i);
  assert.match(plan, /выходн/i);
  assert.match(plan, /(?:план[\s\S]*0|нулев)/i, 'A zero target cannot produce a percentage');
});

test('financial explanations separate revenue, cash flows and unavailable cash balance', () => {
  const help = loadHelp();
  const balance = content(help.topics.balance);
  assert.match(balance, /начальн/i);
  assert.match(balance, /(?:недоступен|не рассчитывает)/i);
  assert.match(balance, /(?:доработ|поля[\s\S]*нет)/i);
  assert.equal(help.topics.balance.formula, undefined, 'Unavailable cash balance must not claim a working formula');
  assert.match(content(help.topics.revenue), /не равна[\s\S]*(?:деньг|прибы)/i);
  assert.match(content(help.topics.receipts), /внутренн[\s\S]*не входят/i);
  assert.match(content(help.topics.finance), /прибыл[\s\S]*не рассчитыва/i);
});

test('payment breakdown treats operating expenses as a subset of external payments', () => {
  const help = loadHelp(), payments = content(help.topics.payments), breakdown = content(help.topics.paymentBreakdown);
  assert.match(payments, /операционн[\s\S]*(?:входят|включ)/i);
  assert.match(payments, /повторно не прибавля/i);
  assert.match(breakdown, /внешние выплаты\s*[−-]\s*операционные расходы/i);
  assert.match(breakdown, /внутренн[\s\S]*исключен/i);
  assert.match(breakdown, /не могут превышать выплаты/i);
});

test('warehouse help describes the latest approved snapshot, never a sum of daily balances', () => {
  const help = loadHelp(), stock = content(help.topics.stock), daily = content(help.topics.dailyWarehouse);
  assert.match(stock, /последн[\s\S]*(?:подтвержд|принят)/i);
  assert.match(stock, /не складываются/i);
  assert.match(stock, /(?:до начала|ранн)/i, 'A snapshot may precede the selected period');
  assert.match(daily, /обнуляет движение[\s\S]*не фактический остаток/i);
});

test('KPI and chart topics disclose accepted-record filtering and missing reports are not zeroes', () => {
  const help = loadHelp();
  for (const key of ['revenue', 'receipts', 'payments', 'output', 'finance', 'productionDaily', 'paymentBreakdown', 'stock', 'received', 'issued']) {
    assert.match(content(help.topics[key]), /(?:подтвержд|принят)/i, `${key} states the approval prerequisite`);
  }
  assert.match(content(help.topics.reports), /(?:только принятые|только подтвержд)/i);
  assert.match(content(help.topics.coverage), /пропуск[\s\S]*не считается нул/i);
  assert.match(content(help.topics.productionDaily), /пропуск[\s\S]*не заменяется нул/i);
});
