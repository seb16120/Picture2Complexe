import type { CompiledExpression } from "../expression/index.ts";
import { isFiniteComplex } from "../math/complex.ts";

export type PixelImage = Readonly<{
  width: number;
  height: number;
  data: Uint8ClampedArray;
}>;

export type DirectRender = PixelImage & Readonly<{
  invalid: number;
  outside: number;
  collisions: number;
}>;

export type RenderFrame = Readonly<{
  width: number;
  height: number;
  scale: number;
  offsetX: number;
  offsetY: number;
}>;

type RenderBounds = Readonly<{ left: number; top: number; right: number; bottom: number }>;

function validateSource({ width, height, data }: PixelImage): void {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height)
    || width < 1 || height < 1 || data.length !== width * height * 4) {
    throw new RangeError("Dimensions ou données RGBA invalides.");
  }
}

export function resolveRenderFrame(source: PixelImage, frame?: RenderFrame): RenderFrame {
  validateSource(source);
  if (frame === undefined) {
    return { width: source.width, height: source.height, scale: 1, offsetX: 0, offsetY: 0 };
  }
  const { width, height, scale, offsetX, offsetY } = frame;
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height)
    || width < 1 || height < 1 || !Number.isSafeInteger(width * height * 4)
    || !(scale > 0) || !Number.isFinite(scale) || !Number.isFinite(offsetX) || !Number.isFinite(offsetY)) {
    throw new RangeError("Cadre de destination invalide.");
  }
  return frame;
}

function projectVisiblePixels(
  { width, height, data }: PixelImage,
  transform: CompiledExpression,
  visit: (x: number, y: number, from: number) => void,
): number {
  const centerX = (width - 1) / 2;
  const centerY = (height - 1) / 2;
  const scale = Math.max(width, height) / 2;
  let invalid = 0;

  for (let y = 0; y < height; y += 1) {
    const im = (centerY - y) / scale;
    for (let x = 0; x < width; x += 1) {
      const from = (y * width + x) * 4;
      if (data[from + 3] === 0) continue;
      const point = transform.evaluate({ re: (x - centerX) / scale, im });
      if (point === null || !isFiniteComplex(point)) {
        invalid += 1;
        continue;
      }
      visit(centerX + point.re * scale, centerY - point.im * scale, from);
    }
  }
  return invalid;
}

/** Unrounded extents of the projected visible pixels, before any destination clipping. */
export function measureDirectBounds(source: PixelImage, transform: CompiledExpression): RenderBounds | null {
  validateSource(source);
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  projectVisiblePixels(source, transform, (x, y) => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    left = Math.min(left, x - 0.5);
    top = Math.min(top, y - 0.5);
    right = Math.max(right, x + 0.5);
    bottom = Math.max(bottom, y + 0.5);
  });
  return left === Infinity ? null : { left, top, right, bottom };
}

export function renderDirect(source: PixelImage, transform: CompiledExpression, frame?: RenderFrame): DirectRender {
  const { width, height, scale, offsetX, offsetY } = resolveRenderFrame(source, frame);
  const data = new Uint8ClampedArray(width * height * 4);
  const sourceScale = Math.max(source.width, source.height) / 2;
  // Stabilise les demi-pixels après le passage en coordonnées complexes.
  const roundingTolerance = Number.EPSILON * sourceScale * 2 * scale;
  let outside = 0;
  let collisions = 0;

  const invalid = projectVisiblePixels(source, transform, (x, y, from) => {
    const destX = Math.round((frame === undefined ? x : x * scale + offsetX) + roundingTolerance);
    const destY = Math.round((frame === undefined ? y : y * scale + offsetY) + roundingTolerance);
    if (destX < 0 || destX >= width || destY < 0 || destY >= height) {
      outside += 1;
      return;
    }
    const to = (destY * width + destX) * 4;
    if (data[to + 3] !== 0) {
      collisions += 1;
      return;
    }
    data[to] = source.data[from];
    data[to + 1] = source.data[from + 1];
    data[to + 2] = source.data[from + 2];
    data[to + 3] = source.data[from + 3];
  });

  return { width, height, data, invalid, outside, collisions };
}
