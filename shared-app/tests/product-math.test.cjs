const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const context = vm.createContext({window:{}});
vm.runInContext(fs.readFileSync(new URL('../public/dashboard/product-math.js', 'file://' + __filename), 'utf8'), context);
const P = context.window.ARZUProductMath;

test('counted packaging converts to base pieces and kilograms exactly', () => {
  const pack = {inputUnit:'кор.', piecesPerUnit:20, gramsPerPiece:300};
  assert.equal(P.calculate(5, pack).baseUnits, 100);
  assert.equal(P.calculate(5, pack).massMg, 30000000);
  const small = {inputUnit:'шт.', piecesPerUnit:1, gramsPerPiece:0.125};
  assert.equal(P.calculate(8, small).massMg, 1000);
  assert.equal(P.calculate(5, {...pack, gramsPerPiece:null}).massMg, null);
  assert.equal(P.calculate(0, {...pack, gramsPerPiece:null}).massMg, 0);
  assert.equal(P.gramsFrom(.333333, 'kg'),333.333);
  assert.equal(P.gramsFrom(.3, 'kg'),300);
  assert.equal(P.gramsFrom(0.001, 'g'),0.001);
  assert.throws(()=>P.gramsFrom(.3333333,'kg'),/точной/);
  assert.throws(() => P.packaging({...pack, piecesPerUnit:0}), /целым/);
  assert.throws(() => P.packaging({...pack, gramsPerPiece:0}), /больше нуля/);
  assert.throws(() => P.packaging({...pack, gramsPerPiece:0.1234}), /знаков/);
  assert.throws(() => P.calculate(.5, pack), /целое/);
  assert.throws(() => P.calculate(1e12, pack), /количество/);
  assert.throws(() => P.calculate(1e12, {...pack,piecesPerUnit:1}), /масса/);
});

test('renderer shows normalized pieces and known weight separately, with no fabricated legacy weight', () => {
  vm.runInContext(fs.readFileSync(new URL('../public/dashboard/operations-view.js', 'file://' + __filename), 'utf8'), context);
  const O = context.window.ARZUOperationsView;
  const source = [{
    id:'r',date:'2026-11-06',dept:'production',status:'approved',values:{output:100},
    details:{products:[{id:'line',itemId:'item',name:'Жайма',code:'',quantity:5,unit:'кор.',
      package:{inputUnit:'кор.',piecesPerUnit:20,gramsPerPiece:300}}]},
  }];
  const html=O.productSummary(source,['production']);
  assert.match(html,/>100</);
  assert.match(html,/30 кг/);
  const legacy = [{id:'old',date:'2026-11-06',dept:'production',status:'approved',values:{output:100}}];
  assert.match(O.massOverview(legacy,['production']),/>— <small>кг/);
  assert.match(O.dailySummary(legacy,['2026-11-06'],['production']),/масса неизвестна/);
  assert.equal(O.catalogTable([{id:'i',name:'Название',kind:'finished',status:'active',unit:'ед.'}],'finished','','all',false).includes('data-action="catalog-edit"'),false);
});

test('weight summaries preserve unknown legacy mass, explicit zero and report approval', () => {
  const report = (status, values, products) => ({dept:'production',status,values, ...(products ? {details:{products}} : {})});
  const known = {id:'a',quantity:100,unit:'уп.',package:{inputUnit:'уп.',piecesPerUnit:1,gramsPerPiece:300}};
  let total = P.summarizeReports([
    report('approved',{output:100},[known]), report('approved',{output:80}),
    report('submitted',{output:100},[known]),
  ],'production');
  assert.equal(total.baseUnits,180);
  assert.equal(total.kg,30);
  assert.equal(total.completeMass,false);
  assert.equal(total.knownLines,1); assert.equal(total.totalLines,2);
  assert.equal(P.summarizeReports([report('approved',{output:80})],'production').kg,null);
  total=P.summarizeReports([report('approved',{output:0})],'production');
  assert.equal(total.kg,0); assert.equal(total.completeMass,true);
  assert.equal(P.summarizeReports([],'production').kg,null);
});
