const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('vibeShortcut', {
  getFloatingRail: () => ipcRenderer.sendSync('floating:rail'),
  onFloatingRailChanged: callback => {
    const listener = (_event, rail) => callback(rail);
    ipcRenderer.on('floating:rail-changed', listener);
    return () => ipcRenderer.removeListener('floating:rail-changed', listener);
  },
  setFloatingRegions: regions => ipcRenderer.sendSync('floating:regions', regions),
  getConfig: () => ipcRenderer.invoke('config:get'),
  saveConfig: (config, options) => ipcRenderer.invoke('config:save', config, options),
  sendShortcut: (shortcut, context) => ipcRenderer.invoke('shortcut:send', shortcut, context),
  sendShortcutSequence: (shortcuts) => ipcRenderer.invoke('shortcut:sendSequence', shortcuts),
  sendText: (text, afterShortcut) => ipcRenderer.invoke('text:send', text, afterShortcut),
  insertText: (text, afterShortcut) => ipcRenderer.invoke('text:send', text, afterShortcut),
  startRepeatShortcut: (shortcut) => ipcRenderer.invoke('shortcut:startRepeat', shortcut),
  stopRepeatShortcut: () => ipcRenderer.invoke('shortcut:stopRepeat'),
  getStartup: () => ipcRenderer.invoke('startup:get'),
  setStartup: (enabled) => ipcRenderer.invoke('startup:set', enabled),
  openSettings: () => ipcRenderer.invoke('settings:open'),
  closeSettings: () => ipcRenderer.invoke('settings:close'),
  chooseImage: () => ipcRenderer.invoke('image:choose'),
  onConfigChanged: (callback) => {
    const listener = (_event, config) => callback(config);
    ipcRenderer.on('config:changed', listener);
    return () => ipcRenderer.removeListener('config:changed', listener);
  },
  onStartupChanged: (callback) => {
    const listener = (_event, startup) => callback(startup);
    ipcRenderer.on('startup:changed', listener);
    return () => ipcRenderer.removeListener('startup:changed', listener);
  }
});
