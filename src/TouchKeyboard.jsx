import React, { useRef, useState } from 'react';
import {
  CaseSensitive, Calculator, Keyboard, Space, ArrowBigUp, Delete, CornerDownLeft,
  ChevronUp, ChevronDown, ChevronLeft, ChevronRight, Mic
} from 'lucide-react';
import './touch-keyboard.css';

const layouts = [['letters', CaseSensitive, 'Letters'], ['numbers', Calculator, 'Numbers'], ['full', Keyboard, 'Full keyboard']];
const icons = { Shift: ArrowBigUp, Space, Backspace: Delete, Enter: CornerDownLeft,
  Voice: Mic, Up: ChevronUp, Down: ChevronDown, Left: ChevronLeft, Right: ChevronRight };
const letters = ['qwertyuiop', 'asdfghjkl', 'zxcvbnm'];
const key = (code, label = code, units = 2, upper = '') => ({ code, label, units, upper });
const alpha = row => [...row].map(ch => key(ch));
const dual = (code, base, upper) => key(code, base, 2, upper);
const fullRows = [
  [key('Esc'), dual('Backquote', '`', '~'), ...[...'1234567890'].map((n, i) => dual(n, n, '!@#$%^&*()'[i])),
    dual('Minus', '-', '_'), dual('Equal', '=', '+'), key('Backspace', 'Backspace', 3)],
  [key('Tab', 'Tab', 3), ...alpha(letters[0]), dual('BracketLeft', '[', '{'), dual('BracketRight', ']', '}'),
    dual('Backslash', '\\', '|'), key('Delete', 'Del')],
  [key('Caps', 'Caps', 4), ...alpha(letters[1]), dual('Semicolon', ';', ':'), dual('Quote', "'", '"'), key('Enter', 'Enter', 5)],
  [key('Shift', 'Shift', 5), ...alpha(letters[2]), dual('Comma', ',', '<'), dual('Period', '.', '>'), dual('Slash', '/', '?'),
    key('Up'), key('Shift', 'Shift', 4)],
  [key('Ctrl'), key('Fn'), key('Win'), key('Alt'), key('Voice'), key('Space', 'Space', 9), key('Alt'), key('Ctrl'),
    key('Left'), key('Down'), key('Right'), key('Dismiss')]
];
const letterRows = [
  alpha(letters[0]), alpha(letters[1]),
  [key('Shift'), ...alpha('zxc'), key('Space'), ...alpha('vbnm'), key('Dismiss')]
];
const numericRows = [
  [...alpha('789'), key('Subtract', '−')],
  [...alpha('456'), key('Add', '+')],
  [...alpha('123'), key('Equal', '=')],
  [key('0'), key('Period', '.'), key('Space'), key('Dismiss')]
];
const functionCodes = ['1','2','3','4','5','6','7','8','9','0','Minus','Equal'];

function LayoutSlider({ mode, onMode }) {
  const pointer = useRef(null);
  const [draft, setDraft] = useState(null);
  const value = draft ?? layouts.findIndex(([id]) => id === mode);
  const choose = index => { if (layouts[index][0] !== mode) onMode(layouts[index][0]); };
  function endDrag() {
    pointer.current = null;
    setDraft(null);
  }
  return <div className="layout-slider" style={{'--segment': value}}>
    <span className="layout-thumb" aria-hidden="true" />
    {layouts.map(([id, Icon]) => <Icon key={id} aria-hidden="true" />)}
    <input type="range" min="0" max="2" step="1" value={value} aria-label="Keyboard layout"
      aria-valuetext={layouts[value][2]}
      onPointerDown={e => {
        pointer.current = e.pointerId;
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onChange={e => {
        const index = e.currentTarget.valueAsNumber;
        if (pointer.current === null) choose(index);
        else setDraft(index);
      }}
      onPointerUp={e => {
        if (pointer.current !== e.pointerId) return;
        choose(e.currentTarget.valueAsNumber);
        endDrag();
      }}
      onPointerCancel={endDrag} onLostPointerCapture={endDrag} />
  </div>;
}

function KeyboardRows({ mode, onShortcut, onVoice }) {
  const [mods, setMods] = useState([]);
  const [caps, setCaps] = useState(false);
  const [fn, setFn] = useState(false);
  const full = mode === 'full';
  const shifted = mods.includes('Shift');
  const rows = full ? fullRows : mode === 'numbers' ? numericRows : letterRows;

  function activate(code) {
    if (code === 'Caps') return setCaps(!caps);
    if (code === 'Fn') return setFn(!fn);
    if (['Shift', 'Alt', 'Ctrl', 'Win'].includes(code)) {
      setMods(current => current.includes(code) ? current.filter(item => item !== code) : [...current, code]);
      return;
    }
    let chord = mods;
    if (caps && /^[a-z]$/.test(code)) chord = shifted ? chord.filter(item => item !== 'Shift') : [...chord, 'Shift'];
    setMods([]);
    if (code === 'Voice') return onVoice();
    const fnIndex = fn ? functionCodes.indexOf(code) : -1;
    onShortcut([...chord, fnIndex < 0 ? code : 'F' + (fnIndex + 1)].join('+'));
  }

  function renderKey(item, index) {
    const { code, label, units, upper } = item;
    if (code === 'Dismiss') return <span key={index} className="dismiss-slot" aria-hidden="true" />;
    const Icon = full && code === 'Shift' ? null : icons[code];
    const fnIndex = fn && full ? functionCodes.indexOf(code) : -1;
    const value = fnIndex >= 0 ? 'F' + (fnIndex + 1) : /^[a-z]$/.test(code) && caps !== shifted ? label.toUpperCase() : label;
    const toggle = ['Shift','Ctrl','Alt','Win','Caps','Fn'].includes(code);
    const pressed = mods.includes(code) || (code === 'Caps' && caps) || (code === 'Fn' && fn);
    const control = toggle || ['Esc', 'Tab', 'Delete'].includes(code) || (Icon && code !== 'Space');
    return <button key={index} type="button" data-key={code} aria-label={label} aria-pressed={toggle ? pressed : undefined}
      data-control={full && control ? '' : undefined}
      className={full ? 'windows-key' : 'side-action-button punctuation-action touch-key'} style={full ? {gridColumn: 'span ' + units} : undefined}
      onClick={() => activate(code)}>
      {code === 'Win' ? <span className="windows-logo" aria-hidden="true" /> : Icon ? <Icon aria-hidden="true" />
        : upper && fnIndex < 0 ? <><small>{upper}</small><span>{value}</span></> : value}
    </button>;
  }

  return <div className="key-viewport">
    <div className={full ? 'windows-keys' : 'round-keys'}>
      {rows.map((row, i) => <div className="key-row" key={i}>{row.map(renderKey)}</div>)}
    </div>
  </div>;
}

export function KeyboardToggleIcon() {
  return <Keyboard className="keyboard-toggle-icon" strokeWidth={2.4} aria-hidden="true" />;
}

export function TouchKeyboard({ mode, onMode, onShortcut, onVoice }) {
  const full = mode === 'full';
  return <section className={'touch-keyboard layout-' + mode} data-layout={mode} aria-label="Touch keyboard"
    onMouseDown={e => { if (e.target.tagName !== 'INPUT') e.preventDefault(); }} onContextMenu={e => e.preventDefault()}>
    <LayoutSlider mode={mode} onMode={onMode} />
    <KeyboardRows key={mode} mode={mode} onShortcut={onShortcut} onVoice={onVoice} />
    <button className={'keyboard-dismiss ' + (full ? 'windows-key' : 'side-action-button punctuation-action touch-key')}
      type="button" data-key="Dismiss" aria-label="Hide keyboard" title="Hide keyboard" onClick={() => onMode(null)}>
      <KeyboardToggleIcon />
    </button>
  </section>;
}
