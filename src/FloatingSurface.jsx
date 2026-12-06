import React, { useLayoutEffect, useRef, useState } from 'react';
import { expansionSide, keyboardKeySize, keyboardLayout, keyboardScale, railSize } from '../electron/keyboard-layout.mjs';

function contains(outer, inner) {
  return outer.x <= inner.x && outer.y <= inner.y &&
    outer.x + outer.width >= inner.x + inner.width && outer.y + outer.height >= inner.y + inner.height;
}

function rectIn(element, host) {
  const { left, top, right, bottom } = element.getBoundingClientRect();
  const x = Math.floor(left - host.left);
  const y = Math.floor(top - host.top);
  return { x, y, width: Math.ceil(right - host.left) - x, height: Math.ceil(bottom - host.top) - y };
}

export function FloatingSurface({ config, position, anchor, sideActionType, layout, keyboard, children }) {
  const surface = useRef(null);
  const rail = useRef(null);
  const applied = useRef([]);
  const [nativePosition, setNativePosition] = useState(() => window.vibeShortcut?.getFloatingRail());
  const [geometry, setGeometry] = useState(null);
  const location = position ?? nativePosition;
  const { buttonSize, gap } = config.window;
  const scale = keyboardScale(buttonSize);

  useLayoutEffect(() => {
    const api = window.vibeShortcut;
    if (!api) return;
    const unsubscribe = api.onFloatingRailChanged(setNativePosition);
    setNativePosition(api.getFloatingRail());
    return unsubscribe;
  }, []);

  useLayoutEffect(() => {
    const bar = rail.current;
    const popup = bar.querySelector('.side-action-column, .side-action-row');
    function measure() {
      const host = surface.current.getBoundingClientRect();
      const body = rectIn(bar.querySelector('.floating-layout'), host);
      const regions = [rectIn(bar, host)];
      let board = null;
      if (popup) {
        const left = body.x - gap - 4;
        const right = host.width - 4 - body.x - body.width - gap;
        const side = expansionSide(popup.scrollWidth, left, right);
        const room = Math.max(1, side === 'left' ? left : right);
        bar.dataset.side = side;
        bar.toggleAttribute('data-side-clipped', popup.scrollWidth > room);
        bar.style.setProperty('--side-room', room + 'px');
        if (layout && anchor.current) {
          board = keyboardLayout(layout, host, body, gap, rectIn(anchor.current, host), buttonSize);
          regions.push(board.frame);
        } else {
          regions.push(rectIn(popup, host));
        }
      }
      setGeometry({ board, regions });
    }
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(surface.current);
    observer.observe(bar);
    if (popup) observer.observe(popup);
    if (anchor.current) observer.observe(anchor.current.parentElement);
    return () => observer.disconnect();
  }, [location, layout, sideActionType, config, anchor, gap, buttonSize]);

  useLayoutEffect(() => {
    const publish = window.vibeShortcut?.setFloatingRegions;
    if (!publish || !geometry) return;
    const regions = geometry.regions;
    function apply(next) {
      if (JSON.stringify(next) === JSON.stringify(applied.current)) return;
      publish(next);
      applied.current = next;
    }
    // Extend the native shape before painting a new panel, then drop old pixels.
    if (regions.some(r => !applied.current.some(old => contains(old, r)))) {
      apply([...regions, ...applied.current.filter(old => !regions.some(r => contains(r, old)))]);
    }
    let raf = requestAnimationFrame(() => { raf = requestAnimationFrame(() => apply(regions)); });
    return () => cancelAnimationFrame(raf);
  }, [geometry]);

  const board = geometry?.board;
  const frame = board?.frame;
  return <div className="floating-surface" ref={surface} style={{
    '--glass-opacity': config.window.opacity, '--punctuation-size': keyboardKeySize(buttonSize) + 'px'
  }}>
    <div className="floating-rail" ref={rail}
      style={{ ...railSize(config), ...(location ? { left: location.x, top: location.y } : { right: 0, bottom: 0 }) }}>
      {children}
    </div>
    {frame && <div className="floating-keyboard" data-side={board.side} style={{
      left: frame.x, top: frame.y, width: frame.width, height: frame.height,
      '--keyboard-scale': scale, '--keyboard-width': frame.width / scale + 'px',
      '--keyboard-height': frame.height / scale + 'px', '--design-width': board.designWidth + 'px',
      '--design-keys-height': board.designKeysHeight + 'px'
    }}>{keyboard}</div>}
  </div>;
}
