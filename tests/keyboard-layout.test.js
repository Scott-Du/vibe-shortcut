const test = require('node:test');
const assert = require('node:assert/strict');

test('all four corners leave space for app controls and share the available height on short screens', async () => {
  const { cornerRail } = await import('../electron/keyboard-layout.mjs');
  for (const [height, expectedInset] of [[800, 64], [350, 18], [314, 0]]) {
    const area = { x: -1024, y: 32, width: 1024, height };
    for (const corner of ['top-left', 'top-right', 'bottom-left', 'bottom-right']) {
      const config = { window: { corner, buttonSize: 61, gap: 10 }, buttons: Array(4) };
      const rail = cornerRail(config, area);
      const x = rail.x - area.x;
      const y = rail.y - area.y;
      assert.equal(corner.endsWith('left') ? x : area.width - x - rail.width, 18);
      assert.equal(corner.startsWith('top') ? y : area.height - y - rail.height, expectedInset);
    }
  }
});

test('shortcuts and keyboards choose sides independently, preferring left when it fits', async () => {
  const { expansionSide, keyboardLayout } = await import('../electron/keyboard-layout.mjs');
  const area = { width: 900, height: 700 };
  const bar = { x: 255, width: 85 };
  const anchor = { y: 250, height: 40 };
  const board = mode => keyboardLayout(mode, area, bar, 10, anchor, 61);
  assert.equal(expansionSide(87, 241, 546), 'left');
  assert.equal(board('numbers').side, 'left');
  assert.equal(board('letters').side, 'right');
  assert.equal(board('full').side, 'right');
  assert.equal(expansionSide(1100, 410, 300), 'left');
  assert.equal(expansionSide(1100, 300, 410), 'right');
});

test('the visible frame fits the display while keycaps retain the requested scale', async () => {
  const { cornerRail, floatingSurfaceLayout, keyboardLayout, keyboardScale } = await import('../electron/keyboard-layout.mjs');
  for (const area of [{x:0,y:0,width:390,height:700}, {x:-835,y:40,width:835,height:723}, {x:0,y:0,width:2560,height:1440}]) {
    for (const corner of ['top-left','top-right','bottom-left','bottom-right']) {
      const designWidths = [];
      for (const buttonSize of [48,61,112]) {
        const config = {window:{corner,buttonSize,gap:10},buttons:Array(4)};
        const rail = cornerRail(config, area);
        const host = floatingSurfaceLayout(rail, area, buttonSize);
        assert.equal(host.rail.x + host.bounds.x, rail.x);
        assert.equal(host.rail.y + host.bounds.y, rail.y);
        const bar = {x:host.rail.x+8,width:rail.width-16};
        const anchor = {y:host.rail.y+80,height:40*keyboardScale(buttonSize)};
        for (const mode of ['letters','numbers','full']) {
          const {frame,side,designWidth} = keyboardLayout(mode, host.bounds, bar, 10, anchor, buttonSize);
          assert.equal(side,corner.endsWith('left')?'right':'left');
          assert(frame.x>=0 && frame.y>=0);
          assert(frame.x+frame.width<=host.bounds.width && frame.y+frame.height<=host.bounds.height);
          if (mode==='full') designWidths.push(designWidth);
          else assert.equal(designWidth,mode==='letters'?463:181);
        }
      }
      assert(Math.max(...designWidths)-Math.min(...designWidths)<.01, 'full keyboard design must not shrink as the rail grows');
    }
  }
});
