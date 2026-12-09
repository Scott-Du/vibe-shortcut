const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { EventEmitter } = require('node:events');
const { createRequire } = require('node:module');
const test = require('node:test');

function displayFixture() {
  const file = path.resolve(__dirname, '../electron/main.js');
  const localRequire = createRequire(file);
  const queries = [], writes = [], timers = new Set();
  const screen = new EventEmitter();
  const primary = { nativeOrigin: { x: 0, y: 0 } };
  const secondary = { nativeOrigin: { x: -2504, y: 0 } };
  screen.getCursorScreenPoint = () => ({ x: 500, y: 50 });
  screen.getDisplayNearestPoint = () => primary;
  screen.getDisplayMatching = bounds => bounds.x + bounds.width / 2 < 0 ? secondary : primary;
  const states = [
    { adapterName: 'Physical display', deviceName: 'primary', width: 1200, height: 1920, orientation: 3 },
    { adapterName: 'GameViewer Virtual Display Adapter', deviceName: 'secondary', width: 2504, height: 2312, orientation: 0 }
  ].map(state => ({ ...state, ok: true, connected: true, monitorKey: state.deviceName, scale: 300 }));
  let configText;
  let connection;
  const driver = localRequire('./virtual-display');
  const devices = {
    ...driver,
    async getVirtualDisplayStatus(adapter) { queries.push(adapter); return states[1]; },
    async getCurrentScreenStatus(point) { return states[point.x < 0 ? 1 : 0]; },
    async applyDisplayProfile(profile, status, originalScale) {
      writes.push({ profile, deviceName: status.deviceName, originalScale });
      if (profile.scalePercent > 300) return { ok: false, step: 'scale-validate', error: 'Unsupported percentage' };
      if (originalScale) status.scale = profile.scalePercent ?? (profile.compactScale ? 175 : originalScale);
      const orientation = driver.displayOrientations.indexOf(profile.orientation);
      return { ...status, width: orientation % 2 ? profile.height : profile.width,
        height: orientation % 2 ? profile.width : profile.height, orientation, changed: true };
    }
  };
  const modules = {
    electron: { app: {getPath: () => '.'}, screen },
    fs: { mkdirSync() {}, writeFileSync(_path, contents) { configText = contents; } },
    './virtual-display': devices,
    './gameviewer-session': { GameViewerSessionWatcher: class {
      constructor({ onSessionChanged }) { connection = onSessionChanged; }
      start() { return this; }
    } }
  };
  const context = vm.createContext({
    require: name => modules[name] || localRequire(name), process, Buffer,
    setTimeout(callback) { timers.add(callback); return callback; }, clearTimeout: callback => timers.delete(callback)
  });
  const run = source => vm.runInContext(source, context);
  run(fs.readFileSync(file, 'utf8').split('const gotSingleInstanceLock =')[0]);
  run("config = mergeConfig({ schemaVersion: 11, remoteAutomation: { refreshVirtualDisplayScale: true, resetFloatingWindow: false } })");
  async function drain() {
    while (timers.size) {
      const batch = [...timers];
      timers.clear();
      for (const callback of batch) await callback();
    }
  }
  function placeRailOnSecondary() {
    run(`floatingWindow = { isDestroyed: () => false, webContents: {send() {}},
      getBounds: () => ({ x: -120, y: 32, width: 1600, height: 800 }) };
      floatingPlacement = { rail: { x: 0, y: 10, width: 40, height: 180 } };`);
  }
  return { run, writes, queries, states, screen, drain, placeRailOnSecondary, connect: flag => connection({connected: flag}), saved: () => JSON.parse(configText) };
}

test('startup, UU sessions, monitor changes and saving presets never write a display mode', async () => {
  const f = displayFixture();
  f.run('registerGameViewerSessionAutomation(); registerVirtualDisplayConnectionEvents()');
  await f.drain();
  f.connect(false);
  await f.drain();
  f.connect(true);
  for (const event of ['display-added', 'display-removed', 'display-metrics-changed']) {
    f.screen.emit(event);
    await f.drain();
  }
  f.run("saveConfig({ ...config, displayPresets: [{id:'mine',width:1920,height:1080,orientation:'portrait',target:'virtual-display-driver'}] })");
  assert(f.queries.length > 0);
  assert.equal(f.writes.length, 0);
  assert.equal(f.saved().displayPresets[0].width, 1920);
  assert.equal(f.saved().remoteAutomation.refreshVirtualDisplayScale, undefined);
});

test('manual commands and portable tray presets follow the floating rail across displays', async () => {
  const f = displayFixture();
  const manual = await f.run("applyManualDisplay({width:1920,height:1080,orientation:'current'})");
  assert.equal(manual.ok, true);
  assert.equal(f.writes[0].deviceName, 'primary');
  assert.equal(f.writes[0].profile.orientation, 'portrait-flipped');
  assert.deepEqual([manual.width, manual.height], [1080, 1920]);
  f.run("saveConfig({ ...config, displayPresets: [{ id:'mine', label:'旧预设', target:'gameviewer-virtual', orientation:'portrait' }] })");
  assert.equal(f.saved().displayPresets[0].target, undefined);
  await f.run("applyDisplayPresetFromTray(config.displayPresets[0])");
  assert.equal(f.writes[1].deviceName, 'primary');
  f.placeRailOnSecondary();
  const tray = await f.run("applyDisplayPresetFromTray(config.displayPresets[0])");
  assert.equal(tray.ok, true);
  assert.equal(f.writes[2].deviceName, 'secondary');
  assert.equal(f.writes[2].profile.width, 2504);
  assert.equal(f.saved().virtualDisplay.lastPresetId, 'mine');
  f.states[1].connected = false;
  assert.equal((await f.run("applyManualDisplay({width:1920,height:1080,orientation:'current'})")).ok, false);
  assert.equal(f.writes.length, 3);
  assert.equal(f.saved().virtualDisplay.lastPresetId, 'mine');
});

test('Fold presets migrate once, remembering the last successful preset and preserving personal choices', () => {
  const f = displayFixture();
  const config = f.run(`mergeConfig({schemaVersion:12, virtualDisplay:{lastPresetId:'preset-2'},
    displayPresets:[
      {id:'preset-1',label:'设置',orientation:'portrait',width:2504,height:2312},
      {id:'preset-2',label:'设置二',orientation:'landscape'},
      {id:'work',label:'出差',orientation:'portrait',width:1878,height:1734}
    ]})`);
  assert.deepEqual(Array.from(config.displayPresets, p => [p.label, p.width, p.height, p.orientation]), [
    ['外屏纵向', 2528, 1120, 'portrait'], ['内屏纵向', 2504, 2312, 'portrait'],
    ['内屏横向', 2504, 2312, 'landscape'], ['出差', 1878, 1734, 'portrait']
  ]);
  assert.equal(config.virtualDisplay.lastPresetId, 'fold-inner-landscape');
  const custom = f.run(`mergeConfig({schemaVersion:12, virtualDisplay:{lastPresetId:'preset-1'},
    displayPresets:[{id:'preset-1',label:'阅读',orientation:'portrait',width:1252,height:1156}]})`);
  assert.equal(custom.virtualDisplay.lastPresetId, 'preset-1');
  assert.equal(custom.displayPresets.find(p => p.id === 'preset-1').width, 1252);
  assert.equal(f.run('mergeConfig({}).virtualDisplay.lastPresetId'), 'fold-inner-portrait');
  const updated = f.run(`mergeConfig({schemaVersion:13, virtualDisplay:{lastPresetId:'removed'},
    displayPresets:[{id:'work',label:'阅读',orientation:'portrait'}]})`);
  assert.equal(updated.displayPresets.length, 1);
  assert.equal(updated.virtualDisplay.lastPresetId, 'work');
});

test('a manual resolution survives re-opening and is superseded only by a successfully applied preset', async () => {
  const f = displayFixture();
  await f.run("applyManualDisplay({width:1896,height:840,orientation:'current'})");
  assert.deepEqual(f.saved().virtualDisplay.lastManualMode, {width:1896,height:840,orientation:'current'});
  assert.equal(f.run('mergeConfig(config).virtualDisplay.lastPresetId'), '');
  f.states[0].connected = false;
  await f.run("applyManualDisplay({presetId:'fold-cover-portrait'})");
  assert.equal(f.saved().virtualDisplay.lastPresetId, '');
  f.states[0].connected = true;
  await f.run("applyDisplayPresetFromTray(config.displayPresets[0])");
  assert.equal(f.saved().virtualDisplay.lastPresetId, 'fold-cover-portrait');
  assert.equal(f.saved().virtualDisplay.lastManualMode, null);
});

test('the cover preset reduces scale only on apply and restores each screen independently', async () => {
  const f = displayFixture();
  f.run("config=mergeConfig({schemaVersion:13,displayPresets:DEFAULT_DISPLAY_PRESETS.map(({scalePercent,...p})=>p)})");
  assert.equal(f.run("config.displayPresets[0].scalePercent"), 175);
  assert.equal(f.writes.length, 0);
  await f.run("applyManualDisplay({presetId:'fold-cover-portrait'})");
  assert.equal(f.states[0].scale, 175);
  assert.equal(f.writes[0].profile.width, 2528);
  assert.equal(f.writes[0].profile.height, 1120);
  f.run('config=mergeConfig(config)');
  await f.run("applyManualDisplay({presetId:'fold-cover-portrait'})");
  assert.deepEqual(f.writes.map(w => w.originalScale), [300, 300]);
  f.placeRailOnSecondary();
  await f.run("applyManualDisplay({presetId:'fold-inner-landscape'})");
  assert.equal(f.writes[2].originalScale, 0);
  f.run('floatingWindow=null');
  await f.run("applyManualDisplay({presetId:'fold-inner-portrait'})");
  assert.equal(f.states[0].scale, 300);
  assert.deepEqual(f.saved().virtualDisplay.scaleBeforeCompact, {});
  f.run("saveConfig({...config,displayPresets:config.displayPresets.map(p=>({...p,scalePercent:125}))})");
  assert.equal(f.run("mergeConfig(config).displayPresets[0].scalePercent"), 125);
});

test('explicit manual scaling is persisted only on success and unsupported requests preserve history', async () => {
  const f = displayFixture();
  assert.equal((await f.run("applyManualDisplay({orientation:'current',scalePercent:123})")).ok, false);
  assert.equal(f.writes.length, 0);
  assert.equal((await f.run("applyManualDisplay({orientation:'current',scalePercent:500})")).ok, false);
  assert.deepEqual(f.saved().virtualDisplay.scaleBeforeCompact, {});
  assert.equal((await f.run("applyManualDisplay({orientation:'current',scalePercent:200})")).scale, 200);
  assert.deepEqual(f.saved().virtualDisplay.lastManualMode, { orientation: 'current', scalePercent: 200 });
  assert.equal(f.run("mergeConfig(config).virtualDisplay.lastManualMode.scalePercent"), 200);
  assert.equal((await f.run("applyManualDisplay({orientation:'current',scalePercent:500})")).ok, false);
  assert.equal(f.saved().virtualDisplay.lastManualMode.scalePercent, 200);
  await f.run("applyManualDisplay({orientation:'current'})");
  assert.equal(f.states[0].scale, 300);
});

test('only the old factory cover setting migrates to 175%; other scaling choices survive', () => {
  const f = displayFixture();
  const merge = extra => f.run(`mergeConfig({schemaVersion:14,displayPresets:[{id:'fold-cover-portrait',
    width:2528,height:1120,orientation:'portrait',${extra}}]}).displayPresets[0]`);
  assert.equal(merge('compactScale:true').scalePercent,175);
  assert.equal(merge('compactScale:false').scalePercent,undefined);
  assert.equal(merge('compactScale:true,width:1896,height:840').compactScale,true);
  assert.equal(merge('scalePercent:150').scalePercent,150);
});
