import React, { useEffect, useState } from 'react';
import { ArrowDown, ArrowUp, Monitor, Plus, RefreshCw, Trash2 } from 'lucide-react';

import foldPresets from '../electron/display-presets.json';

const orientations = [
  ['landscape', '横向'], ['portrait', '纵向'],
  ['landscape-flipped', '横向（翻转）'], ['portrait-flipped', '纵向（翻转）']
];
const offlineSizes = [[3840, 2160], [2560, 1600], [2560, 1440], [1920, 1200], [1920, 1080], [1600, 900], [1280, 720]]
  .map(([width, height]) => ({ width, height }));
const sizeKey = mode => mode.width && mode.height ? `${mode.width}x${mode.height}` : '';
const fits = (mode, sizes) => !sizeKey(mode) || sizes.some(size => sizeKey(size) === sizeKey(mode));

function scaleModeKey(display, mode) {
  if (!display?.connected) return null;
  const direction = mode.orientation === 'current' ? orientations[display.orientation]?.[0] : mode.orientation;
  const size = sizeKey(mode) || sizeKey({ width: Math.max(display.width, display.height), height: Math.min(display.width, display.height) });
  return JSON.stringify([display.monitorKey || display.deviceName, size, direction]);
}

function scaleChoice(mode) {
  return mode.scalePercent ?? (mode.compactScale ? 'compact' : '');
}

function ModeFields({ mode, display, presets, scaleOptions, onChange, editingPreset = false }) {
  const selected = sizeKey(mode);
  const liveSizes = display?.connected && display.ok ? display.resolutions : null;
  const choices = new Map();
  function add(size) { if (sizeKey(size)) choices.set(sizeKey(size), size); }
  (liveSizes || []).forEach(add);
  if (editingPreset || !liveSizes) {
    offlineSizes.forEach(add);
    presets.forEach(add);
  }
  add(mode);
  const options = [...choices.values()].sort((a, b) => b.width - a.width || b.height - a.height);
  const orientation = mode.orientation === 'current' ? orientations[display?.orientation]?.[0] : mode.orientation;
  const portrait = orientation?.startsWith('portrait');
  return <><div className="field-row three-columns">
    <label className="field">
      <span>显示分辨率</span>
      <select value={selected} onChange={event => {
        const size = options.find(item => sizeKey(item) === event.target.value);
        onChange({ width: size?.width ?? null, height: size?.height ?? null });
      }}>
        <option value="">沿用当前分辨率</option>
        {options.map(size => <option key={sizeKey(size)} value={sizeKey(size)} disabled={!editingPreset && liveSizes && !fits(size, liveSizes)}>
          {portrait ? size.height : size.width} × {portrait ? size.width : size.height}{liveSizes && !fits(size, liveSizes) ? '（当前不可用）' : ''}
        </option>)}
      </select>
    </label>
    <label className="field">
      <span>显示方向</span>
      <select value={mode.orientation} onChange={event => onChange({ orientation: event.target.value })}>
        <option value="current">沿用当前方向</option>
        {orientations.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
      </select>
    </label>
    <label className="field"><span>显示缩放</span>
      <select value={scaleChoice(mode)} onChange={event => {
        const value = event.target.value;
        onChange({ scalePercent: value && value !== 'compact' ? Number(value) : null, compactScale: value === 'compact' });
      }}>
        <option value="">沿用原缩放</option>
        <option value="compact">自动缩小一档</option>
        {foldPresets.standardScales.map(percent => <option key={percent} value={percent}
          disabled={!!scaleOptions && !scaleOptions.includes(percent)}>{percent}%</option>)}
      </select>
    </label>
  </div>
  <small className="display-scale-range">{scaleOptions?.length
    ? `此模式可用缩放：${scaleOptions[0]}%–${scaleOptions[scaleOptions.length - 1]}%`
    : '应用时由 Windows 确认此模式的可用缩放。'}</small>
  </>;
}

function PresetName({ preset, onUpdate }) {
  const [draft, setDraft] = useState(null);
  const composing = React.useRef(false);

  function save(value) {
    const label = value.trim();
    if (label && label !== preset.label) onUpdate(preset.id, { label });
  }

  return <label className="field"><span>预设名称</span><input value={draft ?? preset.label}
    onFocus={event => setDraft(event.target.value)}
    onChange={event => {
      const value = event.target.value;
      setDraft(value);
      if (!composing.current && !event.nativeEvent.isComposing) save(value);
    }}
    onCompositionStart={() => { composing.current = true; }}
    onCompositionEnd={event => { composing.current = false; save(event.currentTarget.value); }}
    onBlur={event => { save(event.currentTarget.value); setDraft(null); }}
    onKeyDown={event => {
      if (event.key === 'Enter' && !composing.current && !event.nativeEvent.isComposing && event.nativeEvent.keyCode !== 229) {
        event.currentTarget.blur();
      }
    }} /></label>;
}

export function DisplaySettings({ api, presets, history, onAdd, onUpdate, onRemove, onMove, resetWindow, onResetWindowChange }) {
  const [display, setDisplay] = useState(null);
  const [refresh, setRefresh] = useState(0);
  const [selection, setSelection] = useState(null);
  const [busy, setBusy] = useState('');
  const [ranges, setRanges] = useState({});
  function rememberRange(screen, mode, options) {
    const key = scaleModeKey(screen, mode);
    if (key && options?.length) setRanges(current => ({ ...current, [key]: options }));
  }
  const [feedback, setFeedback] = useState(null);
  useEffect(() => {
    let active = true;
    let latest = 0;
    async function read() {
      const request = ++latest;
      try {
        const status = await api.getDisplayModes();
        if (active && request === latest) {
          setDisplay(status);
          rememberRange(status, { orientation: 'current' }, status.scaleOptions);
        }
      } catch {
        if (active && request === latest) setDisplay({ ok: false, error: '读取失败，请刷新重试。' });
      }
    }
    const unsubscribe = api.onDisplayChanged(read);
    read();
    return () => { active = false; unsubscribe(); };
  }, [api, refresh]);

  const connected = display?.ok && display.connected;
  const direction = orientations[display?.orientation] || orientations[0];
  const pending = selection && selection.deviceName === display?.deviceName ? selection : null;
  const remembered = presets.find(preset => preset.id === history.lastPresetId);
  const chosen = pending ? (pending.presetId ? presets.find(preset => preset.id === pending.presetId) || remembered : null) : remembered;
  const currentMode = {
    width: connected ? Math.max(display.width, display.height) : null,
    height: connected ? Math.min(display.width, display.height) : null,
    orientation: 'current'
  };
  const mode = chosen || pending?.manual || history.lastManualMode || currentMode;
  const scaleOptionsFor = profile => {
    const key = scaleModeKey(display, profile);
    if (!key) return null;
    if (key === scaleModeKey(display, { orientation: 'current' })) return display?.scaleOptions?.length ? display.scaleOptions : null;
    return ranges[key] || null;
  };
  const statusText = !display ? '正在读取显示模式…' : connected
    ? `${display.width} × ${display.height} · ${direction[1]}${display.scale ? ` · ${display.scale}%` : ''}${display.resolutions.length === 1 ? '。Windows 仅列出这一种分辨率。' : ''}`
    : display.error || '暂时无法读取当前屏幕，可先编辑预设。';

  async function apply(profile, presetId, id) {
    setBusy(id);
    setFeedback(null);
    try {
      const result = await api.applyDisplay(presetId ? { presetId } : {
        width: profile.width, height: profile.height, orientation: profile.orientation, scalePercent: profile.scalePercent, compactScale: profile.compactScale === true
      });
      if (result.deviceName === display?.deviceName && result.width && result.height) {
        rememberRange(display, { width: Math.max(result.width, result.height), height: Math.min(result.width, result.height),
          orientation: orientations[result.orientation]?.[0] }, result.scaleOptions);
      }
      if (result.ok) {
        setDisplay(current => current?.deviceName === result.deviceName
          ? { ...current, width: result.width, height: result.height, orientation: result.orientation, scaleOptions: result.scaleOptions, scale: result.scale || current.scale } : current);
        setSelection(null);
      }
      setRefresh(value => value + 1);
      setFeedback({ id, text: result.ok
        ? `${result.changed ? '已应用' : '当前已是此设置'} · ${result.width} × ${result.height} · ${orientations[result.orientation][1]}${result.scale ? ` · ${result.scale}%` : ''}`
        : result.error || '选择已更新，请重新应用。' });
    } catch {
      setFeedback({ id, text: '应用失败，请重新读取显示模式后再试。' });
    } finally {
      setBusy('');
    }
  }

  function applyButton(profile, presetId, id = presetId) {
    const choices = scaleOptionsFor(profile);
    const available = connected && fits(profile, display.resolutions) && (!profile.scalePercent || !choices || choices.includes(profile.scalePercent));
    return <div className="display-apply-row">
      <span role="status">{feedback?.id === id ? feedback.text : ''}</span>
      <button type="button" className={id === 'manual' ? 'primary-button' : 'ghost-button'} disabled={!available || !!busy}
        onClick={() => apply(profile, presetId, id)}>
        {busy === id ? '正在应用…' : id === 'manual' ? '应用' : '应用预设'}
      </button>
    </div>;
  }

  return <div className="settings-section-page">
    <div className="section-heading"><div><h2>屏幕</h2><p>调整悬浮栏所在的屏幕，点击应用后生效。</p></div></div>
    <div className="form-section virtual-display-section">
      <div className="virtual-display-target">
        <span className="virtual-display-icon"><Monitor size={18} /></span>
        <span><strong>当前屏幕</strong><small role="status">{statusText}</small></span>
        <button type="button" className="small-icon-button" title="刷新显示模式" aria-label="刷新显示模式"
          onClick={() => setRefresh(value => value + 1)}><RefreshCw size={15} /></button>
      </div>
      <label className="field"><span>使用预设</span>
        <select value={chosen?.id || ''} onChange={event => {
          setSelection({ deviceName: display?.deviceName, presetId: event.target.value, manual: currentMode });
          setFeedback(null);
        }}>
          {presets.map(preset => <option key={preset.id} value={preset.id}>{preset.label}</option>)}
          <option value="">手动设置</option>
        </select>
      </label>
      <ModeFields mode={mode} scaleOptions={scaleOptionsFor(mode)} display={display} presets={presets} onChange={patch => {
        setSelection({ deviceName: display?.deviceName, manual: { ...mode, ...patch } });
        setFeedback(null);
      }} />
      {applyButton(mode, chosen?.id, 'manual')}
    </div>
    <div className="section-heading"><div><h3>屏幕预设</h3><p>修改后自动保存，也可左键点击托盘图标应用。</p></div>
      <button type="button" className="small-icon-button" title="新增屏幕预设" aria-label="新增屏幕预设"
        onClick={() => onAdd({ width: mode.width, height: mode.height, orientation: mode.orientation, scalePercent: mode.scalePercent, compactScale: mode.compactScale === true })}><Plus size={17} /></button>
    </div>
    <div className="display-preset-list">
      {presets.map((preset, index) => <div className="display-preset-card" key={preset.id}>
        <div className="item-config-header">
          <PresetName preset={preset} onUpdate={onUpdate} />
          <div className="row-actions">
            <button type="button" onClick={() => onMove(preset.id, -1)} title="上移" disabled={index === 0}><ArrowUp size={15} /></button>
            <button type="button" onClick={() => onMove(preset.id, 1)} title="下移" disabled={index === presets.length - 1}><ArrowDown size={15} /></button>
            <button type="button" onClick={() => onRemove(preset.id)} title="删除预设" disabled={presets.length <= 1}><Trash2 size={15} /></button>
          </div>
        </div>
        <ModeFields mode={preset} scaleOptions={scaleOptionsFor(preset)} display={display} presets={presets} editingPreset onChange={patch => { setFeedback(null); onUpdate(preset.id, patch); }} />
        {applyButton(preset, preset.id)}
      </div>)}
    </div>
    <label className="switch-field"><span><strong>恢复悬浮窗默认位置</strong><small>UU 连接或断开后回到设定的角落</small></span>
      <input type="checkbox" checked={resetWindow} onChange={event => onResetWindowChange(event.target.checked)} />
    </label>
  </div>;
}
