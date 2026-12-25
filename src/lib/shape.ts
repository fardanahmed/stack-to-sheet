/** Places on a page are shares of its width and height, 0 to 1. */
export type Box = { x: number; y: number; w: number; h: number };
export type Size = { width: number; height: number };

/** The message is one or two sentences for the person who opened the file. */
export class CannotRead extends Error {}

export function boxAround(points: { x: number; y: number }[], size: Size): Box | null {
  const xs = points.map(({ x }) => x / size.width);
  const ys = points.map(({ y }) => y / size.height);
  const [left, top, right, bottom] = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  // A field may stand over the edge by a hair. Further out nobody sees it.
  if (!(left >= -0.02 && top >= -0.02 && right <= 1.02 && bottom <= 1.02 && right > left && bottom > top)) return null;
  const x = Math.max(0, left);
  const y = Math.max(0, top);
  return { x, y, w: Math.min(1, right) - x, h: Math.min(1, bottom) - y };
}
