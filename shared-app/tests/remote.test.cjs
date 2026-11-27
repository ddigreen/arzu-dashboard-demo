const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'public', 'dashboard', 'remote.js'), 'utf8');
const user = { id: 'u-test', name: 'Тестовый сотрудник', login: 'tester', role: 'staff', dept: 'production', status: 'active' };
const serverState = (revision, reports = []) => ({
  schemaVersion: 1, revision, today: '2027-02-15', users: [user], reports,
  events: [], invoices: [], settings: { dailyPlan: null, defectLimit: null, stockMin: null, openingBalance: null },
});
const response = (data, status = 200) => ({
  ok: status >= 200 && status < 300, status, json: async () => data, blob: async () => data,
});

async function adapter() {
  const routes = [() => response({ user: null, today: '2027-02-15' })];
  const calls = [], events = [];
  const context = vm.createContext({
    window: { dispatchEvent: event => events.push(event), addEventListener() {} },
    document: { hidden: false, addEventListener() {} },
    CustomEvent: class { constructor(type, options) { this.type = type; this.detail = options.detail; } },
    fetch: async (url, options) => {
      calls.push({ url, options });
      const route = routes.shift();
      if (!route) throw new Error('Unexpected request: ' + url);
      return route(url, options);
    },
    FormData, Intl, Date, setInterval() {},
  });
  vm.runInContext(source, context, { filename: 'remote.js' });
  const remote = context.window.ARZURemote, auth = context.window.ARZUAuth, store = context.window.ARZUStore;
  await remote.ready;
  async function login(revision = 1, reports = []) {
    routes.push(() => response({ user, state: serverState(revision, reports) }));
    return auth.signIn('tester', 'A-personal-test-password');
  }
  return { remote, auth, store, routes, calls, events, login };
}

test('unauthenticated boot has no synthetic records and uses the server date', async () => {
  const { remote, auth, store, calls } = await adapter();
  assert.equal(auth.getSession(), null);
  assert.equal(remote.today, '2027-02-15');
  assert.equal(store.get().reports.length, 0);
  assert.equal(store.get().users.length, 0);
  assert.equal(store.get().settings.dailyPlan, null);
  assert.deepEqual(calls.map(call => call.url), ['/api/auth/session']);
});

test('server login supplies the current user and isolated cached state', async () => {
  const { auth, store, calls, login } = await adapter();
  assert.equal(await login(7), user.id);
  assert.equal(auth.getSession(), user.id);
  assert.equal(auth.getLogin(user.id), 'tester');
  assert.equal(store.get().revision, 7);
  const snapshot = store.get(); snapshot.users[0].name = 'Changed locally';
  assert.equal(store.get().users[0].name, user.name);
  const call = calls.at(-1);
  assert.equal(call.url, '/api/auth/login');
  assert.equal(call.options.credentials, 'same-origin');
  assert.equal(call.options.method, 'POST');
});

test('concurrent saves are serialized using each acknowledged server revision', async () => {
  const { remote, store, routes, login } = await adapter();
  await login();
  routes.push((url, options) => {
    assert.equal(url, '/api/reports/draft');
    assert.equal(JSON.parse(options.body).revision, 1);
    return response({ state: serverState(2), result: { id: 'first' } });
  });
  routes.push((url, options) => {
    assert.equal(JSON.parse(options.body).revision, 2);
    return response({ state: serverState(3), result: { id: 'second' } });
  });
  const first = store.saveDraft({ values: { output: 1 } }), second = store.saveDraft({ values: { output: 2 } });
  assert.equal(remote.pending, 2);
  assert.equal((await first).id, 'first');
  assert.equal((await second).id, 'second');
  assert.equal(remote.pending, 0);
  assert.equal(store.get().revision, 3);
});

test('409 refreshes data, pauses queued writes, and requires an explicit retry', async () => {
  const { remote, store, routes, calls, events, login } = await adapter();
  await login();
  routes.push(() => response({ error: 'Conflict' }, 409), () => response(serverState(4)));
  await assert.rejects(store.saveDraft({}), /Данные изменились/);
  assert.equal(store.get().revision, 4);
  assert.ok(events.some(event => event.detail.type === 'conflict'));
  const previousWriteCount = calls.filter(call => call.options.method === 'POST').length;
  routes.push(() => response(serverState(4)));
  await assert.rejects(store.saveDraft({}), /Данные изменились/);
  assert.equal(calls.filter(call => call.options.method === 'POST').length, previousWriteCount);
  remote.clearConflict();
  routes.push(() => response({ state: serverState(5), result: { id: 'retried' } }));
  assert.equal((await store.saveDraft({})).id, 'retried');
  assert.equal(store.get().revision, 5);
});

test('an older in-flight polling response cannot roll back an acknowledged write', async () => {
  const { remote, store, routes, login } = await adapter();
  await login(3);
  let finishPoll;
  routes.push(() => new Promise(resolve => { finishPoll = resolve; }));
  const polling = remote.sync();
  routes.push(() => response({ state: serverState(4), result: { id: 'newest' } }));
  await store.saveDraft({});
  finishPoll(response(serverState(3)));
  await polling;
  assert.equal(store.get().revision, 4);
});

test('network failure rejects saving without claiming success or changing cached records', async () => {
  const report = { id: 'existing', values: { output: 100 } };
  const { remote, store, routes, login } = await adapter();
  await login(8, [report]);
  routes.push(() => { throw new Error('Network unavailable'); });
  await assert.rejects(store.saveDraft({ values: { output: 200 } }), /Нет связи/);
  assert.equal(remote.status, 'offline');
  assert.equal(remote.pending, 0);
  assert.equal(store.get().revision, 8);
  assert.equal(store.get().reports[0].values.output, 100);
});

test('logout clears the session and prevents an older poll from repopulating private data', async () => {
  const { remote, auth, store, routes, calls, login } = await adapter();
  await login(2, [{ id: 'private-report' }]);
  let finishPoll;
  routes.push(() => new Promise(resolve => { finishPoll = resolve; }));
  const polling = remote.sync();
  routes.push(() => response({ user: null }));
  await auth.signOut();
  finishPoll(response(serverState(2, [{ id: 'private-report' }])));
  await polling;
  assert.equal(auth.getSession(), null);
  assert.equal(store.get().reports.length, 0);
  assert.equal(calls.at(-1).url, '/api/auth/logout');
  assert.equal(calls.at(-1).options.method, 'POST');
  assert.equal(calls.filter(call => call.url.startsWith('/api/reports/')).length, 0);
});

test('invalid login preserves the server error and does not claim an expired session', async () => {
  const { auth, routes, events } = await adapter();
  routes.push(() => response({ error: 'Неверный логин или пароль.' }, 401));
  await assert.rejects(auth.signIn('unknown', 'wrong-password'), /Неверный логин или пароль/);
  assert.equal(auth.getSession(), null);
  assert.equal(events.filter(event => event.detail.type === 'session-expired').length, 0);
});

test('a report keeps the DOM baseVersion after polling has advanced the shared revision', async () => {
  const { remote, store, routes, login } = await adapter();
  await login(1, [{ id: 'draft', version: 1, values: { output: 100 } }]);
  const renderedPayload = { id: 'draft', baseVersion: 1, values: { output: 150 } };
  routes.push(() => response(serverState(2, [{ id: 'draft', version: 2, values: { output: 200 } }])));
  await remote.sync();
  routes.push((url, options) => {
    const sent = JSON.parse(options.body);
    assert.equal(sent.revision, 2);
    assert.equal(sent.payload.baseVersion, 1);
    return response({ error: 'Report version conflict' }, 409);
  }, () => response(serverState(2, [{ id: 'draft', version: 2 }])));
  await assert.rejects(store.saveDraft(renderedPayload), /Данные изменились/);
  remote.clearConflict();
  routes.push((url, options) => {
    assert.equal(JSON.parse(options.body).payload.baseVersion, 1);
    return response({ error: 'Report version conflict' }, 409);
  }, () => response(serverState(2, [{ id: 'draft', version: 2 }])));
  await assert.rejects(store.submitReport(renderedPayload), /Данные изменились/);
  assert.equal(renderedPayload.baseVersion, 1);
});

test('admin forms retain their rendered revision after polling newer state', async () => {
  const { remote, store, auth, routes, login } = await adapter();
  await login(1);
  routes.push(() => response(serverState(2)));
  await remote.sync();
  const operations = [
    () => store.updateSettings({ dailyPlan: 10 }, user, { baseRevision: 1 }),
    () => store.upsertUser({ id: 'u-test', name: 'Changed' }, user, { baseRevision: 1 }),
    () => auth.upsertCredential('u-test', 'changed', '', user, [user], { baseRevision: 1 }),
  ];
  for (const operation of operations) {
    remote.clearConflict();
    routes.push((url, options) => {
      assert.equal(JSON.parse(options.body).revision, 1);
      return response({ error: 'Form revision conflict' }, 409);
    }, () => response(serverState(2)));
    await assert.rejects(operation(), /Данные изменились/);
  }
  assert.equal(store.get().revision, 2);
});
