// Geometry is in device-independent pixels. At the original 61px rail setting
// the compact keyboard has 40px keys and the full keyboard is at its design size.
const referenceButtonSize = 61;
export const keyboardScale = buttonSize => buttonSize / referenceButtonSize;
export const keyboardKeySize = buttonSize => roundKey * keyboardScale(buttonSize);
const fullWidth = 1020;
const fullAspect = .299;
const header = 35;
const inset = 4;
const roundKey = 40;
const columnGap = 7;
const rowGap = 5;

export function railSize(config) {
  const { buttonSize, gap } = config.window;
  const count = Math.max(1, config.buttons.length);
  return { width: Math.round(buttonSize + 40), height: Math.round(count * buttonSize + (count - 1) * gap + 40) };
}

export function cornerRail(config, area) {
  const { width, height } = railSize(config);
  const { corner } = config.window;
  const freeX = Math.max(0, area.width - width);
  const freeY = Math.max(0, area.height - height);
  const sideInset = Math.min(18, Math.floor(freeX / 2));
  // Leave room above or below the rail for application title bars and actions.
  const verticalInset = Math.min(64, Math.floor(freeY / 2));
  return {
    x: area.x + (corner.endsWith('right') ? freeX - sideInset : sideInset),
    y: area.y + (corner.startsWith('bottom') ? freeY - verticalInset : verticalInset),
    width, height
  };
}

// Reserve space on both sides without making the transparent space clickable.
export function floatingSurfaceLayout(rail, area, buttonSize) {
  const scale = keyboardScale(buttonSize);
  // Include the unscaled design even at the smallest slider setting so a
  // reserved window edge cannot be mistaken for the physical screen edge.
  const reserveX = Math.ceil(fullWidth * Math.max(1, scale)) + referenceButtonSize;
  const reserveY = Math.ceil((header + fullWidth * fullAspect) * scale) + inset;
  const x = Math.max(area.x, rail.x - reserveX);
  const y = Math.max(area.y, rail.y - reserveY);
  const right = Math.min(area.x + area.width, rail.x + rail.width + reserveX);
  const bottom = Math.min(area.y + area.height, rail.y + rail.height + reserveY);
  return { bounds: { x, y, width: right - x, height: bottom - y },
    rail: { ...rail, x: rail.x - x, y: rail.y - y } };
}

export function expansionSide(required, left, right) {
  return left >= required || left >= right ? 'left' : 'right';
}

export function keyboardLayout(mode, area, bar, gap, anchor, buttonSize) {
  const scale = keyboardScale(buttonSize);
  const full = mode === 'full';
  const numbers = mode === 'numbers';
  const rim = full ? 3 * scale : 0;
  const leftEdge = bar.x - gap + rim;
  const rightEdge = bar.x + bar.width + gap - rim;
  const left = leftEdge - inset;
  const right = area.width - inset - rightEdge;
  // Fit the original full keyboard to the available desktop, then magnify that
  // layout. A narrow viewport can pan over enlarged keys without shrinking them.
  const referenceRoom = Math.max(left, right) + buttonSize - referenceButtonSize + 3 - rim;
  const cols = numbers ? 4 : 10;
  const rows = numbers ? 4 : 3;
  const designWidth = full ? Math.max(510, Math.min(fullWidth, referenceRoom)) : cols * roundKey + (cols - 1) * columnGap;
  const designKeysHeight = full ? Math.round(designWidth * fullAspect) : rows * roundKey + (rows - 1) * rowGap;
  const idealWidth = designWidth * scale;
  const side = expansionSide(idealWidth, left, right);
  const width = Math.max(1, Math.min(Math.round(idealWidth), Math.floor(side === 'left' ? left : right)));
  const height = Math.max(1, Math.min(Math.round((header + designKeysHeight) * scale), area.height - 2 * inset));
  const x = side === 'left' ? Math.round(leftEdge) - width : Math.round(rightEdge);
  const y = Math.max(inset, Math.min(Math.round(anchor.y + anchor.height + rim) - height, area.height - inset - height));
  return { frame: { x, y, width, height }, side, designWidth, designKeysHeight };
}
