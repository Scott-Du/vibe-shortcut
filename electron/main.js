const { app, BrowserWindow, Menu, Tray, clipboard, dialog, ipcMain, nativeImage, protocol, screen } = require('electron');
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const {
  GAMEVIEWER_ADAPTER_NAME,
  applyDisplayProfile,
  displayOrientations,
  createOrientationDisplayProfile,
  createLatestIntentQueue,
  getCurrentScreenModes,
  getCurrentScreenStatus,
  getVirtualDisplayStatus,
  normalizeResolution
} = require('./virtual-display');
const { GameViewerSessionWatcher } = require('./gameviewer-session');
const {
  isDoubaoVoiceShortcut,
  shortcutNeedsNativeSender,
  shortcutToNativeEvents
} = require('./shortcut-input');

const DEV_URL = 'http://127.0.0.1:5173';
const LIGHTNING_VOICE_IMAGE = 'vibe-asset://voice-lightning.png';
const DOUBAO_VOICE_IMAGE = 'vibe-asset://voice-doubao.png';
const DEFAULT_PUNCTUATION_ITEMS = [
  { id: 'comma', label: '逗号', text: '，' },
  { id: 'period', label: '句号', text: '。' },
  { id: 'exclamation', label: '感叹号', text: '！' },
  { id: 'quote', label: '中文引号', text: '「」', afterShortcut: 'Left' }
];
const DEFAULT_PUNCTUATION_TOOLS = {
  screenshot: {
    id: 'screenshot',
    label: '截图',
    icon: 'ScanLine',
    shortcut: 'Ctrl+Q'
  }
};
const { presets: DEFAULT_DISPLAY_PRESETS, initialId: INITIAL_DISPLAY_PRESET_ID, standardScales } = require('./display-presets.json');
const DEFAULT_VIRTUAL_DISPLAY = {
  adapterName: GAMEVIEWER_ADAPTER_NAME,
  lastOrientation: 'portrait',
  lastPresetId: INITIAL_DISPLAY_PRESET_ID
};
const DEFAULT_REMOTE_AUTOMATION = {
  resetFloatingWindow: true
};
const DEFAULT_CONFIG = {
  schemaVersion: 15,
  buttons: [
    {
      id: 'punctuation',
      label: '标点',
      iconType: 'lucide',
      icon: 'Braces',
      image: '',
      shortcut: ''
    },
    {
      id: 'voice',
      label: '语音',
      iconType: 'lucide',
      icon: 'Mic',
      image: '',
      shortcut: 'Ctrl+I'
    },
    {
      id: 'send',
      label: '发送',
      iconType: 'lucide',
      icon: 'SendHorizontal',
      image: '',
      shortcut: 'Enter'
    },
    {
      id: 'delete',
      label: '删除',
      iconType: 'lucide',
      icon: 'Delete',
      image: '',
      shortcut: 'Backspace'
    }
  ],
  punctuationItems: DEFAULT_PUNCTUATION_ITEMS,
  punctuationTools: DEFAULT_PUNCTUATION_TOOLS,
  displayPresets: DEFAULT_DISPLAY_PRESETS,
  virtualDisplay: DEFAULT_VIRTUAL_DISPLAY,
  remoteAutomation: DEFAULT_REMOTE_AUTOMATION,
  voiceModes: {
    activeId: 'lightning',
    options: {
      wechat: {
        id: 'wechat',
        label: '微信输入法',
        iconType: 'image',
        icon: 'MessageCircle',
        image: 'vibe-asset://voice-wechat.png',
        shortcut: 'Ctrl+Win+Shift'
      },
      lightning: {
        id: 'lightning',
        label: '闪电说',
        iconType: 'image',
        icon: 'Zap',
        image: LIGHTNING_VOICE_IMAGE,
        shortcut: 'Ctrl+I'
      }
    }
  },
  window: {
    corner: 'bottom-right',
    buttonSize: 64,
    gap: 10,
    opacity: 0.78
  }
};

let floatingWindow;
let floatingPlacement;
let floatingRailDragged = false;
let floatingSurfaceLayout;
let cornerRail;
let railSize;
let settingsWindow;
let tray;
let config;
let repeatProcess;
const virtualDisplayIntent = createLatestIntentQueue();
let virtualDisplayNativeOrigin;
let gameViewerSessionConnected;
let gameViewerSessionWatcher;
let gameViewerSessionAutomationTimer;
let gameViewerSessionRevision = 0;
let virtualDisplayConnectionSyncTimer;
let virtualDisplayConnectionSyncRevision = 0;
let displayAddedHandler;
let displayRemovedHandler;
let displayMetricsChangedHandler;
let floatingResetTimer;

function configPath() {
  return path.join(app.getPath('userData'), 'config.json');
}

function mergeConfig(value) {
  const rawValue = value && typeof value === 'object' ? value : {};
  const rawSchemaVersion = Number(rawValue.schemaVersion) || 1;
  const legacyVoiceButton = Array.isArray(rawValue.buttons)
    ? rawValue.buttons.find((button) => button && button.id === 'voice')
    : null;

  const next = {
    ...DEFAULT_CONFIG,
    ...rawValue,
    schemaVersion: DEFAULT_CONFIG.schemaVersion,
    window: {
      ...DEFAULT_CONFIG.window,
      ...(rawValue.window ? rawValue.window : {})
    },
    buttons: Array.isArray(value && value.buttons) && value.buttons.length
      ? value.buttons
      : DEFAULT_CONFIG.buttons
  };

  next.buttons = next.buttons.map((button, index) => ({
    id: button.id || `button-${Date.now()}-${index}`,
    label: button.label || `按钮 ${index + 1}`,
    iconType: button.iconType === 'image' ? 'image' : 'lucide',
    icon: button.icon || 'Circle',
    image: button.image || '',
    shortcut: button.shortcut || ''
  }));

  next.buttons = ensureRequiredButtons(next.buttons);
  next.punctuationItems = mergePunctuationItems(rawValue.punctuationItems);
  next.punctuationTools = mergePunctuationTools(rawValue.punctuationTools);
  let displayPresets = rawValue.displayPresets;
  let displayHistory = rawValue.virtualDisplay;
  if (rawSchemaVersion < 13 && Array.isArray(displayPresets)) {
    const migrated = migrateFoldPresets(displayPresets, displayHistory?.lastPresetId);
    displayPresets = migrated.presets;
    displayHistory = { ...displayHistory, lastPresetId: migrated.lastPresetId };
  }
  next.displayPresets = mergeDisplayPresets(displayPresets);
  if (rawSchemaVersion < 14) {
    const cover = next.displayPresets.find(preset => preset.id === 'fold-cover-portrait');
    if (cover) cover.compactScale = true;
  }
  if (rawSchemaVersion < 15) {
    const cover = next.displayPresets.find(p => p.id === 'fold-cover-portrait');
    if (cover?.compactScale && cover.width === 2528 && cover.height === 1120 && cover.orientation === 'portrait') {
      delete cover.compactScale;
      cover.scalePercent = 175;
    }
  }
  next.virtualDisplay = mergeVirtualDisplay(displayHistory, next.displayPresets);
  next.remoteAutomation = mergeRemoteAutomation(rawValue.remoteAutomation);
  next.voiceModes = mergeVoiceModes(rawValue.voiceModes, legacyVoiceButton, rawSchemaVersion);
  next.voiceModes = reconcileVoiceButtonShortcut(next.voiceModes, legacyVoiceButton, rawSchemaVersion);
  const activeVoiceMode = next.voiceModes.options[next.voiceModes.activeId];
  next.buttons = next.buttons.map((button) => (
    button.id === 'voice'
      ? { ...button, shortcut: activeVoiceMode?.shortcut || '' }
      : button
  ));
  next.window.buttonSize = clamp(Number(next.window.buttonSize) || 64, 48, 112);
  next.window.gap = clamp(Number(next.window.gap) || 10, 4, 24);
  next.window.opacity = clamp(Number(next.window.opacity) || 0.78, 0.25, 1);
  next.window.corner = ['top-left', 'top-right', 'bottom-left', 'bottom-right'].includes(next.window.corner)
    ? next.window.corner
    : DEFAULT_CONFIG.window.corner;

  if (rawSchemaVersion < 2 && (!rawValue.window || rawValue.window.corner === 'top-right')) {
    next.window.corner = 'bottom-right';
  }

  return next;
}

function ensureRequiredButtons(buttons) {
  const existingIds = new Set(buttons.map((button) => button.id));
  const requiredButtons = DEFAULT_CONFIG.buttons.filter((button) => !existingIds.has(button.id));
  return [
    ...requiredButtons,
    ...buttons
  ];
}

function mergePunctuationItems(value) {
  const items = Array.isArray(value) && value.length ? value : DEFAULT_PUNCTUATION_ITEMS;
  return items
    .map((item, index) => ({
      id: item && item.id ? String(item.id) : `punctuation-${index}`,
      label: item && Object.prototype.hasOwnProperty.call(item, 'label') ? String(item.label) : `标点 ${index + 1}`,
      text: item && item.text ? String(item.text) : '',
      afterShortcut: item && item.afterShortcut ? String(item.afterShortcut) : ''
    }));
}

function mergePunctuationTools(value) {
  const source = value && typeof value === 'object' ? value : {};
  const screenshot = source.screenshot && typeof source.screenshot === 'object'
    ? source.screenshot
    : {};
  return {
    screenshot: {
      ...DEFAULT_PUNCTUATION_TOOLS.screenshot,
      ...screenshot,
      id: 'screenshot',
      label: screenshot.label ? String(screenshot.label) : DEFAULT_PUNCTUATION_TOOLS.screenshot.label,
      icon: screenshot.icon ? String(screenshot.icon) : DEFAULT_PUNCTUATION_TOOLS.screenshot.icon,
      shortcut: Object.prototype.hasOwnProperty.call(screenshot, 'shortcut')
        ? String(screenshot.shortcut)
        : DEFAULT_PUNCTUATION_TOOLS.screenshot.shortcut
    }
  };
}

function migrateFoldPresets(previous, lastPresetId) {
  const custom = [];
  for (const preset of previous) {
    if (!preset) continue;
    const stock = DEFAULT_DISPLAY_PRESETS.find(item => item.id === preset.id);
    const oldOrientation = { 'preset-1': 'portrait', 'preset-2': 'landscape' }[preset.id];
    const oldName = /^(设置([一二12])?)?$/.test(preset.label ?? '');
    const innerSize = preset.width == null && preset.height == null ||
      (Number(preset.width) === 2504 && Number(preset.height) === 2312);
    if (oldOrientation && oldName && innerSize && (!preset.orientation || preset.orientation === oldOrientation)) {
      if (lastPresetId === preset.id) lastPresetId = 'fold-inner-' + oldOrientation;
    } else if (!stock) {
      custom.push(preset);
    }
  }
  const stockPresets = DEFAULT_DISPLAY_PRESETS.map(item => previous.find(preset => preset?.id === item.id) || item);
  return { presets: [...stockPresets, ...custom], lastPresetId };
}

function mergeDisplayPresets(value) {
  const source = Array.isArray(value) && value.length ? value : DEFAULT_DISPLAY_PRESETS;
  return source.map((preset, index) => normalizeDisplayPreset(preset, index));
}

function scaleSettings(mode) {
  if (standardScales.includes(mode.scalePercent)) return { scalePercent: mode.scalePercent };
  return mode.compactScale === true ? { compactScale: true } : {};
}

function normalizeDisplayPreset(value, index = 0) {
  const preset = value && typeof value === 'object' ? value : {};
  const id = preset.id ? String(preset.id) : `preset-${index + 1}`;
  const orientation = preset.orientation === 'current' || displayOrientations.includes(preset.orientation)
    ? preset.orientation : 'current';

  return {
    id,
    label: preset.label ? String(preset.label) : `设置${index + 1}`,
    orientation,
    ...scaleSettings(preset),
    ...normalizeResolution(preset.width, preset.height)
  };
}

function mergeVirtualDisplay(value, displayPresets) {
  const source = value && typeof value === 'object' ? value : {};
  const lastOrientation = displayOrientations.includes(source.lastOrientation)
    ? source.lastOrientation
    : DEFAULT_VIRTUAL_DISPLAY.lastOrientation;
  const lastPreset = displayPresets.find(preset => preset.id === source.lastPresetId);
  const manual = source.lastManualMode;
  const lastManualMode = !lastPreset && manual && (manual.orientation === 'current' || displayOrientations.includes(manual.orientation))
    ? { ...normalizeResolution(manual.width, manual.height), orientation: manual.orientation,
        ...scaleSettings(manual) } : null;
  const fallbackPreset = displayPresets.find(preset => preset.id === INITIAL_DISPLAY_PRESET_ID) || displayPresets[0];
  return {
    adapterName: GAMEVIEWER_ADAPTER_NAME,
    lastOrientation,
    lastPresetId: lastPreset?.id || (lastManualMode ? '' : fallbackPreset.id),
    lastManualMode,
    scaleBeforeCompact: Object.fromEntries(Object.entries(source.scaleBeforeCompact || {}).filter(
      ([key, scale]) => key && Number.isInteger(scale) && scale >= 100 && scale <= 500
    ))
  };
}

function mergeRemoteAutomation(value) {
  const source = value && typeof value === 'object' ? value : {};
  return {
    resetFloatingWindow: source.resetFloatingWindow !== false
  };
}

function mergeVoiceModes(value, legacyVoiceButton, schemaVersion) {
  const source = value && typeof value === 'object' ? value : {};
  const sourceOptions = source.options && typeof source.options === 'object' ? source.options : {};
  const defaults = DEFAULT_CONFIG.voiceModes.options;
  const options = {};

  for (const id of ['wechat', 'lightning']) {
    const fallback = defaults[id];
    const option = sourceOptions[id] && typeof sourceOptions[id] === 'object' ? sourceOptions[id] : {};
    options[id] = {
      ...fallback,
      ...option,
      id,
      label: option.label || fallback.label,
      iconType: option.iconType === 'image' ? 'image' : 'lucide',
      icon: option.icon || fallback.icon,
      image: option.image || '',
      shortcut: option.shortcut || fallback.shortcut
    };

    if (schemaVersion < 3) {
      const usingOldDefaultIcon =
        !option.image ||
        (id === 'wechat' && option.iconType !== 'image' && (!option.icon || option.icon === 'MessageCircle')) ||
        (id === 'lightning' && option.iconType !== 'image' && (!option.icon || option.icon === 'Zap'));
      if (usingOldDefaultIcon) {
        options[id].iconType = fallback.iconType;
        options[id].icon = fallback.icon;
        options[id].image = fallback.image;
      }
      if (id === 'wechat' && (!option.shortcut || option.shortcut === 'Ctrl+Alt+W')) {
        options[id].shortcut = fallback.shortcut;
      }
    }

    const usesBundledLightningImage =
      id === 'lightning'
      && options[id].iconType === 'image'
      && options[id].image === LIGHTNING_VOICE_IMAGE;
    if (usesBundledLightningImage && /(?:豆包|doubao)/i.test(options[id].label)) {
      options[id].image = DOUBAO_VOICE_IMAGE;
    }
  }

  if (!value && legacyVoiceButton && legacyVoiceButton.shortcut) {
    options.lightning.shortcut = legacyVoiceButton.shortcut;
  }

  const activeId = options[source.activeId] ? source.activeId : DEFAULT_CONFIG.voiceModes.activeId;
  return { activeId, options };
}

function reconcileVoiceButtonShortcut(voiceModes, legacyVoiceButton, schemaVersion) {
  if (schemaVersion >= 11) return voiceModes;

  const legacyShortcut = String(legacyVoiceButton?.shortcut || '').trim();
  if (!legacyShortcut) return voiceModes;

  const normalizeShortcut = (value) => String(value || '').replace(/\s+/g, '').toLowerCase();
  const legacyIdentity = normalizeShortcut(legacyShortcut);
  const activeMode = voiceModes.options[voiceModes.activeId];
  if (normalizeShortcut(activeMode?.shortcut) === legacyIdentity) return voiceModes;

  const matchingMode = Object.values(voiceModes.options).find((mode) => (
    normalizeShortcut(mode.shortcut) === legacyIdentity
  ));
  if (matchingMode) {
    return { ...voiceModes, activeId: matchingMode.id };
  }

  return {
    ...voiceModes,
    options: {
      ...voiceModes.options,
      [voiceModes.activeId]: {
        ...activeMode,
        shortcut: legacyShortcut
      }
    }
  };
}

function loadConfig() {
  try {
    const raw = fs.readFileSync(configPath(), 'utf8');
    const parsed = JSON.parse(raw);
    const merged = mergeConfig(parsed);
    if (Number(parsed.schemaVersion) !== DEFAULT_CONFIG.schemaVersion) {
      fs.mkdirSync(path.dirname(configPath()), { recursive: true });
      fs.writeFileSync(configPath(), JSON.stringify(merged, null, 2), 'utf8');
    }
    return merged;
  } catch {
    return mergeConfig(DEFAULT_CONFIG);
  }
}

function saveConfig(nextConfig, options = {}) {
  const previousCorner = config?.window.corner;
  const previousLayoutSignature = config ? floatingLayoutSignature(config) : null;
  const previousDisplaySignature = config ? virtualDisplayConfigSignature(config) : null;
  config = mergeConfig(nextConfig);
  const nextLayoutSignature = floatingLayoutSignature(config);
  const nextDisplaySignature = virtualDisplayConfigSignature(config);
  if (
    previousDisplaySignature !== null
    && previousDisplaySignature !== nextDisplaySignature
    && !options.preserveVirtualDisplayIntent
  ) {
    virtualDisplayIntent.begin();
  }
  fs.mkdirSync(path.dirname(configPath()), { recursive: true });
  fs.writeFileSync(configPath(), JSON.stringify(config, null, 2), 'utf8');
  if (!options.preserveFloatingBounds && previousLayoutSignature !== nextLayoutSignature) {
    resizeFloatingWindow(previousCorner === config.window.corner);
  }
  broadcastConfig();
  return config;
}

function floatingLayoutSignature(targetConfig) {
  const { corner, buttonSize, gap } = targetConfig.window;
  return JSON.stringify({
    corner, buttonSize, gap,
    buttonCount: Array.isArray(targetConfig.buttons) ? targetConfig.buttons.length : 0
  });
}

function virtualDisplayConfigSignature(targetConfig) {
  return JSON.stringify({
    displayPresets: targetConfig.displayPresets,
    virtualDisplay: targetConfig.virtualDisplay
  });
}

function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

function screenForRail(bounds, rail) {
  return screen.getDisplayMatching({
    x: bounds.x + rail.x, y: bounds.y + rail.y, width: rail.width, height: rail.height
  });
}

function currentScreenPoint() {
  const display = floatingPlacement && floatingWindow && !floatingWindow.isDestroyed()
    ? screenForRail(floatingWindow.getBounds(), floatingPlacement.rail)
    : screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  if (display.nativeOrigin) return { x: display.nativeOrigin.x + 1, y: display.nativeOrigin.y + 1 };
  const { x, y, width, height } = display.bounds;
  return screen.dipToScreenPoint({ x: x + Math.floor(width / 2), y: y + Math.floor(height / 2) });
}

function defaultFloatingPlacement() {
  const area = floatingTargetDisplay().workArea;
  return floatingSurfaceLayout(cornerRail(config, area), area, config.window.buttonSize);
}

function floatingTargetDisplay() {
  if (gameViewerSessionConnected === true && virtualDisplayNativeOrigin) {
    const matchingDisplay = screen.getAllDisplays().find((display) => (
      display.nativeOrigin?.x === virtualDisplayNativeOrigin.x
      && display.nativeOrigin?.y === virtualDisplayNativeOrigin.y
    ));
    if (matchingDisplay) return matchingDisplay;
  }
  return screen.getPrimaryDisplay();
}

function loadRenderer(window, mode) {
  if (!app.isPackaged && !process.env.VIBE_SHORTCUT_LOAD_DIST) {
    window.loadURL(`${DEV_URL}?mode=${mode}`);
    return;
  }

  window.loadFile(path.join(__dirname, '..', 'dist', 'index.html'), {
    query: { mode }
  });
}

function assetPath(...segments) {
  const basePath = app.isPackaged
    ? path.join(process.resourcesPath, 'assets')
    : path.join(__dirname, '..', 'assets');

  return path.join(basePath, ...segments);
}

function registerAssetProtocol() {
  protocol.registerFileProtocol('vibe-asset', (request, callback) => {
    try {
      const parsed = new URL(request.url);
      const rawName = parsed.hostname || parsed.pathname.replace(/^\/+/, '');
      const safeName = path.basename(decodeURIComponent(rawName));
      callback({ path: assetPath(safeName) });
    } catch {
      callback({ error: -2 });
    }
  });
}

function iconPath(name) {
  const target = assetPath(name);
  return fs.existsSync(target) ? target : undefined;
}

function createInputWindow(bounds) {
  return new BrowserWindow({
    ...bounds,
    ...(iconPath('app-icon.ico') ? { icon: iconPath('app-icon.ico') } : {}),
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    hasShadow: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: false,
    minimizable: false,
    maximizable: false,
    focusable: false,
    show: false,
    type: 'toolbar',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });

}

function refitFloatingSurface() {
  if (!floatingWindow || floatingWindow.isDestroyed() || !floatingPlacement) return;
  const current = floatingWindow.getBounds();
  const previous = floatingPlacement.rail;
  const rail = { ...previous, x: current.x + previous.x, y: current.y + previous.y };
  const area = screen.getDisplayMatching(rail).workArea;
  const size = railSize(config);
  // Keep the nearest edges anchored as the size slider moves.
  if (rail.x + rail.width / 2 > area.x + area.width / 2) rail.x += rail.width - size.width;
  if (rail.y + rail.height / 2 > area.y + area.height / 2) rail.y += rail.height - size.height;
  rail.x = Math.max(area.x, Math.min(rail.x, area.x + area.width - size.width));
  rail.y = Math.max(area.y, Math.min(rail.y, area.y + area.height - size.height));
  applyFloatingPlacement(floatingSurfaceLayout({ ...rail, ...size }, area, config.window.buttonSize));
}

function applyFloatingPlacement(next) {
  const current = floatingWindow.getBounds();
  const previousRail = floatingPlacement?.rail;
  const changedScreen = settingsWindow && floatingPlacement &&
    screenForRail(floatingPlacement.bounds, previousRail).id !== screenForRail(next.bounds, next.rail).id;
  floatingPlacement = next;
  if (changedScreen) settingsWindow.webContents.send('display:changed');
  if (Object.keys(next.bounds).some(key => current[key] !== next.bounds[key])) floatingWindow.setBounds(next.bounds);
  if (!previousRail || Object.keys(next.rail).some(key => previousRail[key] !== next.rail[key])) {
    floatingWindow.webContents.send('floating:rail-changed', next.rail);
  }
}

function createFloatingWindow() {
  floatingRailDragged = false;
  floatingPlacement = defaultFloatingPlacement();
  floatingWindow = createInputWindow(floatingPlacement.bounds);
  floatingWindow.setShape([floatingPlacement.rail]);
  floatingWindow.setAlwaysOnTop(true, 'screen-saver');
  floatingWindow.once('ready-to-show', () => {
    floatingWindow.showInactive();
    updateTrayMenu();
  });
  floatingWindow.on('show', () => updateTrayMenu());
  floatingWindow.on('will-move', () => { floatingRailDragged = true; });
  floatingWindow.on('moved', refitFloatingSurface);
  floatingWindow.on('hide', () => updateTrayMenu());
  floatingWindow.on('closed', () => {
    floatingWindow = null;
    updateTrayMenu();
  });
  loadRenderer(floatingWindow, 'floating');
}

function createSettingsWindow() {
  if (settingsWindow && !settingsWindow.isDestroyed()) {
    settingsWindow.show();
    settingsWindow.focus();
    return;
  }

  settingsWindow = new BrowserWindow({
    width: 820,
    height: 680,
    minWidth: 720,
    minHeight: 560,
    ...(iconPath('app-icon.ico') ? { icon: iconPath('app-icon.ico') } : {}),
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    hasShadow: true,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });

  settingsWindow.once('ready-to-show', () => settingsWindow.show());
  settingsWindow.on('closed', () => {
    settingsWindow = null;
  });
  loadRenderer(settingsWindow, 'settings');
}

function resizeFloatingWindow(keepPosition = false) {
  if (!floatingWindow || floatingWindow.isDestroyed()) return;
  if (keepPosition && floatingRailDragged) {
    refitFloatingSurface();
  } else {
    floatingRailDragged = false;
    applyFloatingPlacement(defaultFloatingPlacement());
  }
  floatingWindow.setAlwaysOnTop(true, 'screen-saver');
}

function trayIcon() {
  for (const name of ['tray-icon.ico', 'tray-icon.png', 'app-icon.ico', 'app-icon.png']) {
    const image = nativeImage.createFromPath(assetPath(name));
    if (!image.isEmpty()) return image;
  }

  return nativeImage.createEmpty();
}

function createTray() {
  if (tray) return;

  tray = new Tray(trayIcon());
  tray.setToolTip('Vibe Shortcut');
  updateTrayMenu();
  tray.on('click', () => showDisplayPresetMenu());
  tray.on('right-click', () => updateTrayMenu());
}

function updateTrayMenu() {
  if (!tray) return;
  const startup = getStartupState();
  const floatingVisible = isFloatingWindowVisible();

  tray.setContextMenu(Menu.buildFromTemplate([
    {
      label: '设置',
      click: () => createSettingsWindow()
    },
    {
      label: '显示悬浮窗',
      type: 'checkbox',
      checked: floatingVisible,
      click: () => toggleFloatingWindowVisibility()
    },
    {
      label: '开机自启动',
      type: 'checkbox',
      checked: startup.enabled,
      enabled: startup.supported,
      click: (menuItem) => {
        setStartupEnabled(menuItem.checked);
        updateTrayMenu();
      }
    },
    { type: 'separator' },
    {
      label: '退出',
      click: () => app.quit()
    }
  ]));
}

function isFloatingWindowVisible() {
  return Boolean(floatingWindow && !floatingWindow.isDestroyed() && floatingWindow.isVisible());
}

function toggleFloatingWindowVisibility() {
  if (isFloatingWindowVisible()) {
    floatingWindow.hide();
  } else {
    if (!floatingWindow || floatingWindow.isDestroyed()) createFloatingWindow();
    floatingWindow.showInactive();
    floatingWindow.setAlwaysOnTop(true, 'screen-saver');
  }
  updateTrayMenu();
}

function showDisplayPresetMenu() {
  if (!tray) return;
  const presets = Array.isArray(config.displayPresets) && config.displayPresets.length
    ? config.displayPresets
    : DEFAULT_DISPLAY_PRESETS;

  const menu = Menu.buildFromTemplate([
    {
      label: `悬浮窗回到${windowCornerLabel(config.window.corner)}`,
      click: () => resetFloatingWindowToDefaultPosition()
    },
    { type: 'separator' },
    ...presets.map((preset, index) => ({
      label: displayPresetMenuLabel(preset, index),
      type: 'checkbox',
      checked: preset.id === config.virtualDisplay.lastPresetId,
      click: () => applyDisplayPresetFromTray(preset)
    }))
  ]);

  tray.popUpContextMenu(menu);
}

function windowCornerLabel(corner) {
  return {
    'top-left': '左上角',
    'top-right': '右上角',
    'bottom-left': '左下角',
    'bottom-right': '右下角'
  }[corner] || '默认位置';
}

function resetFloatingWindowToDefaultPosition() {
  if (!floatingWindow || floatingWindow.isDestroyed()) {
    createFloatingWindow();
    return;
  }

  resizeFloatingWindow();
  floatingWindow.showInactive();
  floatingWindow.setAlwaysOnTop(true, 'screen-saver');
}

function scheduleFloatingWindowReset(delay = 800) {
  clearTimeout(floatingResetTimer);
  floatingResetTimer = setTimeout(() => {
    floatingResetTimer = undefined;
    resetFloatingWindowToDefaultPosition();
  }, delay);
}

function displayPresetMenuLabel(preset, index) {
  const normalized = normalizeDisplayPreset(preset, index);
  const orientationText = {
    current: '沿用当前方向',
    landscape: '横向',
    portrait: '纵向',
    'landscape-flipped': '横向翻转',
    'portrait-flipped': '纵向翻转'
  }[normalized.orientation] || normalized.orientation;
  const size = effectiveDisplayDimensions(normalized);
  return `${normalized.label} · ${normalized.width ? `${size.width} × ${size.height}` : '沿用当前分辨率'} · ${orientationText}${normalized.scalePercent ? ` · ${normalized.scalePercent}%` : ''}`;
}

function broadcastConfig() {
  for (const target of [floatingWindow, settingsWindow]) {
    if (target && !target.isDestroyed()) {
      target.webContents.send('config:changed', config);
    }
  }
}

function shortcutToSendKeys(shortcut) {
  const parts = String(shortcut || '')
    .split('+')
    .map((part) => part.trim())
    .filter(Boolean);

  if (!parts.length) return '';

  const key = parts.pop();
  let prefix = '';

  for (const modifier of parts) {
    const normalized = modifier.toLowerCase();
    if (normalized === 'ctrl' || normalized === 'control') prefix += '^';
    else if (normalized === 'shift') prefix += '+';
    else if (normalized === 'alt' || normalized === 'option') prefix += '%';
    else if (normalized === 'win' || normalized === 'meta' || normalized === 'cmd') {
      throw new Error('PowerShell SendKeys does not support Win/Meta shortcuts yet. Use Ctrl/Alt/Shift shortcuts for now.');
    }
  }

  const normalizedKey = key.toLowerCase();
  const special = {
    enter: '{ENTER}',
    return: '{ENTER}',
    backspace: '{BACKSPACE}',
    delete: '{DELETE}',
    del: '{DELETE}',
    esc: '{ESC}',
    escape: '{ESC}',
    tab: '{TAB}',
    space: ' ',
    up: '{UP}',
    arrowup: '{UP}',
    down: '{DOWN}',
    arrowdown: '{DOWN}',
    left: '{LEFT}',
    arrowleft: '{LEFT}',
    right: '{RIGHT}',
    arrowright: '{RIGHT}',
    home: '{HOME}',
    end: '{END}',
    pageup: '{PGUP}',
    pagedown: '{PGDN}',
    insert: '{INSERT}'
  };

  if (/^f([1-9]|1[0-9]|2[0-4])$/i.test(key)) {
    return `${prefix}{${key.toUpperCase()}}`;
  }

  if (special[normalizedKey]) {
    return `${prefix}${special[normalizedKey]}`;
  }

  if (key.length === 1) {
    return `${prefix}${escapeSendKeysChar(key.toLowerCase())}`;
  }

  return `${prefix}{${key.toUpperCase()}}`;
}

function inputSenderScript() {
  const toolbar = fs.readFileSync(path.join(__dirname, 'doubao-toolbar.cs'), 'utf8');
  return `
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$ProgressPreference = 'SilentlyContinue'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
Add-Type -TypeDefinition @'
using System;
using System.Drawing;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Forms;
${toolbar.replace(/^using [\w.]+;\s*/gm, '')}
${fs.readFileSync(path.join(__dirname, 'doubao-client.cs'), 'utf8')}
public static class NativeInput {
  [StructLayout(LayoutKind.Sequential)] public struct INPUT { public UInt32 type; public INPUTUNION u; }
  [StructLayout(LayoutKind.Explicit)] public struct INPUTUNION {
    [FieldOffset(0)] public KEYBDINPUT ki;
    [FieldOffset(0)] public MOUSEINPUT mi;
    [FieldOffset(0)] public HARDWAREINPUT hi;
  }
  [StructLayout(LayoutKind.Sequential)] public struct KEYBDINPUT {
    public UInt16 wVk; public UInt16 wScan; public UInt32 dwFlags; public UInt32 time; public IntPtr dwExtraInfo;
  }
  [StructLayout(LayoutKind.Sequential)] public struct MOUSEINPUT {
    public Int32 dx; public Int32 dy; public UInt32 mouseData; public UInt32 dwFlags; public UInt32 time; public IntPtr dwExtraInfo;
  }
  [StructLayout(LayoutKind.Sequential)] public struct HARDWAREINPUT {
    public UInt32 uMsg; public UInt16 wParamL; public UInt16 wParamH;
  }
  [DllImport("user32.dll", SetLastError=true)] public static extern UInt32 SendInput(UInt32 nInputs, INPUT[] pInputs, Int32 cbSize);
  [DllImport("user32.dll")] public static extern UInt32 MapVirtualKey(UInt32 uCode, UInt32 uMapType);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] static extern bool BringWindowToTop(IntPtr hWnd);
  [DllImport("user32.dll")] static extern IntPtr SetFocus(IntPtr hWnd);
  [DllImport("user32.dll")] static extern UInt32 GetWindowThreadProcessId(IntPtr hWnd, out UInt32 processId);
  [DllImport("user32.dll")] static extern bool AttachThreadInput(UInt32 idAttach, UInt32 idAttachTo, bool attach);
  [DllImport("kernel32.dll")] static extern UInt32 GetCurrentThreadId();
  [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)] static extern IntPtr LoadLibraryW(string path);
  [DllImport("kernel32.dll")] static extern bool FreeLibrary(IntPtr module);
  [DllImport("kernel32.dll", CharSet=CharSet.Ansi, SetLastError=true)] static extern IntPtr GetProcAddress(IntPtr module, string name);
  [UnmanagedFunctionPointer(CallingConvention.Cdecl)] delegate void RpcFocusIn(IntPtr context, IntPtr clientInfo);
  [UnmanagedFunctionPointer(CallingConvention.Cdecl)] delegate void RpcFocusOut(IntPtr context);
  [UnmanagedFunctionPointer(CallingConvention.Cdecl)] delegate UInt32 RpcSimpleMessage(IntPtr context, UInt32 message, UInt32 param1, UInt32 param2);
  static IntPtr doubaoRpcModule;
  static RpcFocusIn doubaoFocusIn;
  static RpcFocusOut doubaoFocusOut;
  static RpcSimpleMessage doubaoSimpleMessage;
  public static string DoubaoRpcPath;
  static bool doubaoExplicitVoiceCommands;
  public static void SendChar(UInt16 scan, bool keyUp) {
    INPUT[] inputs = new INPUT[1];
    inputs[0].type = 1;
    inputs[0].u.ki.wVk = 0;
    inputs[0].u.ki.wScan = scan;
    inputs[0].u.ki.dwFlags = 0x0004u | (keyUp ? 0x0002u : 0u);
    inputs[0].u.ki.time = 0;
    inputs[0].u.ki.dwExtraInfo = IntPtr.Zero;
    UInt32 sent = SendInput(1, inputs, Marshal.SizeOf(typeof(INPUT)));
    if (sent == 0) throw new InvalidOperationException("SendInput failed " + Marshal.GetLastWin32Error());
  }
  public static void SendKey(UInt16 vk, bool keyUp, bool extended) {
    INPUT[] inputs = new INPUT[1];
    inputs[0].type = 1;
    inputs[0].u.ki.wVk = 0;
    inputs[0].u.ki.wScan = (UInt16)MapVirtualKey(vk, 0);
    inputs[0].u.ki.dwFlags = 0x0008u | (keyUp ? 0x0002u : 0u) | (extended ? 0x0001u : 0u);
    inputs[0].u.ki.time = 0;
    inputs[0].u.ki.dwExtraInfo = IntPtr.Zero;
    UInt32 sent = SendInput(1, inputs, Marshal.SizeOf(typeof(INPUT)));
    if (sent == 0) throw new InvalidOperationException("SendInput failed " + Marshal.GetLastWin32Error());
  }
  static T LoadExport<T>(string name) where T : class {
    IntPtr address = GetProcAddress(doubaoRpcModule, name);
    if (address == IntPtr.Zero) throw new InvalidOperationException("Doubao RPC export is missing: " + name);
    return Marshal.GetDelegateForFunctionPointer(address, typeof(T)) as T;
  }
  static void EnsureDoubaoRpc(string rpcPath) {
    // Updaters leave an obsolete rpc.dll in the installation root. Match the
    // running service, including when a newer version is installed but not active.
    foreach (System.Diagnostics.Process service in System.Diagnostics.Process.GetProcessesByName("ImeService")) {
      try {
        string candidate = System.IO.Path.Combine(System.IO.Path.GetDirectoryName(service.MainModule.FileName), "rpc.dll");
        if (System.IO.File.Exists(candidate)) { rpcPath = candidate; break; }
      } catch (System.ComponentModel.Win32Exception) {
        // Fall back to the newest installed version if process access is denied.
      } catch (InvalidOperationException) {
        // The service may exit during an update.
      } finally { service.Dispose(); }
    }
    if (doubaoRpcModule != IntPtr.Zero && String.Equals(DoubaoRpcPath, rpcPath, StringComparison.OrdinalIgnoreCase)) return;
    if (doubaoRpcModule != IntPtr.Zero) {
      FreeLibrary(doubaoRpcModule);
      doubaoRpcModule = IntPtr.Zero;
      DoubaoRpcPath = null;
    }
    doubaoRpcModule = LoadLibraryW(rpcPath);
    if (doubaoRpcModule == IntPtr.Zero) {
      throw new InvalidOperationException("Unable to load Doubao RPC library " + Marshal.GetLastWin32Error());
    }
    doubaoFocusIn = LoadExport<RpcFocusIn>("RpcPipe_FocusIn");
    doubaoFocusOut = LoadExport<RpcFocusOut>("RpcPipe_FocusOut");
    doubaoSimpleMessage = LoadExport<RpcSimpleMessage>("RpcPipe_SimpleMessage");
    doubaoExplicitVoiceCommands = GetProcAddress(doubaoRpcModule, "RpcPipe_FocusInExChecked") != IntPtr.Zero;
    DoubaoRpcPath = rpcPath;
  }
  static void MakeForeground(IntPtr target, bool setFocus) {
    UInt32 processId;
    UInt32 currentThread = GetCurrentThreadId();
    UInt32 foregroundThread = GetWindowThreadProcessId(GetForegroundWindow(), out processId);
    UInt32 targetThread = GetWindowThreadProcessId(target, out processId);
    bool attachedForeground = foregroundThread != 0
      && foregroundThread != currentThread
      && AttachThreadInput(currentThread, foregroundThread, true);
    bool attachedTarget = targetThread != 0
      && targetThread != currentThread
      && targetThread != foregroundThread
      && AttachThreadInput(currentThread, targetThread, true);

    try {
      BringWindowToTop(target);
      SetForegroundWindow(target);
      if (setFocus) SetFocus(target);
    } finally {
      if (attachedTarget) AttachThreadInput(currentThread, targetThread, false);
      if (attachedForeground) AttachThreadInput(currentThread, foregroundThread, false);
    }
  }
  public static void ToggleDoubaoVoice(string rpcPath, string pipeName) {
    EnsureDoubaoRpc(rpcPath);
    if (doubaoExplicitVoiceCommands) {
      ToggleCurrentDoubaoVoice(pipeName);
      return;
    }
    IntPtr previousForeground = GetForegroundWindow();
    IntPtr rpcContext = Marshal.StringToHGlobalAnsi(pipeName);
    Form focusWindow = new Form();
    bool focusRegistered = false;

    try {
      focusWindow.FormBorderStyle = FormBorderStyle.None;
      focusWindow.ShowInTaskbar = false;
      focusWindow.StartPosition = FormStartPosition.Manual;
      focusWindow.Location = new Point(-32000, -32000);
      focusWindow.Size = new Size(1, 1);
      focusWindow.Opacity = 0.01;
      focusWindow.Show();
      focusWindow.Activate();
      Application.DoEvents();
      MakeForeground(focusWindow.Handle, true);

      for (int attempt = 0; attempt < 5 && GetForegroundWindow() != focusWindow.Handle; attempt++) {
        Application.DoEvents();
        Thread.Sleep(10);
        MakeForeground(focusWindow.Handle, true);
      }
      if (GetForegroundWindow() != focusWindow.Handle) {
        throw new InvalidOperationException("Unable to acquire temporary foreground focus for Doubao voice input.");
      }

      Thread.Sleep(30);
      // FocusIn takes TWO arguments. Omitting clientInfo leaves an arbitrary
      // pointer in RDX on x64; pass an explicit null for the empty client string.
      doubaoFocusIn(rpcContext, IntPtr.Zero);
      focusRegistered = true;
      UInt32 status = doubaoSimpleMessage(rpcContext, 0x3e9, 0, 0);
      if (status == UInt32.MaxValue) throw new InvalidOperationException("Doubao voice service did not accept the request.");
      Thread.Sleep(120);
    } finally {
      if (focusRegistered) doubaoFocusOut(rpcContext);
      if (previousForeground != IntPtr.Zero) {
        MakeForeground(previousForeground, false);
        Application.DoEvents();
      }
      focusWindow.Hide();
      focusWindow.Dispose();
      Marshal.FreeHGlobal(rpcContext);
    }
  }
  static UInt32 DoubaoMessage(IntPtr context, UInt32 message, UInt32 param) {
    UInt32 result = doubaoSimpleMessage(context, message, param, 0);
    if (result == UInt32.MaxValue) throw new InvalidOperationException("Doubao voice service did not accept the request.");
    return result;
  }
  static void WaitForDoubaoRecording(IntPtr context, bool expected) {
    for (int attempt = 0; attempt < 12; attempt++) {
      if (((DoubaoMessage(context, 0x3ee, 0) & 1u) != 0) == expected) return;
      Thread.Sleep(100);
    }
    throw new InvalidOperationException(expected
      ? "Doubao did not enter recording state within 1.2s. Test the physical shortcut and check IME compatibility."
      : "Doubao did not stop recording.");
  }
  static void ToggleCurrentDoubaoVoice(string pipeName) {
    IntPtr context = Marshal.StringToHGlobalAnsi(pipeName);
    try {
      // Newer services treat RPC TOGGLE (0x3e9) as stop-only, returning success
      // without starting anything. Use explicit commands and verify state.
      // Preserve the editor's focus owner so recognized text goes to that editor.
      bool recording = (DoubaoMessage(context, 0x3ee, 0) & 1u) != 0;
      if (recording) {
        DoubaoMessage(context, 0x3f0, 0); // PRESS_STOP
        WaitForDoubaoRecording(context, false);
      } else {
        DoubaoMessage(context, 0x3ef, 0); // PRESS_START (pre-start)
        WaitForDoubaoRecording(context, true);
        DoubaoMessage(context, 0x3f4, 1); // SHOW_WAVE, latched / hands-free
        WaitForDoubaoRecording(context, true);
      }
    } finally {
      Marshal.FreeHGlobal(context);
    }
  }
}
'@ -ReferencedAssemblies System.Windows.Forms,System.Drawing
while (($line = [Console]::In.ReadLine()) -ne $null) {
  if ([string]::IsNullOrWhiteSpace($line)) { continue }
  $id = ''
  try {
    $request = $line | ConvertFrom-Json
    $id = [string]$request.id
    $requestRpcPath = $null
    $voiceState = $null
    foreach ($action in $request.actions) {
      if ($action.type -eq 'char') {
        [NativeInput]::SendChar([UInt16]$action.scan, $false)
        Start-Sleep -Milliseconds 2
        [NativeInput]::SendChar([UInt16]$action.scan, $true)
        Start-Sleep -Milliseconds 2
      } elseif ($action.type -eq 'key') {
        [NativeInput]::SendKey([UInt16]$action.vk, [bool]$action.up, [bool]$action.extended)
        Start-Sleep -Milliseconds 8
      } elseif ($action.type -eq 'sleep') {
        Start-Sleep -Milliseconds ([int]$action.ms)
      } elseif ($action.type -eq 'doubaoToolbar') {
        $voiceState = [DoubaoClient]::Toggle([string]$action.directory, [string]$action.helper)
      } elseif ($action.type -eq 'doubaoVoice') {
        [NativeInput]::ToggleDoubaoVoice([string]$action.rpcPath, [string]$action.pipeName)
        $requestRpcPath = [NativeInput]::DoubaoRpcPath
      }
    }
    [Console]::Out.WriteLine(([pscustomobject]@{ id = $id; ok = $true; rpcPath = $requestRpcPath; voiceState = $voiceState } | ConvertTo-Json -Compress))
  } catch {
    if ($action.type -eq 'doubaoVoice') { $requestRpcPath = [NativeInput]::DoubaoRpcPath }
    [Console]::Out.WriteLine(([pscustomobject]@{ id = $id; ok = $false; rpcPath = $requestRpcPath; error = $_.Exception.GetBaseException().Message } | ConvertTo-Json -Compress))
  }
}
`;
}

function inputSenderBootstrap() {
  // Read the script from the first stdin line, leaving subsequent lines for
  // requests. Passing the whole script in argv exceeds Windows' command limit.
  return '[Console]::InputEncoding = [System.Text.UTF8Encoding]::new($false); & ([ScriptBlock]::Create([System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String([Console]::In.ReadLine()))))';
}

// A Windows consent dialog for Doubao must never queue unrelated editor keystrokes.
function createInputSender() {
  let inputSenderProcess;
  let inputSenderBuffer = '';
  let inputSenderRequestId = 0;
  const inputSenderPending = new Map();

  function ensureInputSender() {
    if (inputSenderProcess && !inputSenderProcess.killed && inputSenderProcess.stdin.writable) {
      return inputSenderProcess;
    }

    inputSenderBuffer = '';
    const child = inputSenderProcess = spawn('powershell.exe', [
      '-NoProfile',
      '-ExecutionPolicy',
      'Bypass',
      '-EncodedCommand',
      Buffer.from(inputSenderBootstrap(), 'utf16le').toString('base64')
    ], {
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe']
    });

    inputSenderProcess.stdout.on('data', (chunk) => {
      inputSenderBuffer += chunk.toString();
      const lines = inputSenderBuffer.split(/\r?\n/);
      inputSenderBuffer = lines.pop() || '';
      for (const line of lines) handleInputSenderLine(line);
    });

    inputSenderProcess.stderr.on('data', () => {
      // Keep stderr drained; request-level errors are reported through stdout.
    });

    inputSenderProcess.on('error', (error) => {
      rejectPendingInputRequests(error.message);
    });

    inputSenderProcess.on('exit', (code) => {
      if (child !== inputSenderProcess) return;
      inputSenderProcess = null;
      inputSenderBuffer = '';
      rejectPendingInputRequests(`Input sender exited with code ${code}`);
    });

    inputSenderProcess.stdin.write(`${Buffer.from(inputSenderScript(), 'utf8').toString('base64')}\n`, 'utf8', (error) => {
      if (error) rejectPendingInputRequests(error.message);
    });

    return inputSenderProcess;
  }

  function handleInputSenderLine(line) {
    const trimmed = line.trim();
    if (!trimmed) return;

    let result;
    try {
      result = JSON.parse(trimmed);
    } catch {
      return;
    }

    const pending = inputSenderPending.get(String(result.id));
    if (!pending) return;

    clearTimeout(pending.timeout);
    inputSenderPending.delete(String(result.id));
    const response = result.ok ? { ok: true } : { ok: false, error: result.error || 'Input sender failed.' };
    if (result.rpcPath) response.rpcPath = result.rpcPath;
    if (result.voiceState) response.voiceState = result.voiceState;
    pending.resolve(response);
  }

  function rejectPendingInputRequests(error) {
    for (const [id, pending] of inputSenderPending.entries()) {
      clearTimeout(pending.timeout);
      pending.resolve({ ok: false, error });
      inputSenderPending.delete(id);
    }
  }

  function stopInputSender() {
    if (!inputSenderProcess || inputSenderProcess.killed) return;
    try {
      inputSenderProcess.stdin.end();
    } catch {
      // Best-effort shutdown.
    }
    try {
      inputSenderProcess.kill();
    } catch {
      // Best-effort shutdown.
    }
    inputSenderProcess = null;
    inputSenderBuffer = '';
    rejectPendingInputRequests('Input sender stopped.');
  }

  function sendInputActions(actions) {
    if (!actions.length) return Promise.resolve({ ok: false, error: 'Input action list is empty.' });

    return new Promise((resolve) => {
      const child = ensureInputSender();
      const id = String(++inputSenderRequestId);
      const timeout = setTimeout(() => {
        inputSenderPending.delete(id);
        if (actions.some(a => a.type === 'doubaoToolbar')) stopInputSender();
        resolve({ ok: false, error: 'Input sender timed out.' });
      }, actions.some(action => action.type === 'doubaoToolbar') ? 130000 : 5000);

      inputSenderPending.set(id, { resolve, timeout });
      child.stdin.write(`${JSON.stringify({ id, actions })}\n`, 'utf8', (error) => {
        if (!error || !inputSenderPending.has(id)) return;
        clearTimeout(timeout);
        inputSenderPending.delete(id);
        resolve({ ok: false, error: error.message });
      });
    });
  }

  return { start: ensureInputSender, stop: stopInputSender, send: sendInputActions };
}

const keyboardSender = createInputSender();
const voiceSender = createInputSender();
function sendInputActions(actions) {
  return (actions.some(action => action.type === 'doubaoToolbar') ? voiceSender : keyboardSender).send(actions);
}

function stopInputSender() {
  voiceSender.stop();
  keyboardSender.stop();
}

function nativeEventsToInputActions(events) {
  return events.map((event) => {
    if (event.sleep) return { type: 'sleep', ms: event.sleep };
    return { type: 'key', vk: event.vk, up: event.up, extended: event.extended };
  });
}

function sendNativeEvents(events) {
  if (!events.length) return Promise.resolve({ ok: false, error: 'Shortcut is empty.' });
  return sendInputActions(nativeEventsToInputActions(events));
}

function sendNativeShortcut(shortcut) {
  let events;
  try {
    events = shortcutToNativeEvents(shortcut);
  } catch (error) {
    return Promise.resolve({ ok: false, error: error.message });
  }

  return sendNativeEvents(events);
}

function findDoubaoRpcPath() {
  const roots = [process.env.ProgramFiles, process.env['ProgramFiles(x86)']].filter(Boolean);
  for (const root of roots) {
    const versions = path.join(root, 'DoubaoIME', 'versions');
    if (fs.existsSync(versions)) {
      const names = fs.readdirSync(versions).filter((name) => /^v\d+(\.\d+)*$/.test(name))
        .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
      for (const name of names) {
        const candidate = path.join(versions, name, 'rpc.dll');
        if (fs.existsSync(candidate)) return candidate;
      }
    }
    const candidate = path.join(root, 'DoubaoIME', 'rpc.dll');
    if (fs.existsSync(candidate)) return candidate;
  }
  return '';
}

let toolbarRequest = null;
function sendDoubaoVoiceShortcut(shortcut, context) {
  if (!isDoubaoVoiceShortcut(shortcut, context)) return null;
  const rpcPath = findDoubaoRpcPath();
  if (!rpcPath) return Promise.resolve({ ok: false, error: 'Doubao IME RPC library was not found.' });
  const directory = path.dirname(rpcPath);
  // Only this release has been observed to return an idle flag throughout PRESS_START.
  // Leave the RPC route alone for existing installations, including 1.1.1.13.
  if (path.basename(directory).toLowerCase() === 'v1.1.3.7') {
    if (toolbarRequest) return toolbarRequest;
    const helper = path.join(app?.isPackaged ? process.resourcesPath : path.resolve(__dirname, '../out'), 'VibeDoubao.exe');
    toolbarRequest = sendInputActions([{ type: 'doubaoToolbar', directory, helper }])
      .then(result => ({ ...result, route: 'doubao-toolbar', directory }))
      .finally(() => { toolbarRequest = null; });
    return toolbarRequest;
  }
  return sendInputActions([{
    type: 'doubaoVoice',
    rpcPath,
    pipeName: '\\\\.\\pipe\\ObricIme\\oime-server'
  }]).then((result) => ({ ...result, route: 'doubao-rpc', requestedRpcPath: rpcPath }));
}

function sendNativeShortcutSequence(shortcuts) {
  const events = [];

  try {
    for (const shortcut of shortcuts) {
      events.push(...shortcutToNativeEvents(shortcut));
      events.push({ sleep: 45 });
    }
  } catch (error) {
    return Promise.resolve({ ok: false, error: error.message });
  }

  return sendNativeEvents(events);
}

function shortcutSequenceNeedsNativeSender(shortcuts) {
  return shortcuts.some((shortcut) => shortcutNeedsNativeSender(shortcut));
}

function shortcutsToSendKeys(shortcuts) {
  return shortcuts.map((shortcut) => shortcutToSendKeys(shortcut)).join('');
}

function sendKeysPayload(sendKeys) {
  return new Promise((resolve) => {
    if (!sendKeys) {
      resolve({ ok: false, error: 'Shortcut is empty.' });
      return;
    }

    const escaped = sendKeys.replace(/'/g, "''");
    const command = [
      'Add-Type -AssemblyName System.Windows.Forms',
      'Start-Sleep -Milliseconds 45',
      `[System.Windows.Forms.SendKeys]::SendWait('${escaped}')`
    ].join('; ');

    const child = spawn('powershell.exe', ['-NoProfile', '-STA', '-ExecutionPolicy', 'Bypass', '-Command', command], {
      windowsHide: true
    });

    let stderr = '';
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
    });
    child.on('error', (error) => {
      resolve({ ok: false, error: error.message });
    });
    child.on('exit', (code) => {
      resolve(code === 0 ? { ok: true } : { ok: false, error: stderr.trim() || `PowerShell exited with code ${code}` });
    });
  });
}

function sendText(text, afterShortcut) {
  const value = String(text || '');
  if (!value) return Promise.resolve({ ok: false, error: 'Text is empty.' });

  const previousText = clipboard.readText();
  clipboard.writeText(value);

  const shortcuts = ['Ctrl+V'];
  const trailingShortcut = String(afterShortcut || '').trim();
  if (trailingShortcut) shortcuts.push(trailingShortcut);

  return sendNativeShortcutSequence(shortcuts).then((result) => {
    setTimeout(() => {
      try {
        if (clipboard.readText() === value) clipboard.writeText(previousText);
      } catch {
        // Clipboard restore is best-effort.
      }
    }, 180);
    return result;
  });
}

function escapeSendKeysChar(value) {
  return value.replace(/[+^%~()[\]{}]/g, '{$&}');
}

function sendShortcut(shortcut, context) {
  const doubaoResult = sendDoubaoVoiceShortcut(shortcut, context);
  if (doubaoResult) return doubaoResult;

  return sendNativeShortcut(shortcut).then((nativeResult) => {
    if (nativeResult.ok || shortcutNeedsNativeSender(shortcut)) return nativeResult;

    let sendKeys;
    try {
      sendKeys = shortcutToSendKeys(shortcut);
    } catch (error) {
      return { ok: false, error: error.message };
    }

    if (!sendKeys) return { ok: false, error: 'Shortcut is empty.' };
    return sendKeysPayload(sendKeys);
  });
}

async function sendShortcutSequence(shortcuts) {
  if (!Array.isArray(shortcuts) || !shortcuts.length) {
    return { ok: false, error: 'Shortcut sequence is empty.' };
  }

  const nativeResult = await sendNativeShortcutSequence(shortcuts);
  if (nativeResult.ok) return nativeResult;

  if (!shortcutSequenceNeedsNativeSender(shortcuts)) {
    try {
      const sendKeys = shortcutsToSendKeys(shortcuts);
      const sendKeysResult = await sendKeysPayload(sendKeys);
      if (sendKeysResult.ok) return sendKeysResult;
    } catch {
      // Fall back to sending each shortcut below.
    }
  }

  for (const shortcut of shortcuts) {
    const result = await sendShortcut(shortcut);
    if (!result.ok) return result;
  }

  return { ok: true };
}

async function applyDisplayPresetFromTray(preset) {
  const result = await applyManualDisplay({ presetId: preset.id });
  if (result.stale) return result;
  const title = result.ok ? '屏幕预设' : '无法应用屏幕预设';
  const content = result.ok ? `${preset.label} · ${result.width} × ${result.height}` : result.error;
  if (tray?.displayBalloon) tray.displayBalloon({ title, content });
  else if (!result.ok) dialog.showErrorBox(title, content);
  return result;
}

function applyManualDisplay(request) {
  const presetId = request?.presetId;
  const profile = presetId ? config.displayPresets.find(item => item.id === presetId) : request;
  if (!profile || (profile.orientation !== 'current' && !displayOrientations.includes(profile.orientation))) {
    return { ok: false, error: '请选择有效的显示方向或预设。' };
  }
  if (profile.scalePercent != null && !standardScales.includes(profile.scalePercent)) {
    return { ok: false, error: '请选择有效的缩放百分比。' };
  }
  const screenPoint = currentScreenPoint();
  const revision = virtualDisplayIntent.begin();
  return virtualDisplayIntent.enqueue(revision, async () => {
    const status = await getCurrentScreenStatus(screenPoint);
    if (!virtualDisplayIntent.isCurrent(revision)) return { ok: false, stale: true };
    if (!status.ok || !status.connected) return { ok: false, error: status.error || '当前屏幕已断开。' };
    const target = createOrientationDisplayProfile(profile, status);
    if (!target) return { ok: false, error: '分辨率无效，请重新选择。' };
    const { monitorKey, scale } = status;
    const savedScales = config.virtualDisplay.scaleBeforeCompact;
    const savedScale = savedScales[monitorKey] || 0;
    const overrideScale = profile.scalePercent != null || profile.compactScale === true;
    if (overrideScale && (!monitorKey || !scale)) return { ok: false, error: '无法读取这块屏幕的缩放。' };
    const originalScale = savedScale || (overrideScale ? scale : 0);
    if (overrideScale && !savedScale) {
      // Keep the original even if a mode change fails midway or another preset is queued.
      saveConfig({ ...config, virtualDisplay: { ...config.virtualDisplay,
        scaleBeforeCompact: { ...savedScales, [monitorKey]: originalScale } } },
      { preserveFloatingBounds: true, preserveVirtualDisplayIntent: true });
    }
    const result = await applyDisplayProfile(target, status, originalScale);
    if (!virtualDisplayIntent.isCurrent(revision)) return { ok: false, stale: true };
    const scaleBeforeCompact = { ...config.virtualDisplay.scaleBeforeCompact };
    if (overrideScale && !savedScale && ['detect', 'validate', 'scale-validate', 'display-test'].includes(result.step)) {
      delete scaleBeforeCompact[monitorKey];
      saveConfig({ ...config, virtualDisplay: { ...config.virtualDisplay, scaleBeforeCompact } },
        { preserveFloatingBounds: true, preserveVirtualDisplayIntent: true });
    }
    if (result.ok) {
      if (!overrideScale && savedScale && result.scale === savedScale) delete scaleBeforeCompact[monitorKey];
      saveConfig({ ...config, virtualDisplay: { ...config.virtualDisplay, scaleBeforeCompact,
        lastPresetId: presetId || '', lastOrientation: target.orientation,
        lastManualMode: presetId ? null : { ...normalizeResolution(profile.width, profile.height), orientation: profile.orientation,
          ...scaleSettings(profile) } } },
      { preserveFloatingBounds: true, preserveVirtualDisplayIntent: true });
      settingsWindow?.webContents.send('display:changed');
    }
    return result;
  });
}

function effectiveDisplayDimensions(preset) {
  const portrait = ['portrait', 'portrait-flipped'].includes(preset.orientation);
  return {
    width: portrait ? preset.height : preset.width,
    height: portrait ? preset.width : preset.height
  };
}

function rememberVirtualDisplayStatus(status) {
  if (status?.connected) {
    virtualDisplayNativeOrigin = {
      x: Number(status.positionX) || 0,
      y: Number(status.positionY) || 0
    };
  } else if (status?.step === 'detect') {
    virtualDisplayNativeOrigin = undefined;
  }
  return status;
}

async function updateRemoteWindowPosition(connected, revision) {
  if (connected) {
    const status = await getVirtualDisplayStatus(config.virtualDisplay.adapterName);
    if (revision !== gameViewerSessionRevision) return;
    rememberVirtualDisplayStatus(status);
  } else {
    virtualDisplayNativeOrigin = undefined;
  }
  if (config.remoteAutomation.resetFloatingWindow) scheduleFloatingWindowReset(800);
}

function scheduleGameViewerSessionAutomation(connected) {
  if (gameViewerSessionConnected === connected) return;
  gameViewerSessionConnected = connected;
  const revision = ++gameViewerSessionRevision;
  clearTimeout(gameViewerSessionAutomationTimer);
  gameViewerSessionAutomationTimer = setTimeout(() => {
    updateRemoteWindowPosition(connected, revision).catch(() => undefined);
  }, connected ? 700 : 250);
}

function registerGameViewerSessionAutomation() {
  gameViewerSessionWatcher = new GameViewerSessionWatcher({
    onSessionChanged: ({ connected }) => scheduleGameViewerSessionAutomation(connected)
  }).start();
}

function scheduleVirtualDisplayConnectionSync() {
  const revision = ++virtualDisplayConnectionSyncRevision;
  clearTimeout(virtualDisplayConnectionSyncTimer);
  virtualDisplayConnectionSyncTimer = setTimeout(async () => {
    const status = await getVirtualDisplayStatus(config.virtualDisplay.adapterName);
    if (revision !== virtualDisplayConnectionSyncRevision || !status.ok) return;
    rememberVirtualDisplayStatus(status);
    if (status.connected || gameViewerSessionConnected === true) scheduleGameViewerSessionAutomation(status.connected);
    settingsWindow?.webContents.send('display:changed');
  }, 500);
}

function registerVirtualDisplayConnectionEvents() {
  displayAddedHandler = scheduleVirtualDisplayConnectionSync;
  displayRemovedHandler = scheduleVirtualDisplayConnectionSync;
  displayMetricsChangedHandler = () => {
    resizeFloatingWindow(true);
    scheduleVirtualDisplayConnectionSync();
  };
  screen.on('display-added', displayAddedHandler);
  screen.on('display-removed', displayRemovedHandler);
  screen.on('display-metrics-changed', displayMetricsChangedHandler);
  scheduleVirtualDisplayConnectionSync();
}

function unregisterVirtualDisplayConnectionEvents() {
  clearTimeout(virtualDisplayConnectionSyncTimer);
  virtualDisplayConnectionSyncTimer = undefined;
  virtualDisplayConnectionSyncRevision += 1;
  if (displayAddedHandler) screen.removeListener('display-added', displayAddedHandler);
  if (displayRemovedHandler) screen.removeListener('display-removed', displayRemovedHandler);
  if (displayMetricsChangedHandler) screen.removeListener('display-metrics-changed', displayMetricsChangedHandler);
  displayAddedHandler = undefined;
  displayRemovedHandler = undefined;
  displayMetricsChangedHandler = undefined;
}

function startRepeatShortcut(shortcut) {
  stopRepeatShortcut();

  let sendKeys;
  try {
    sendKeys = shortcutToSendKeys(shortcut);
  } catch (error) {
    return { ok: false, error: error.message };
  }

  if (!sendKeys) return { ok: false, error: 'Shortcut is empty.' };

  const escaped = sendKeys.replace(/'/g, "''");
  const command = [
    'Add-Type -AssemblyName System.Windows.Forms',
    `while ($true) { [System.Windows.Forms.SendKeys]::SendWait('${escaped}'); Start-Sleep -Milliseconds 72 }`
  ].join('; ');

  repeatProcess = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', command], {
    windowsHide: true
  });

  repeatProcess.on('exit', () => {
    repeatProcess = null;
  });
  repeatProcess.on('error', () => {
    repeatProcess = null;
  });

  return { ok: true };
}

function stopRepeatShortcut() {
  if (repeatProcess && !repeatProcess.killed) {
    try {
      repeatProcess.kill();
    } catch {
      // Best effort: the process only exists while a repeat key is held.
    }
  }
  repeatProcess = null;
  return { ok: true };
}

function startupPath() {
  return process.env.PORTABLE_EXECUTABLE_FILE || process.execPath;
}

function getStartupState() {
  if (!app.isPackaged) {
    return { enabled: false, supported: false };
  }

  const settings = app.getLoginItemSettings({
    path: startupPath()
  });
  return { enabled: settings.openAtLogin, supported: true };
}

function setStartupEnabled(enabled) {
  if (!app.isPackaged) {
    return { enabled: false, supported: false };
  }

  app.setLoginItemSettings({
    openAtLogin: Boolean(enabled),
    path: startupPath(),
    args: []
  });

  const state = getStartupState();
  broadcastStartup(state);
  return state;
}

function broadcastStartup(state = getStartupState()) {
  if (settingsWindow && !settingsWindow.isDestroyed()) {
    settingsWindow.webContents.send('startup:changed', state);
  }
}

function registerIpc() {
  ipcMain.on('floating:rail', event => { event.returnValue = floatingPlacement?.rail ?? null; });
  ipcMain.on('floating:regions', (event, regions) => {
    if (event.sender === floatingWindow?.webContents && Array.isArray(regions) && regions.length &&
        regions.every(r => r && [r.x,r.y,r.width,r.height].every(Number.isInteger) && r.width > 0 && r.height > 0)) {
      floatingWindow.setShape(regions);
    }
    event.returnValue = null;
  });
  ipcMain.handle('config:get', () => config);
  ipcMain.handle('config:save', (_event, nextConfig, options) => saveConfig({
    ...nextConfig, virtualDisplay: config.virtualDisplay
  }, options));
  ipcMain.handle('display:modes', () => getCurrentScreenModes(currentScreenPoint()));
  ipcMain.handle('display:apply', (_event, request) => applyManualDisplay(request));
  ipcMain.handle('shortcut:send', async (_event, shortcut, context) => {
    let result;
    try {
      result = await sendShortcut(shortcut, context);
    } catch (error) {
      result = { ok: false, error: error.message };
    }
    if (context?.kind === 'voice') {
      if (result.voiceState === 'ready' && tray && typeof tray.displayBalloon === 'function') {
        tray.displayBalloon({ title: '豆包助手已就绪', content: '确认用时较长，尚未录音。请回到输入框再按一次语音按钮。' });
      }
      try {
        fs.appendFileSync(path.join(app.getPath('userData'), 'voice-input.log'),
          `${new Date().toISOString()} ${JSON.stringify({ shortcut, modeId: context.modeId, label: context.label, ...result })}\n`, 'utf8');
      } catch {
        // Diagnostics must not interrupt input.
      }
      if (!result.ok && tray && typeof tray.displayBalloon === 'function') {
        tray.displayBalloon({ title: '语音输入启动失败', content: result.error || '请检查当前语音模式及输入法。' });
      }
    }
    return result;
  });
  ipcMain.handle('shortcut:sendSequence', (_event, shortcuts) => sendShortcutSequence(shortcuts));
  ipcMain.handle('text:send', (_event, text, afterShortcut) => sendText(text, afterShortcut));
  ipcMain.handle('text:insert', (_event, text, afterShortcut) => sendText(text, afterShortcut));
  ipcMain.handle('shortcut:startRepeat', (_event, shortcut) => startRepeatShortcut(shortcut));
  ipcMain.handle('shortcut:stopRepeat', () => stopRepeatShortcut());
  ipcMain.handle('startup:get', () => getStartupState());
  ipcMain.handle('startup:set', (_event, enabled) => {
    const state = setStartupEnabled(enabled);
    updateTrayMenu();
    return state;
  });
  ipcMain.handle('settings:open', () => createSettingsWindow());
  ipcMain.handle('settings:close', () => {
    if (settingsWindow && !settingsWindow.isDestroyed()) settingsWindow.close();
  });
  ipcMain.handle('image:choose', async () => {
    const result = await dialog.showOpenDialog(settingsWindow || floatingWindow, {
      title: '选择按钮图片',
      properties: ['openFile'],
      filters: [
        { name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'svg'] }
      ]
    });

    if (result.canceled || !result.filePaths.length) return null;
    return `file://${result.filePaths[0].replace(/\\/g, '/')}`;
  });
}

const gotSingleInstanceLock = app.requestSingleInstanceLock();

if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!floatingWindow || floatingWindow.isDestroyed()) {
      createFloatingWindow();
    } else {
      floatingWindow.showInactive();
      floatingWindow.setAlwaysOnTop(true, 'screen-saver');
    }

    if (!config) return;
    if (config.remoteAutomation.resetFloatingWindow) {
      scheduleFloatingWindowReset(100);
    }
  });

  app.whenReady().then(async () => {
    ({ floatingSurfaceLayout, cornerRail, railSize } = await import('./keyboard-layout.mjs'));
    config = loadConfig();
    registerAssetProtocol();
    registerIpc();
    createFloatingWindow();
    createTray();
    keyboardSender.start();
    registerGameViewerSessionAutomation();
    registerVirtualDisplayConnectionEvents();

    app.on('activate', () => {
      if (!floatingWindow) createFloatingWindow();
    });
  });

  app.on('before-quit', () => {
    clearTimeout(gameViewerSessionAutomationTimer);
    clearTimeout(floatingResetTimer);
    gameViewerSessionWatcher?.dispose();
    unregisterVirtualDisplayConnectionEvents();
    stopInputSender();
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
}
