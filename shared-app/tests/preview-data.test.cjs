/* eslint-disable @typescript-eslint/no-require-imports -- Verify synthetic display data without a server. */
const {test} = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
function fixture() {
  const saved = new Map(), window = {localStorage: {getItem: key => saved.get(key), setItem: (key,value) => saved.set(key,value)}};
  for (const file of ['preview-data.js','data.js']) vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../public/dashboard',file),'utf8'),{window});
  return {preview:window.ARZUPreview, data:window.ARZUData, saved};
}
test('preview is reversible and stores only a display preference, never reports', () => {
  const {preview,saved} = fixture(); assert.equal(preview.read(),true);
  preview.write(false); assert.equal(preview.read(),false);
  assert.deepEqual([...saved.values()],['off']);
  preview.write(true); assert.equal(preview.read(),true);
});
test('synthetic reports have unique dates/departments, valid values and explicit test provenance', () => {
  const {preview}=fixture(), rows=preview.reports('2026-10-27');
  assert.equal(rows.length,248); assert.equal(new Set(rows.map(r=>r.id)).size,248);
  assert.equal(rows.at(-1).date,'2026-10-27');
  assert.ok(rows.every(r=>r.demo && r.id.startsWith('preview-') && r.comment.includes('Синтетическая')));
  assert.ok(rows.every(r=>Object.values(r.values).every(v=>Number.isFinite(v)&&v>=0)));
  assert.ok(rows.filter(r=>r.dept==='production').every(r=>r.values.defects<=r.values.output));
  assert.ok(rows.filter(r=>r.dept==='finance').every(r=>r.values.opex<=r.values.payments));
  assert.ok(Object.isFrozen(rows)); assert.ok(Object.isFrozen(rows[0].values));
});
test('preview aggregates use real shared formulas and reconcile with source records', () => {
  const {preview,data}=fixture(), rows=preview.reports('2026-10-27');
  const a=data.aggregate(rows,'2026-10-01','2026-10-27','all',preview.settings);
  const selected=rows.filter(r=>r.date>='2026-10-01');
  assert.equal(a.coverage,100); assert.equal(a.approvedCount,108);
  assert.equal(a.revenue,selected.filter(r=>r.dept==='sales').reduce((sum,r)=>sum+r.values.revenue,0));
  assert.equal(a.receipts,selected.filter(r=>r.dept==='finance').reduce((sum,r)=>sum+r.values.receipts,0));
  assert.equal(a.output,selected.filter(r=>r.dept==='production').reduce((sum,r)=>sum+r.values.output,0));
  assert.equal(a.stock,rows.filter(r=>r.dept==='warehouse').at(-1).values.stock);
  assert.equal(a.balance,null,'do not invent a cash-balance accounting method');
  assert.ok(a.series.every(day=>day.hasSales&&day.hasProduction&&day.hasFinance));
});
