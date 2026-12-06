import React, { useEffect, useState } from 'react';
import { Braces } from 'lucide-react';
import { cornerRail, floatingSurfaceLayout } from '../electron/keyboard-layout.mjs';
import './keyboard-preview.css';

let localClipboard = '';
const field = () => document.getElementById('preview-input');
const glyphs = { Backquote: ['`','~'], Minus: ['-','_'], Equal: ['=','+'], BracketLeft: ['[','{'], BracketRight: [']','}'],
  Backslash: ['\\','|'], Semicolon: [';',':'], Quote: ["'",'"'], Comma: [',','<'], Period: ['.','>'], Slash: ['/','?'] };

function insertText(text, after) {
  const input = field();
  if (!input) return;
  input.focus({preventScroll: true});
  document.execCommand('insertText', false, text);
  if (after) typeShortcut(after);
}

function typeShortcut(shortcut, context) {
  const input = field();
  if (!input) return;
  input.focus({preventScroll: true});
  const parts = shortcut.split('+');
  const code = parts.pop();
  const shift = parts.includes('Shift');
  const start = input.selectionStart, end = input.selectionEnd;
  const collapse = n => input.setSelectionRange(n,n);
  const feedback = () => {
    const message = document.getElementById('preview-feedback');
    if (message) message.textContent = (context?.label || shortcut) + ' · 桌面快捷键';
  };
  if (context?.kind === 'voice') return feedback();
  if (shortcut === 'Ctrl+A') return input.select();
  if (shortcut === 'Ctrl+Z' || shortcut === 'Ctrl+Y') return document.execCommand(shortcut.endsWith('Z') ? 'undo' : 'redo');
  if (shortcut === 'Ctrl+C' || shortcut === 'Ctrl+X') {
    localClipboard = input.value.slice(start,end);
    if (shortcut.endsWith('X') && end > start) document.execCommand('delete');
    return;
  }
  if (shortcut === 'Ctrl+V') return insertText(localClipboard);
  if (shortcut === 'Ctrl+Shift+Home') return input.setSelectionRange(0,end);
  if (parts.some(p => p !== 'Shift')) return feedback();
  if (code === 'Add' || code === 'Subtract') return insertText(code === 'Add' ? '+' : '-');
  if (code === 'Backspace' || code === 'Delete') return document.execCommand(code === 'Delete' ? 'forwardDelete' : 'delete');
  if (code === 'Left') return collapse(start === end ? Math.max(0,start-1) : start);
  if (code === 'Right') return collapse(start === end ? Math.min(input.value.length,end+1) : end);
  if (code === 'Up' || code === 'Down') {
    const lines = input.value.split('\n');
    const before = input.value.slice(0,start).split('\n');
    const row = Math.max(0,Math.min(lines.length-1,before.length-1 + (code === 'Up' ? -1 : 1)));
    return collapse(lines.slice(0,row).reduce((n,line) => n + line.length + 1,0) + Math.min(before.at(-1).length,lines[row].length));
  }
  if (glyphs[code]) return insertText(glyphs[code][Number(shift)]);
  if (/^\d$/.test(code)) return insertText(shift ? ')!@#$%^&*('[Number(code)] : code);
  if (/^[a-z]$/i.test(code)) return insertText(shift ? code.toUpperCase() : code.toLowerCase());
  if (['Space','Tab','Enter'].includes(code)) return insertText({Space:' ',Tab:'\t',Enter:'\n'}[code]);
  return feedback();
}

export const previewInput = {
  sendShortcut: async (shortcut, context) => { typeShortcut(shortcut, context); return {ok:true}; },
  sendShortcutSequence: async shortcuts => { shortcuts.forEach(s => typeShortcut(s)); return {ok:true}; },
  sendText: async (text, after) => { insertText(text, after); return {ok:true}; }
};

export function KeyboardPreview({config, children}) {
  const viewport = () => ({x:0,y:0,width:window.innerWidth,height:window.innerHeight});
  const [area,setArea] = useState(viewport);
  useEffect(() => {
    const resize = () => setArea(viewport());
    window.addEventListener('resize',resize);
    field()?.focus({preventScroll:true});
    return () => window.removeEventListener('resize',resize);
  }, []);
  const placement = floatingSurfaceLayout(cornerRail(config, area), area, config.window.buttonSize);
  const position = ({x,y,width,height}) => ({left:x,top:y,width,height});
  return <div className="keyboard-preview" onMouseDownCapture={event => {
    if (event.target.closest('button')) event.preventDefault();
  }}>
    <div className="preview-document">
      <header><span className="preview-mark" aria-hidden="true"><Braces size={20} /></span> Vibe Shortcut</header>
      <label htmlFor="preview-input">试写区</label>
      <textarea id="preview-input" inputMode="none" spellCheck="false" placeholder="点右下标点列的键盘图标，在这里试打…" />
      <output id="preview-feedback" aria-live="polite" />
    </div>
    <div className="preview-rail" style={position(placement.bounds)}>{children(placement.rail)}</div>
  </div>;
}
