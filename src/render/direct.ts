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

export function renderDirect(source: PixelImage, transform: CompiledExpression): DirectRender {
  const { width, height } = source;
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height)
    || width < 1 || height < 1 || source.data.length !== width * height * 4) {
    throw new RangeError("Dimensions ou données RGBA invalides.");
  }

  const data = new Uint8ClampedArray(source.data.length);
  const centerX = (width - 1) / 2;
  const centerY = (height - 1) / 2;
  const scale = Math.max(width, height) / 2;
  // Stabilise les demi-pixels après le passage en coordonnées complexes.
  const roundingTolerance = Number.EPSILON * scale * 2;
  let invalid = 0;
  let outside = 0;
  let collisions = 0;

  for (let y = 0; y < height; y += 1) {
    const im = (centerY - y) / scale;
    for (let x = 0; x < width; x += 1) {
      const from = (y * width + x) * 4;
      const alpha = source.data[from + 3];
      if (alpha === 0) continue;

      const point = transform.evaluate({ re: (x - centerX) / scale, im });
      if (point === null || !isFiniteComplex(point)) {
        invalid += 1;
        continue;
      }

      const destX = Math.round(centerX + point.re * scale + roundingTolerance);
      const destY = Math.round(centerY - point.im * scale + roundingTolerance);
      if (destX < 0 || destX >= width || destY < 0 || destY >= height) {
        outside += 1;
        continue;
      }

      const to = (destY * width + destX) * 4;
      if (data[to + 3] !== 0) {
        collisions += 1;
        continue;
      }

      data[to] = source.data[from];
      data[to + 1] = source.data[from + 1];
      data[to + 2] = source.data[from + 2];
      data[to + 3] = alpha;
    }
  }

  return { width, height, data, invalid, outside, collisions };
}
