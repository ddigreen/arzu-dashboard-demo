/* eslint-disable @typescript-eslint/no-require-imports -- Node executes the browser controller in isolation. */
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function fixture({reduced = false, supported = true, section = false} = {}) {
  const listeners = {}, preferenceListeners = {}, commits = [];
  const preference = {matches: reduced, addEventListener: (name, fn) => { preferenceListeners[name] = fn; }};
  function stage(height) {
    const node = {
      height, style: {}, dataset: {}, inert: false, attrs: {}, animations: [], painted: null,
      setAttribute(name, value) { this.attrs[name] = value; },
      removeAttribute(name) { delete this.attrs[name]; },
      getBoundingClientRect() { return {height: this.painted?.height || Number.parseFloat(this.style.height) || this.height}; },
      querySelector(selector) {
        if (selector !== (section ? ".section-content" : ".department-content")) return null;
        return {getBoundingClientRect: () => ({height: this.height})};
      },
    };
    if (supported) node.animate = (frames, options) => {
      let resolve, reject;
      const animation = {
        frames, options, cancelled: false,
        finished: new Promise((yes, no) => { resolve = yes; reject = no; }),
        finish() { resolve(); },
        cancel() { this.cancelled = true; reject(new Error('cancelled')); },
      };
      node.animations.push(animation);
      return animation;
    };
    return node;
  }
  const original = stage(900);
  let visible = original;
  const window = {
    matchMedia: () => preference,
    getComputedStyle: node => ({opacity: node.painted?.opacity || '1'}),
    addEventListener: (name, fn) => { listeners[name] = fn; },
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'public/dashboard/view-motion.js'), 'utf8'), {window});
  const controller = window.ARZUViewMotion.create({
    stage: () => visible,
    ...(section ? {content: node => node?.querySelector(".section-content")} : {}),
  });
  return {
    controller, original, commits, preference,
    get visible() { return visible; },
    commit(name, height = 400) { return () => { commits.push(name); visible = stage(height); }; },
    async exit() { visible.animations[0].finish(); await new Promise(setImmediate); },
    async enter() { visible.animations.forEach(animation => animation.finish()); await new Promise(setImmediate); },
    resize: () => listeners.resize(),
    reduce() { preference.matches = true; preferenceListeners.change(); },
  };
}

test('old data stays until fade-out finishes, then new data fades in while height interpolates', async () => {
  const f = fixture();
  const transition = f.controller.change(f.commit('warehouse', 420));
  assert.deepEqual(f.commits, []);
  assert.equal(f.visible, f.original);
  assert.equal(f.original.inert, true, 'outgoing chart cannot open stale records');
  assert.equal(f.original.dataset.motionPhase, 'leaving');
  assert.equal(f.original.animations[0].frames[1].opacity, 0);
  await f.exit();
  assert.deepEqual(f.commits, ['warehouse']);
  assert.equal(f.original.inert, false);
  assert.equal(f.visible.dataset.motionPhase, 'entering');
  assert.equal(f.visible.style.height, '900px', 'new view initially reserves the old layout height');
  assert.equal(f.visible.animations[0].frames[0].opacity, 0);
  assert.equal(f.visible.animations[1].frames[1].height, '420px');
  await f.enter(); await transition;
  assert.equal(f.visible.style.height, '');
  assert.equal(f.visible.style.opacity, '');
  assert.equal(f.visible.inert, false);
  assert.equal(f.visible.attrs['aria-busy'], undefined);
  assert.equal(f.visible.dataset.motionPhase, undefined);
  assert.equal(f.controller.active, false);
});

test('rapid department selections during exit commit only the latest choice', async () => {
  const f = fixture();
  const transition = f.controller.change(f.commit('production'));
  void f.controller.change(f.commit('sales'));
  void f.controller.change(f.commit('finance'));
  assert.equal(f.original.animations.length, 1, 'do not restart the outgoing fade on every selection');
  await f.exit();
  assert.deepEqual(f.commits, ['finance']);
  await f.enter(); await transition;
});

test('a new choice during entry starts from the currently painted opacity and height', async () => {
  const f = fixture();
  const first = f.controller.change(f.commit('sales'));
  await f.exit();
  const interrupted = f.visible;
  interrupted.painted = {opacity: '0.45', height: 710};
  const second = f.controller.change(f.commit('production', 600));
  assert.equal(interrupted.animations[2].frames[0].opacity, '0.45');
  assert.equal(interrupted.style.height, '710px');
  await first;
  interrupted.animations[2].finish(); await new Promise(setImmediate);
  assert.deepEqual(f.commits, ['sales', 'production']);
  assert.equal(f.visible.animations[1].frames[0].height, '710px');
  await f.enter(); await second;
});

test('navigation or session cancellation cannot commit a late department render', async () => {
  const f = fixture();
  const transition = f.controller.change(f.commit('finance'));
  f.controller.cancel();
  f.original.animations[0].finish(); await transition;
  assert.deepEqual(f.commits, []);
  assert.equal(f.controller.active, false);
  assert.equal(f.original.inert, false);
  assert.equal(f.original.style.height, '');
});

test('cancelled incoming animations cannot clear presentation state of a newer transition', async () => {
  const f = fixture();
  const first = f.controller.change(f.commit('sales')); await f.exit();
  const second = f.controller.change(f.commit('finance'));
  await first;
  assert.equal(f.controller.active, true);
  assert.equal(f.visible.dataset.motionPhase, 'leaving');
  f.controller.cancel(); await second;
});

test('reduced motion and missing Web Animations render immediately without locking content', async () => {
  for (const options of [{reduced: true}, {supported: false}]) {
    const f = fixture(options);
    await f.controller.change(f.commit('production'));
    assert.deepEqual(f.commits, ['production']);
    assert.equal(f.controller.active, false);
    assert.equal(f.original.inert, false);
    assert.equal(f.original.animations.length, 0);
  }
});

test('viewport resize settles the latest choice without leaving stale fixed heights', async () => {
  const f = fixture();
  const transition = f.controller.change(f.commit('sales'));
  void f.controller.change(f.commit('finance'));
  f.resize(); await transition;
  assert.deepEqual(f.commits, ['finance']);
  assert.equal(f.controller.active, false);
  assert.equal(f.original.style.height, '');
  assert.equal(f.visible.style.height, undefined);
});

test('enabling reduced motion during entry releases layout and focusable controls immediately', async () => {
  const f = fixture();
  const transition = f.controller.change(f.commit('production'));
  await f.exit(); f.reduce(); await transition;
  assert.deepEqual(f.commits, ['production']);
  assert.equal(f.controller.active, false);
  assert.equal(f.visible.style.height, '');
  assert.equal(f.visible.inert, false);
});

test('section navigation uses its own content boundary and restores natural height', async () => {
  const f = fixture({section: true});
  const transition = f.controller.change(f.commit('reports', 650));
  await f.exit();
  assert.deepEqual(f.commits, ['reports']);
  assert.equal(f.visible.animations[1].frames[1].height, '650px');
  await f.enter(); await transition;
  assert.equal(f.visible.inert, false);
  assert.equal(f.visible.style.height, '');
});

test('a rejected stale navigation commit stops before locking or animating incoming content', async () => {
  const f = fixture({section: true});
  const transition = f.controller.change(() => false);
  await f.exit(); await transition;
  assert.equal(f.controller.active, false);
  assert.equal(f.original.inert, false);
  assert.equal(f.original.animations.length, 1);
  assert.equal(f.original.style.height, '');
});
