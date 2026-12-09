const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');

function loadMain(fileSystem, env = process.env) {
  const filename = path.resolve(__dirname, '../electron/main.js');
  const mainRequire = createRequire(filename);
  const context = vm.createContext({
    require: (name) => name === 'electron' ? {} : (name === 'fs' && fileSystem ? fileSystem : mainRequire(name)),
    process: { ...process, env }, Buffer, setTimeout, clearTimeout
  });
  // Load the real routing/config functions without starting an Electron instance.
  const source = fs.readFileSync(filename, 'utf8').split('const gotSingleInstanceLock =')[0];
  vm.runInContext(source, context, { filename });
  return context;
}

test('a saved Doubao Ctrl+U mode uses the adapter because injected keys are ignored', async () => {
  const main = loadMain();
  const config = main.mergeConfig({
    schemaVersion: 11,
    buttons: [{ id: 'voice', shortcut: 'Ctrl+I' }],
    voiceModes: {
      activeId: 'lightning',
      options: { lightning: { label: '豆包', shortcut: 'Ctrl+U' } }
    }
  });
  assert.equal(config.buttons.find((button) => button.id === 'voice').shortcut, 'Ctrl+U');
  main.findDoubaoRpcPath = () => 'test-rpc.dll';
  const calls = [];
  main.sendInputActions = async (actions) => { calls.push(actions); return { ok: true }; };
  main.sendNativeShortcut = () => assert.fail('Doubao ignores injected voice hotkeys');
  const active = config.voiceModes.options[config.voiceModes.activeId];
  assert.equal((await main.sendShortcut(active.shortcut, { kind: 'voice', label: active.label })).ok, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0].type, 'doubaoVoice');
  assert.equal(calls[0][0].rpcPath, 'test-rpc.dll');
});

test('other providers use the configured Ctrl+I without a Doubao DLL', async () => {
  const main = loadMain();
  main.findDoubaoRpcPath = () => assert.fail('Custom shortcuts do not need a Doubao DLL');
  const calls = [];
  main.sendNativeShortcut = async (shortcut) => { calls.push(shortcut); return { ok: true }; };
  for (const label of ['微信输入法', '闪电说']) {
    assert.equal((await main.sendShortcut('Ctrl+I', { kind: 'voice', label })).ok, true);
  }
  assert.deepEqual(calls, ['Ctrl+I', 'Ctrl+I']);
});

test('WeChat and ordinary Ctrl+U buttons still use native key injection', async () => {
  const main = loadMain();
  const calls = [];
  main.sendNativeShortcut = async (shortcut) => { calls.push(shortcut); return { ok: true }; };
  main.sendInputActions = () => assert.fail('other providers must not invoke Doubao');
  await main.sendShortcut('Ctrl+U', { kind: 'voice', label: '微信输入法' });
  await main.sendShortcut('Ctrl+U');
  assert.deepEqual(calls, ['Ctrl+U', 'Ctrl+U']);
});

test('missing Doubao installation reports failure instead of silently injecting keys', async () => {
  const main = loadMain();
  main.findDoubaoRpcPath = () => '';
  main.sendNativeShortcut = () => assert.fail('do not silently send the voice chord to the editor');
  for (const shortcut of ['Ctrl+Win', 'Ctrl+U', 'Ctrl+I']) {
    const result = await main.sendShortcut(shortcut, { kind: 'voice', label: '豆包' });
    assert.equal(result.ok, false);
    assert.match(result.error, /not found/);
  }
});

test('versioned Doubao library takes precedence over the stale installation-root DLL', () => {
  const root = path.resolve('fixture-program-files');
  const versions = path.join(root, 'DoubaoIME', 'versions');
  const files = new Set([versions, path.join(root, 'DoubaoIME', 'rpc.dll'),
    path.join(versions, 'v0.9.2.7', 'rpc.dll'), path.join(versions, 'v0.9.10.0', 'rpc.dll')]);
  const main = loadMain({ existsSync: (file) => files.has(file), readdirSync: () => ['v0.9.2.7', 'v0.9.10.0', 'v0.10.0.0', 'download'] }, { ProgramFiles: root });
  assert.equal(main.findDoubaoRpcPath(), path.join(versions, 'v0.9.10.0', 'rpc.dll'));
  files.delete(path.join(versions, 'v0.9.2.7', 'rpc.dll'));
  files.delete(path.join(versions, 'v0.9.10.0', 'rpc.dll'));
  assert.equal(main.findDoubaoRpcPath(), path.join(root, 'DoubaoIME', 'rpc.dll'));
});

test('adapter errors remain failures and never fall back to ignored keys', async () => {
  const main = loadMain();
  main.findDoubaoRpcPath = () => 'test-rpc.dll';
  main.sendInputActions = async () => ({ ok: false, error: 'service unavailable' });
  main.sendNativeShortcut = () => assert.fail('must not report false success by injecting keys');
  const result = await main.sendShortcut('Ctrl+I', { kind: 'voice', label: '豆包' });
  assert.equal(result.ok, false);
  assert.equal(result.error, 'service unavailable');
  assert.equal(result.route, 'doubao-rpc');
});
