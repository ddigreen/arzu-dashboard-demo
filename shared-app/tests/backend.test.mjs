import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';
import { createData } from '../lib/arzu/data.mjs';
import { createStore } from '../lib/arzu/store.mjs';
import { handleRequest, visibleState, commitState, readState } from '../lib/arzu/api.mjs';
import { passwordHash, newCredential, verifyPassword, PASSWORD_ITERATIONS, pepperPassword } from '../lib/arzu/security.mjs';

class LocalD1 {
  constructor() {
    this.db = new DatabaseSync(':memory:');
    for (const name of readdirSync(new URL('../drizzle/', import.meta.url)).filter(n => n.endsWith('.sql')).sort()) this.db.exec(readFileSync(new URL('../drizzle/' + name, import.meta.url), 'utf8'));
  }
  prepare(sql) {
    const db = this.db;
    const make = values => ({
      bind: (...args) => make(args),
      all: async () => {
        const results = db.prepare(sql).all(...values);
        return { results, success: true, meta: { changes: db.prepare('SELECT changes() AS n').get().n } };
      },
      first: async () => db.prepare(sql).all(...values)[0] || null,
      run: async () => { const result = db.prepare(sql).run(...values); return { success: true, results: [], meta: { changes: result.changes } }; },
    });
    return make([]);
  }
  async batch(statements) {
    this.db.exec('BEGIN');
    try { const result = []; for (const item of statements) result.push(await item.all()); this.db.exec('COMMIT'); return result; }
    catch (error) { this.db.exec('ROLLBACK'); throw error; }
  }
}
class LocalR2 {
  objects = new Map();
  async put(key, bytes) { this.objects.set(key, bytes); }
  async get(key) { const bytes = this.objects.get(key); return bytes ? { body: bytes } : null; }
  async delete(key) { this.objects.delete(key); }
}
const pepper = 'test-only-HMAC-pepper-never-a-real-secret-2026';
let bootstrap;
before(async () => {
  const salt = '1234567890abcdef1234567890abcdef', iterations = PASSWORD_ITERATIONS;
  const hash = await passwordHash(await pepperPassword('PrivateExample2026!', pepper), salt, iterations);
  bootstrap = JSON.stringify([
    { id: 'director', name: 'Ернар Отаров', email: 'director@company.test', role: 'director', dept: null, login: 'director', salt, hash, iterations },
    { id: 'admin', name: 'Администратор', email: 'admin@company.test', role: 'admin', dept: null, login: 'administrator', salt, hash, iterations },
    { id: 'worker', name: 'Работник', email: 'worker@company.test', role: 'staff', dept: 'production', login: 'operator', salt, hash, iterations },
    { id: 'warehouse', name: 'Кладовщик', email: 'warehouse@company.test', role: 'staff', dept: 'warehouse', login: 'warehouse', salt, hash, iterations },
    { id: 'other', name: 'Другой работник', email: 'other@company.test', role: 'staff', dept: 'sales', login: 'salesuser', salt, hash, iterations },
    { id: 'cashier', name: 'Финансы', email: 'finance@company.test', role: 'staff', dept: 'finance', login: 'financeuser', salt, hash, iterations },
  ]);
});
function env() { return { DB: new LocalD1(), BUCKET: new LocalR2(), ARZU_BOOTSTRAP_ACCOUNTS: bootstrap, ARZU_AUTH_PEPPER: pepper }; }
function client(environment) {
  let cookie = '';
  return {
    get cookie() { return cookie; },
    async request(path, body, options = {}) {
      const method = options.method || (body === undefined ? 'GET' : 'POST');
      const headers = { cookie, ...options.headers };
      if (method !== 'GET' && options.origin !== false) headers.origin = 'https://arzu.test';
      if (body !== undefined && !(body instanceof FormData)) { headers['content-type'] = 'application/json'; body = JSON.stringify(body); }
      const response = await handleRequest(new Request('https://arzu.test' + path, { method, headers, ...(body !== undefined ? { body } : {}) }), environment);
      if (response.headers.get('set-cookie')) cookie = response.headers.get('set-cookie').split(';')[0];
      return response;
    },
    async login(login) { const response = await this.request('/api/auth/login', { login, password: 'PrivateExample2026!' }); assert.equal(response.status, 200); return response.json(); },
    async state() { const response = await this.request('/api/state'); assert.equal(response.status, 200); return response.json(); },
  };
}
const payload = (date, values = { output: 100, defects: 2, raw: 40 }) => ({ date, dept: 'production', values, files: [], comment: '', baseVersion: 0 });

test('catalog survives separate sessions; products drive production and sales with historical snapshots', async () => {
  const e = env(), director = client(e), admin = client(e), worker = client(e), sales = client(e);
  await director.login('director'); await admin.login('administrator');
  await worker.login('operator'); await sales.login('salesuser');
  const item = {kind: 'finished', name: 'Тест · Жайма 300 г', code: 'QA-01'};
  const mutateCatalog = async (browser, data) => browser.request('/api/catalog', {data, revision: (await browser.state()).revision});
  assert.equal((await mutateCatalog(worker, {kind:'material', name:'Запрещено', unit:'кг'})).status, 403);
  const create = await mutateCatalog(admin, item); assert.equal(create.status, 200);
  const {result: product} = await create.json();
  assert.equal(product.unit, 'ед.');
  assert.equal((await mutateCatalog(admin, {...item, name: 'Дубль'})).status, 400);
  const material = await mutateCatalog(director, {kind:'material', name:'Мука', unit:'кг'});
  assert.equal(material.status, 200);
  const state = await worker.state();
  assert.deepEqual(state.catalog.map(x => x.id), [product.id]);
  assert.equal((await worker.request('/api/reports/submit', {payload: payload(state.today), revision: state.revision})).status, 400);
  const products = [{id:'one', itemId:product.id, name:'Подмена имени', quantity:23}];
  const created = await worker.request('/api/reports/submit', {payload: {...payload(state.today), details:{products}}, revision: state.revision});
  assert.equal(created.status, 200);
  const {result: production} = await created.json();
  assert.equal(production.values.output, 23);
  assert.equal(production.details.products[0].name, item.name);
  assert.equal(production.history[0].detailChanges[0].new.quantity, 23);
  const s = await sales.state();
  const submitted = await sales.request('/api/reports/submit', {revision:s.revision, payload:{
    date:s.today, dept:'sales', baseVersion:0, values:{units:400, revenue:2000, cost:1000},
    details:{products:[{...products[0], quantity:12}]}
  }});
  assert.equal(submitted.status, 200);
  assert.equal((await submitted.json()).result.values.units, 12);
  assert.equal((await mutateCatalog(director, {...product, name:'Обновлено', status:'archived'})).status, 200);
  const pending = await director.state();
  assert.equal(pending.reports.find(x => x.id === production.id).details.products[0].name, item.name);
  assert.equal((await worker.state()).catalog.length, 0);
  const accepted = await director.request('/api/reports/approve', {revision:pending.revision, reportId:production.id});
  assert.equal(accepted.status, 200);
  assert.equal((await accepted.json()).result.values.output, 23);
});

test('cash operations validate counterparties, aggregate cents by direction and stay private', async () => {
  const e = env(), finance = client(e), director = client(e), admin = client(e), sales = client(e);
  await finance.login('financeuser'); await director.login('director');
  await admin.login('administrator'); await sales.login('salesuser');
  let state = await finance.state();
  const base = {date:state.today, dept:'finance', baseVersion:0, values:{receipts:1000, payments:1000, opex:0.2, transfers:30}};
  const cash = [
    {id:'a', direction:'receipt', amount:0.1, purpose:'Оплата продукции', party:'Покупатель А'},
    {id:'b', direction:'receipt', amount:0.2, purpose:'Оплата', party:'Покупатель Б'},
    {id:'c', direction:'payment', amount:0.25, purpose:'Мука', party:''},
  ];
  const send = (value, method='submit') => finance.request('/api/reports/' + method, {revision:state.revision, payload:value});
  assert.equal((await send({...base, details:{cash:[{...cash[0], party:''}]}})).status, 400);
  assert.equal((await send({...base, details:{cash:[{...cash[0], amount:0.111}]}})).status, 400);
  const draft = await send({...base, values:{...base.values, opex:0}, details:{cash:[{...cash[0], party:'', amount:null}]}}, 'draft');
  assert.equal(draft.status, 200); const saved = await draft.json();
  state = saved.state;
  const submitted = await send({...base, id:saved.result.id, baseVersion:saved.result.version, details:{cash}});
  assert.equal(submitted.status, 200);
  const pending = await submitted.json();
  assert.deepEqual(pending.result.values, {receipts:0.3, payments:0.25, opex:0.2, transfers:30});
  assert.equal(pending.result.history.at(-1).detailChanges.length, 3);
  assert.equal((await admin.state()).reports.length, 0); assert.equal((await sales.state()).reports.length, 0);
  assert.equal((await director.state()).reports[0].status, 'submitted');
  const approve = await director.request('/api/reports/approve', {revision:pending.state.revision, reportId:pending.result.id});
  assert.equal(approve.status, 200);
  const approved = (await approve.json()).state;
  const amounts = createData(state.today).aggregate(approved.reports, state.today, state.today);
  assert.equal(amounts.receipts, 0.3); assert.equal(amounts.payments, 0.25);
});

test('operators create scoped packages; server fixes count and mass while catalog edits cannot change report history', async () => {
  const e=env(), worker=client(e), seller=client(e), warehouse=client(e), cashier=client(e), director=client(e);
  await worker.login('operator'); await seller.login('salesuser'); await warehouse.login('warehouse');
  await cashier.login('financeuser'); await director.login('director');
  const change = async (browser,data) => browser.request('/api/catalog',{data,revision:(await browser.state()).revision});
  const data={kind:'finished',name:'Жайма',code:'PACK-300',package:{inputUnit:'кор.',piecesPerUnit:20,gramsPerPiece:300}};
  assert.equal((await change(warehouse,data)).status,403);
  assert.equal((await change(cashier,data)).status,403);
  assert.equal((await change(worker,{kind:'material',name:'Мука',unit:'кг'})).status,403);
  const created=await change(worker,data); assert.equal(created.status,200);
  const product=(await created.json()).result;
  assert.equal(product.createdBy,'worker');
  assert.equal((await seller.state()).catalog[0].package.gramsPerPiece,300);
  assert.equal((await change(seller,{...product,name:'Подмена'})).status,403);
  assert.equal((await change(worker,{...data,status:'archived'})).status,403);
  let state=await worker.state();
  const incomplete = await worker.request('/api/reports/draft', {revision:state.revision,payload:{
    ...payload(state.today),values:{output:null,defects:2,raw:50},details:{products:[]},
  }});
  assert.equal(incomplete.status,200);
  const incompleteResult=await incomplete.json();
  assert.equal(incompleteResult.result.values.output,null);
  state=await worker.state();
  const detail={id:'a',itemId:product.id,quantity:5,package:data.package,baseUnits:999,massMg:999};
  let response=await worker.request('/api/reports/draft',{revision:state.revision,payload:{
    ...payload(state.today),baseVersion:incompleteResult.result.version,details:{products:[detail]},
  }});
  assert.equal(response.status,200);
  let saved=await response.json();
  assert.equal(saved.result.values.output,100);
  assert.equal(saved.result.details.products[0].massMg,30000000);
  assert.equal(saved.result.details.products[0].baseUnits,100);
  assert.equal((await change(director,{...product,package:{...data.package,gramsPerPiece:400}})).status,200);
  state=await worker.state();
  response=await worker.request('/api/reports/submit',{revision:state.revision,payload:{
    ...payload(state.today),id:saved.result.id,baseVersion:saved.result.version,details:{products:[detail]},
  }});
  assert.equal(response.status,200); saved=await response.json();
  assert.equal(saved.result.details.products[0].package.gramsPerPiece,300);
  assert.equal(saved.result.details.products[0].massMg,30000000);
  const newState=await seller.state();
  response=await seller.request('/api/reports/submit',{revision:newState.revision,payload:{
    date:newState.today,dept:'sales',baseVersion:0,values:{units:999,revenue:10000,cost:5000},
    details:{products:[{...detail,id:'b',quantity:2,package:{...data.package,gramsPerPiece:400}}]},
  }});
  assert.equal(response.status,200);
  const sold=(await response.json()).result;
  assert.equal(sold.values.units,40); assert.equal(sold.details.products[0].massMg,16000000);
  const current=await director.state();
  response=await director.request('/api/reports/approve',{revision:current.revision,reportId:saved.result.id});
  assert.equal(response.status,200);
  const accepted=(await response.json()).result;
  assert.equal(accepted.details.products[0].massMg,30000000);
  assert.ok((await worker.state()).events.some(event=>event.type==='catalog'&&event.actorId==='worker'));
});

test('password hashing uses salted PBKDF2 and rejects weak new passwords', async () => {
  await assert.rejects(newCredential('short', pepper), /9/);
  await assert.rejects(newCredential('Test1234', pepper), /9/);
  const minimumCredential = await newCredential('Test12345', pepper);
  assert.equal(await verifyPassword('Test12345', minimumCredential, pepper), true);
  assert.equal(await verifyPassword('Test1234', minimumCredential, pepper), false);
  const credential = await newCredential('Strong-Unique2026!', pepper);
  assert.equal(await verifyPassword('Strong-Unique2026!', credential, pepper), true);
  assert.equal(await verifyPassword('wrong', credential, pepper), false);
  assert.notEqual(credential.hash, 'Strong-Unique2026!');
});
test('unauthenticated business reads denied, no seed reports, origin enforced, cookie hardened', async () => {
  const e = env(), browser = client(e);
  assert.equal((await browser.request('/api/state')).status, 401);
  assert.equal((await browser.request('/api/auth/login', { login: 'director', password: 'PrivateExample2026!' }, { origin: false })).status, 403);
  const response = await browser.request('/api/auth/login', { login: 'director', password: 'PrivateExample2026!' });
  assert.match(response.headers.get('set-cookie'), /HttpOnly/); assert.match(response.headers.get('set-cookie'), /SameSite=Strict/); assert.match(response.headers.get('set-cookie'), /Secure/);
  const { state } = await response.json(); assert.deepEqual(state.reports, []); assert.deepEqual(state.invoices, []);
  assert.equal(state.settings.openingBalance, null);
  assert.equal(JSON.stringify(state).includes('salt'), false); assert.equal(JSON.stringify(state).includes('hash'), false);
});
test('two independent clients: draft → submit → director approves → aggregate updates', async () => {
  const e = env(), staff = client(e), director = client(e);
  await staff.login('operator'); await director.login('director');
  let state = await staff.state(); const form = payload(state.today);
  let response = await staff.request('/api/reports/draft', { payload: form, revision: state.revision }); assert.equal(response.status, 200);
  let result = await response.json(); assert.equal(result.result.status, 'draft'); assert.equal(result.state.reports.length, 1);
  response = await staff.request('/api/reports/submit', { payload: { ...form, id: result.result.id, baseVersion: result.result.version }, revision: result.state.revision }); assert.equal(response.status, 200);
  result = await response.json(); assert.equal(result.result.status, 'submitted');
  state = await director.state(); assert.equal(state.reports[0].status, 'submitted');
  const data = createData(state.today); assert.equal(data.aggregate(state.reports, state.today, state.today).output, 0);
  response = await director.request('/api/reports/approve', { reportId: state.reports[0].id, revision: state.revision }); assert.equal(response.status, 200);
  state = (await response.json()).state;
  assert.equal(data.aggregate(state.reports, state.today, state.today).output, 100);
  assert.equal(data.aggregate(state.reports, state.today, state.today).balance, null);
  assert.equal((await staff.state()).reports[0].status, 'approved');
  assert.equal((await staff.request('/api/reports/draft', { payload: { ...form, baseVersion: state.reports[0].version }, revision: state.revision })).status, 400);
});
test('return requires reason, correction records before/after, only own reports editable', async () => {
  const e = env(), staff = client(e), director = client(e), other = client(e);
  await staff.login('operator'); await director.login('director'); await other.login('salesuser');
  let state = await staff.state(), form = payload(state.today);
  let response = await staff.request('/api/reports/submit', { payload: form, revision: state.revision }); let result = await response.json();
  const reportId = result.result.id;
  assert.equal((await director.request('/api/reports/return', { reportId, revision: result.state.revision, reason: '' })).status, 400);
  response = await director.request('/api/reports/return', { reportId, revision: result.state.revision, reason: 'Уточните выпуск' }); result = await response.json();
  assert.equal((await staff.request('/api/reports/draft', { payload: { ...form, id: reportId, baseVersion: result.result.version }, revision: result.state.revision })).status, 400);
  response = await staff.request('/api/reports/submit', { payload: { ...form, id: reportId, baseVersion: result.result.version, reason: 'Сверено по сменному журналу', values: { output: 120, defects: 2, raw: 50 } }, revision: result.state.revision });
  assert.equal(response.status, 200); result = await response.json();
  assert.equal(result.result.history.at(-1).oldValues.output, 100); assert.equal(result.result.history.at(-1).newValues.output, 120);
  assert.equal((await other.state()).reports.length, 0);
  assert.equal((await other.request('/api/reports/draft', { payload: { ...form, id: reportId, baseVersion: result.result.version }, revision: result.state.revision })).status, 400);
});
test('administrator cannot view financial reports or approve, stale mutation cannot overwrite', async () => {
  const e = env(), staff = client(e), director = client(e), admin = client(e);
  await staff.login('operator'); await director.login('director'); await admin.login('administrator');
  const state = await staff.state();
  const result = await (await staff.request('/api/reports/submit', { payload: payload(state.today), revision: state.revision })).json();
  const adminState = await admin.state(); assert.equal(adminState.reports.length, 0); assert.equal(adminState.events.length, 0);
  assert.equal((await admin.request('/api/reports/approve', { reportId: result.result.id, revision: result.state.revision })).status, 403);
  assert.equal((await admin.request('/api/settings', { data: { dailyPlan: 1 }, revision: state.revision })).status, 409);
  assert.equal((await director.state()).settings.dailyPlan, null);
});
test('CAS batch guard prevents lost writes even when both snapshots were current before commit', async () => {
  const e = env(), director = client(e); await director.login('director');
  const state = await readState(e), first = structuredClone(state), second = structuredClone(state);
  first.settings.dailyPlan = 555; second.settings.dailyPlan = 999;
  first.events.unshift({ id: 'first-event', type: 'settings', action: 'First' }); second.events.unshift({ id: 'stale-event', type: 'settings', action: 'Stale' });
  await commitState(e, state, first);
  await assert.rejects(commitState(e, state, second), error => error.status === 409);
  const actual = await readState(e); assert.equal(actual.settings.dailyPlan, 555); assert.equal(actual.events.some(event => event.id === 'stale-event'), false);
});
test('file upload is private, director can download submitted file, admin and other staff cannot', async () => {
  const e = env(), staff = client(e), director = client(e), other = client(e), admin = client(e), anon = client(e);
  await staff.login('operator'); await director.login('director'); await other.login('salesuser'); await admin.login('administrator');
  const form = new FormData(); form.set('file', new File(['actual shared bytes'], 'Смена.txt', { type: 'text/plain' }));
  let response = await staff.request('/api/files', form); assert.equal(response.status, 201); const file = await response.json();
  assert.equal((await director.request('/api/files/' + file.id)).status, 404);
  const state = await staff.state();
  response = await staff.request('/api/reports/submit', { payload: { ...payload(state.today), files: [{ id: file.id, name: 'forged-name' }] }, revision: state.revision }); assert.equal(response.status, 200);
  assert.equal((await response.json()).result.files[0].name, 'Смена.txt');
  response = await director.request('/api/files/' + file.id); assert.equal(response.status, 200); assert.equal(await response.text(), 'actual shared bytes'); assert.match(response.headers.get('content-disposition'), /attachment/);
  assert.equal((await admin.request('/api/files/' + file.id)).status, 404); assert.equal((await other.request('/api/files/' + file.id)).status, 404); assert.equal((await anon.request('/api/files/' + file.id)).status, 401);
});
test('inline photo preview preserves private access and never renders SVG or HTML inline', async () => {
  const e=env(), staff=client(e), director=client(e), other=client(e), admin=client(e), anon=client(e);
  await staff.login('operator'); await director.login('director'); await other.login('salesuser'); await admin.login('administrator');
  const files=[];
  for (const [name,type] of [['photo.jpeg','image/jpeg'],['vector.svg','image/svg+xml']]) {
    const form=new FormData(); form.set('file',new File(['test bytes'],name,{type}));
    const response=await staff.request('/api/files',form); assert.equal(response.status,201); files.push(await response.json());
  }
  const url='/api/files/'+files[0].id+'?preview=1';
  assert.equal((await director.request(url)).status,404);
  const state=await staff.state();
  const sent=await staff.request('/api/reports/submit',{payload:{...payload(state.today),files},revision:state.revision}); assert.equal(sent.status,200);
  const photo=await director.request(url); assert.equal(photo.status,200);
  assert.equal(photo.headers.get('content-type'),'image/jpeg'); assert.equal(photo.headers.get('content-disposition'),'inline');
  assert.equal(photo.headers.get('cache-control'),'private, no-store'); assert.equal(photo.headers.get('x-content-type-options'),'nosniff');
  assert.equal((await admin.request(url)).status,404); assert.equal((await other.request(url)).status,404); assert.equal((await anon.request(url)).status,401);
  const svg=await director.request('/api/files/'+files[1].id+'?preview=1'); assert.equal(svg.status,200);
  assert.equal(svg.headers.get('content-type'),'application/octet-stream'); assert.match(svg.headers.get('content-disposition'),/attachment/);
});
test('credential change revokes existing sessions; disabled accounts cannot log in; login throttled', async () => {
  const e = env(), staff = client(e), admin = client(e); await staff.login('operator'); await admin.login('administrator');
  let state = await admin.state();
  let response = await admin.request('/api/users/credentials', { userId: 'worker', login: 'operator', password: 'A-new-Private2026!', revision: state.revision }); assert.equal(response.status, 200);
  assert.equal((await staff.request('/api/state')).status, 401);
  const retry = client(e); response = await retry.request('/api/auth/login', { login: 'operator', password: 'A-new-Private2026!' }); assert.equal(response.status, 200);
  state = await admin.state(); response = await admin.request('/api/users', { data: { id: 'worker', status: 'disabled' }, revision: state.revision }); assert.equal(response.status, 200);
  assert.equal((await retry.request('/api/state')).status, 401);
  response = await retry.request('/api/auth/login', { login: 'operator', password: 'A-new-Private2026!' }); assert.equal(response.status, 401);
  const attacker = client(e); for (let i = 0; i < 5; i++) assert.equal((await attacker.request('/api/auth/login', { login: 'unknown', password: 'bad' })).status, 401);
  assert.equal((await attacker.request('/api/auth/login', { login: 'unknown', password: 'bad' })).status, 429);
});
test('logout deletes session server-side and does not expose a reset endpoint', async () => {
  const e = env(), staff = client(e); await staff.login('operator'); const captured = staff.cookie;
  assert.equal((await staff.request('/api/auth/logout', {})).status, 200);
  assert.equal((await staff.request('/api/state', undefined, { headers: { cookie: captured } })).status, 401);
  assert.equal((await staff.request('/api/reset', {})).status, 401);
});

test('bootstrap runs once and later missing secret never replaces users or reports', async () => {
  const e = env(), staff = client(e); await staff.login('operator');
  let state = await staff.state();
  await staff.request('/api/reports/draft', { payload: payload(state.today), revision: state.revision });
  e.ARZU_BOOTSTRAP_ACCOUNTS = '';
  const second = client(e); await second.login('operator'); state = await second.state();
  assert.equal(state.reports.length, 1); assert.equal(state.reports[0].status, 'draft');
});
test('server validates future dates, required fields, defects and immutable departments', async () => {
  const e = env(), staff = client(e); await staff.login('operator'); const state = await staff.state();
  for (const form of [payload('2999-01-01'), payload('1900-01-01'), payload(state.today, { output: 1, defects: 2, raw: 1 }), payload(state.today, { output: 1 }), { ...payload(state.today), dept: 'sales' }]) {
    assert.equal((await staff.request('/api/reports/submit', { payload: form, revision: state.revision })).status, 400);
  }
  assert.equal((await staff.state()).reports.length, 0);
});
test('attachment CAS rejects deleted metadata and commits neither report nor event', async () => {
  const e = env(), staff = client(e); await staff.login('operator');
  const form = new FormData(); form.set('file', new File(['bytes'], 'original.txt'));
  const file = await (await staff.request('/api/files', form)).json();
  const before = await readState(e), store = createStore(createData(before.today), before);
  store.submitReport({ ...payload(before.today), files: [file] }, before.users.find(user => user.id === 'worker'));
  assert.equal((await staff.request('/api/files/' + file.id, undefined, { method: 'DELETE' })).status, 200);
  await assert.rejects(commitState(e, before, store.get()), error => error.status === 409);
  const after = await readState(e);
  assert.equal(after.reports.length, 0); assert.equal(after.events.length, 0); assert.equal(after.revision, before.revision);
});
test('blank password preserves existing credential while changed login revokes old session', async () => {
  const e = env(), admin = client(e), staff = client(e); await admin.login('administrator'); await staff.login('operator');
  const state = await admin.state();
  let response = await admin.request('/api/users/credentials', { userId: 'worker', login: 'newoperator', password: '', revision: state.revision }); assert.equal(response.status, 200);
  assert.equal((await staff.request('/api/state')).status, 401);
  response = await staff.request('/api/auth/login', { login: 'newoperator', password: 'PrivateExample2026!' }); assert.equal(response.status, 200);
});

test('pepper is required server configuration, never returned or persisted in database', async () => {
  const e = env(), browser = client(e);
  delete e.ARZU_AUTH_PEPPER;
  assert.equal((await browser.request('/api/auth/login', { login: 'director', password: 'PrivateExample2026!' })).status, 503);
  assert.equal((await browser.request('/api/auth/session')).status, 503);
  e.ARZU_AUTH_PEPPER = pepper;
  await browser.login('director');
  assert.equal(JSON.stringify(await browser.state()).includes(pepper), false);
  assert.equal(JSON.stringify(await e.DB.prepare('SELECT * FROM users').all()).includes(pepper), false);
  const credential = await newCredential('PrivateExample2026!', pepper);
  assert.equal(await verifyPassword('PrivateExample2026!', credential, pepper + 'wrong'), false);
});

test('response filtering rejects a stale director profile after role or status changed', () => {
  const state = { users: [{ id: 'u', role: 'staff', dept: 'production', status: 'active' }], reports: [{ id: 'private', dept: 'finance' }], events: [], invoices: [] };
  assert.throws(() => visibleState(state, { id: 'u', role: 'director', dept: null, status: 'active' }), error => error.status === 401);
  state.users[0] = { id: 'u', role: 'director', dept: null, status: 'disabled' };
  assert.throws(() => visibleState(state, { id: 'u', role: 'director', dept: null, status: 'active' }), error => error.status === 401);
});


test('empty workspace has no invented targets or thresholds; explicit values and null persist', async () => {
  const e = env(), admin = client(e), director = client(e);
  await admin.login('administrator'); await director.login('director');
  let state = await director.state();
  assert.deepEqual(state.settings, { dailyPlan: null, defectLimit: null, stockMin: null, openingBalance: null });
  const data = createData(state.today);
  assert.equal(data.aggregate([], state.today, state.today, 'all', state.settings).series[0].plan, null);
  let response = await admin.request('/api/settings', { revision: state.revision, data: { dailyPlan: 5000, defectLimit: 1.5, stockMin: 2000, openingBalance: 100000 } });
  assert.equal(response.status, 200); state = (await response.json()).state;
  assert.deepEqual((await director.state()).settings, { dailyPlan: 5000, defectLimit: 1.5, stockMin: 2000, openingBalance: 100000 });
  assert.equal(data.aggregate([], state.today, state.today, 'all', state.settings).series[0].plan, 5000);
  response = await admin.request('/api/settings', { revision: state.revision, data: { dailyPlan: null, defectLimit: null, stockMin: null, openingBalance: null } });
  assert.equal(response.status, 200); state = (await response.json()).state;
  assert.deepEqual((await director.state()).settings, { dailyPlan: null, defectLimit: null, stockMin: null, openingBalance: null });
  response = await admin.request('/api/settings', { revision: state.revision, data: { dailyPlan: 0, defectLimit: 0, stockMin: 0 } });
  assert.equal(response.status, 200); state = (await response.json()).state;
  assert.deepEqual(state.settings, { dailyPlan: 0, defectLimit: 0, stockMin: 0, openingBalance: null });
  assert.equal((await admin.request('/api/settings', { revision: state.revision, data: { dailyPlan: -1 } })).status, 400);
  assert.equal((await admin.request('/api/settings', { revision: state.revision, data: { dailyPlan: 1.5 } })).status, 400);
  assert.equal((await admin.request('/api/settings', { revision: state.revision, data: { defectLimit: 101 } })).status, 400);
});


test('report baseVersion rejects an old form even after polling the latest workspace revision', async () => {
  const e = env(), phoneA = client(e), phoneB = client(e), director = client(e);
  await phoneA.login('operator'); await phoneB.login('operator'); await director.login('director');
  let state = await phoneA.state();
  let response = await phoneA.request('/api/reports/draft', { payload: payload(state.today), revision: state.revision });
  assert.equal(response.status, 200); let first = await response.json(); assert.equal(first.result.version, 1);
  const staleForm = { ...payload(state.today), id: first.result.id, baseVersion: first.result.version, values: { output: 999, defects: 0, raw: 5 } };
  state = await phoneB.state();
  response = await phoneB.request('/api/reports/draft', { payload: { ...payload(state.today), id: first.result.id, baseVersion: state.reports[0].version, values: { output: 120, defects: 2, raw: 45 } }, revision: state.revision });
  assert.equal(response.status, 200); let fresh = await response.json(); assert.equal(fresh.result.version, 2);
  const polled = await phoneA.state(); assert.equal(polled.revision, fresh.state.revision);
  response = await phoneA.request('/api/reports/draft', { payload: staleForm, revision: polled.revision }); assert.equal(response.status, 409);
  response = await phoneA.request('/api/reports/submit', { payload: staleForm, revision: polled.revision }); assert.equal(response.status, 409);
  state = await phoneB.state(); assert.equal(state.reports[0].values.output, 120); assert.equal(state.reports[0].version, 2); assert.equal(state.revision, polled.revision);
  const missing = payload(state.today); delete missing.baseVersion;
  assert.equal((await phoneA.request('/api/reports/draft', { payload: missing, revision: state.revision })).status, 400);
  response = await phoneB.request('/api/reports/submit', { payload: { ...payload(state.today), id: first.result.id, baseVersion: 2 }, revision: state.revision });
  fresh = await response.json(); assert.equal(response.status, 200); assert.equal(fresh.result.version, 3);
  response = await director.request('/api/reports/return', { reportId: first.result.id, reason: 'Нужна сверка', revision: fresh.state.revision });
  fresh = await response.json(); assert.equal(response.status, 200); assert.equal(fresh.result.version, 4);
  response = await phoneB.request('/api/reports/submit', { payload: { ...payload(state.today), id: first.result.id, baseVersion: 4, reason: 'Сверено' }, revision: fresh.state.revision });
  fresh = await response.json(); assert.equal(fresh.result.version, 5);
  response = await director.request('/api/reports/approve', { reportId: first.result.id, revision: fresh.state.revision });
  fresh = await response.json(); assert.equal(response.status, 200); assert.equal(fresh.result.version, 6);
});
test('warehouse no-operations requires known stock; measured zero and explicit corrections are preserved', async () => {
  const e = env(), warehouse = client(e), director = client(e); await warehouse.login('warehouse'); await director.login('director');
  let state = await warehouse.state();
  const yesterday = new Date(Date.parse(state.today + 'T00:00:00Z') - 86400000).toISOString().slice(0, 10);
  const form = { dept: 'warehouse', date: yesterday, noOperations: true, values: { received: 0, issued: 0 }, files: [], baseVersion: 0 };
  assert.equal((await warehouse.request('/api/reports/submit', { payload: form, revision: state.revision })).status, 400);
  assert.equal((await warehouse.state()).reports.length, 0);
  let response = await warehouse.request('/api/reports/submit', { payload: { ...form, values: { ...form.values, stock: 0 } }, revision: state.revision });
  assert.equal(response.status, 200); let result = await response.json(); assert.equal(result.result.values.stock, 0);
  response = await director.request('/api/reports/approve', { reportId: result.result.id, revision: result.state.revision }); result = await response.json(); assert.equal(response.status, 200);
  response = await warehouse.request('/api/reports/draft', { payload: { ...form, date: state.today }, revision: result.state.revision }); result = await response.json(); assert.equal(response.status, 200); assert.equal(result.result.values.stock, 0);
  response = await warehouse.request('/api/reports/submit', { payload: { ...form, date: state.today, id: result.result.id, baseVersion: result.result.version, values: { stock: 13, received: 0, issued: 0 } }, revision: result.state.revision }); result = await response.json(); assert.equal(response.status, 200); assert.equal(result.result.values.stock, 13);
});

test('director can set and clear the daily production plan; shared summary and audit use the saved value', async () => {
  const e = env(), director = client(e), admin = client(e);
  await director.login('director'); await admin.login('administrator');
  let state = await director.state(); const revision = state.revision;
  let response = await director.request('/api/settings', { data: { dailyPlan: 7500 }, revision });
  assert.equal(response.status, 200); state = (await response.json()).state;
  assert.equal(state.revision, revision + 1); assert.equal(state.settings.dailyPlan, 7500);
  assert.equal((await admin.state()).settings.dailyPlan, 7500);
  assert.equal(createData(state.today).aggregate([], state.today, state.today, 'production', state.settings).series[0].plan, 7500);
  const event = state.events.find(entry => entry.type === 'settings');
  assert.equal(event.actorId, 'director'); assert.equal(event.before.dailyPlan, null); assert.equal(event.after.dailyPlan, 7500);
  response = await director.request('/api/settings', { data: { dailyPlan: null }, revision: state.revision });
  assert.equal(response.status, 200); state = (await response.json()).state;
  assert.equal(state.settings.dailyPlan, null);
  response = await director.request('/api/settings', { data: { dailyPlan: 0 }, revision: state.revision });
  assert.equal(response.status, 200); state = (await response.json()).state; assert.equal(state.settings.dailyPlan, 0);
});

test('director settings payload rejects every field beyond dailyPlan without mutating revision or thresholds', async () => {
  const e = env(), director = client(e), admin = client(e);
  await director.login('director'); await admin.login('administrator');
  let state = await admin.state();
  const configured = { dailyPlan: 500, defectLimit: 1.5, stockMin: 300, openingBalance: 1000 };
  const response = await admin.request('/api/settings', { data: configured, revision: state.revision }); assert.equal(response.status, 200);
  state = (await response.json()).state;
  for (const data of [{ defectLimit: 1.5 }, { stockMin: 300 }, { openingBalance: 1000 }, { dailyPlan: 700, stockMin: 300 }, { dailyPlan: 700, unrelated: null }]) {
    const rejected = await director.request('/api/settings', { data, revision: state.revision });
    assert.equal(rejected.status, 403, 'Even unchanged forbidden values cannot be sent by a director');
    const unchanged = await director.state(); assert.equal(unchanged.revision, state.revision); assert.deepEqual(unchanged.settings, configured); assert.equal(unchanged.events.length, state.events.length);
  }
  const core = createStore(createData(state.today), state), actor = state.users.find(user => user.id === 'director');
  assert.throws(() => core.updateSettings({ dailyPlan: 700, defectLimit: 1.5 }, actor), /только план/);
  assert.equal(core.get().settings.dailyPlan, 500, 'The pure workflow layer also enforces the allowlist');
});

test('staff cannot edit any settings and invalid director plan values leave the saved plan unchanged', async () => {
  const e = env(), staff = client(e), director = client(e);
  await staff.login('operator'); await director.login('director');
  let state = await director.state();
  const response = await director.request('/api/settings', { data: { dailyPlan: 500 }, revision: state.revision }); assert.equal(response.status, 200);
  state = (await response.json()).state;
  for (const data of [{ dailyPlan: 300 }, { dailyPlan: null }, { defectLimit: null }, { stockMin: 0 }, { openingBalance: null }]) {
    assert.equal((await staff.request('/api/settings', { data, revision: state.revision })).status, 403);
  }
  for (const dailyPlan of [-1, 1.5, '500', 1000000000001]) {
    assert.equal((await director.request('/api/settings', { data: { dailyPlan }, revision: state.revision })).status, 400);
  }
  const unchanged = await director.state();
  assert.equal(unchanged.revision, state.revision); assert.equal(unchanged.settings.dailyPlan, 500); assert.equal(unchanged.events.length, state.events.length);
  assert.equal((await director.request('/api/settings', { data: { dailyPlan: 900 }, revision: state.revision - 1 })).status, 409, 'Captured form revisions still prevent stale plan writes');
});
