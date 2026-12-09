const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { transformSync } = require('esbuild');

// Exercise the real JSX event bindings with isolated hooks and IPC. No keyboard
// events, microphone activation or changes to the user's configuration occur.
function panel(shortcut = 'Ctrl+U') {
  const calls = [];
  const timers = new Map();
  let timerId = 0;
  const react = {
    createElement: (type, props, ...children) => ({ type, props: props || {}, children }),
    useState: (initial) => [initial, () => {}],
    useRef: (initial) => ({ current: initial }),
    useEffect: () => {}
  };
  const source = fs.readFileSync(path.join(__dirname, '../src/main.jsx'), 'utf8');
  const code = transformSync(source + `
    useConfig = () => [{ ...previewConfig,
      voiceModes: { activeId: 'lightning', options: {
        lightning: { label: '豆包', shortcut: testShortcut }
      } }
    }, () => {}];
    globalThis.testPanel = FloatingPanel();
  `, { loader: 'jsx', format: 'cjs' }).code;
  const context = vm.createContext({
    testShortcut: shortcut,
    URLSearchParams,
    document: { getElementById: () => ({}) },
    window: {
      location: { search: '' },
      setTimeout: (callback, ms) => { const id = ++timerId; timers.set(id, { callback, ms }); return id; },
      clearTimeout: (id) => timers.delete(id),
      requestAnimationFrame: (callback) => callback(),
      vibeShortcut: {
        sendShortcut: async (...args) => { calls.push(args); return { ok: true }; },
        setSideActionsOpen: async () => ({ ok: true })
      }
    },
    require: (name) => {
      if (name === 'react') return react;
      if (name === 'react-dom/client') return { createRoot: () => ({ render() {} }) };
      return {};
    }
  });
  vm.runInContext(code, context);
  function find(node) {
    if (!node || typeof node !== 'object') return null;
    if (node.type === 'button' && node.props.title?.startsWith('语音 ·')) return node.props;
    for (const child of [node.children || []].flat(Infinity)) { const found = find(child); if (found) return found; }
    return null;
  }
  return { button: find(context.testPanel), calls, timers };
}

function pointer(capture = () => {}) {
  return { button: 0, pointerId: 1, preventDefault() {}, stopPropagation() {}, currentTarget: { setPointerCapture: capture } };
}

test('click-only activation sends the current voice shortcut once', () => {
  for (const shortcut of ['Ctrl+U', 'Ctrl+I']) {
    const p = panel(shortcut);
    p.button.onClick?.({ detail: 0 });
    assert.equal(p.calls.length, 1);
    assert.equal(p.calls[0][0], shortcut);
    assert.equal(p.calls[0][1].kind, 'voice');
  }
});

test('pointer release, lost capture and click do not send duplicate shortcuts', async () => {
  const p = panel();
  p.button.onPointerDown(pointer());
  await p.button.onPointerUp(pointer());
  await p.button.onLostPointerCapture(pointer());
  p.button.onClick?.({ detail: 1 });
  assert.equal(p.calls.length, 1);
});

test('long press opens the mode selector without triggering voice on release', async () => {
  const p = panel();
  p.button.onPointerDown(pointer());
  [...p.timers.values()].find((timer) => timer.ms === 380).callback();
  await p.button.onPointerUp(pointer());
  await p.button.onLostPointerCapture(pointer());
  p.button.onClick?.({ detail: 1 });
  assert.equal(p.calls.length, 0);
  p.button.onPointerDown(pointer());
  await p.button.onPointerUp(pointer());
  p.button.onClick?.({ detail: 1 });
  assert.equal(p.calls.length, 1);
});

test('cancelled pointer gestures do not trigger voice', async () => {
  const p = panel();
  p.button.onPointerDown(pointer());
  await p.button.onPointerCancel(pointer());
  p.button.onClick?.({ detail: 1 });
  assert.equal(p.calls.length, 0);
});

test('unavailable pointer capture cannot disable a normal click', async () => {
  const p = panel();
  p.button.onPointerDown(pointer(() => { throw new Error('Invalid pointer id'); }));
  await p.button.onPointerUp(pointer());
  p.button.onClick?.({ detail: 1 });
  assert.equal(p.calls.length, 1);
});
