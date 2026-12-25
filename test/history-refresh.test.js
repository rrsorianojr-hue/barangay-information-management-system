const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const source = require('node:fs').readFileSync(require.resolve('../public/js/history-refresh.js'), 'utf8');
function page() {
  const listeners = {};
  let count = 0;
  const listen = (key, fn) => { listeners[key] = fn; };
  const window = { addEventListener: listen, location: { reload() { count++; } } };
  const document = { addEventListener: listen, visibilityState: 'visible' };
  const navigator = { onLine: true };
  vm.runInNewContext(source, { window, document, navigator, queueMicrotask });
  return { listeners, document, navigator, count: () => count };
}
test('fresh loads do not loop, restored pages reload once', () => {
  const p = page();
  p.listeners.pageshow({ persisted: false });
  assert.equal(p.count(), 0);
  p.listeners.pageshow({ persisted: true });
  p.listeners.online();
  assert.equal(p.count(), 1);
});
test('wait until online and visible', () => {
  const p = page();
  p.navigator.onLine = false;
  p.listeners.pageshow({ persisted: true });
  assert.equal(p.count(), 0);
  p.document.visibilityState = 'hidden';
  p.navigator.onLine = true;
  p.listeners.online();
  assert.equal(p.count(), 0);
  p.document.visibilityState = 'visible';
  p.listeners.visibilitychange();
  assert.equal(p.count(), 1);
});
for (const state of ['draft', 'cancelled', 'submitted', 'another draft']) {
  test(state, async () => {
    const p = page();
    const form = { method: 'post', isConnected: true };
    p.listeners.input({ isTrusted: true, target: { form } });
    if (state === 'another draft') p.listeners.change({ isTrusted: true, target: { form: {...form} } });
    if (state !== 'draft') p.listeners.submit({ target: form, defaultPrevented: state === 'cancelled' });
    await Promise.resolve();
    p.listeners.pageshow({ persisted: true });
    assert.equal(p.count(), state === 'submitted' ? 1 : 0);
  });
}
