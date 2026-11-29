import { compileExpression } from "../expression/index.ts";
import type { CompiledExpression } from "../expression/index.ts";
import { complex, isFiniteComplex, multiply } from "../math/complex.ts";
import type { DirectRender, PixelImage } from "./direct.ts";
import { createPixelSampler } from "./interpolation.ts";
import type { InterpolationMethod } from "./interpolation.ts";

type InversePreset = CompiledExpression & Readonly<{ footprint: 1 | 2 }>;

const clockwise30 = complex(Math.cos(Math.PI / 6), -Math.sin(Math.PI / 6));
const inversePresets = new Map<string, InversePreset>([
  ["identity", { ...compileExpression("z"), footprint: 1 }],
  ["rotate90", { ...compileExpression("-i*z"), footprint: 1 }],
  ["rotate30", { evaluate: (z) => multiply(clockwise30, z), footprint: 1 }],
  ["shrink50", { ...compileExpression("2*z"), footprint: 2 }],
]);

export function getInversePreset(id: string): InversePreset | undefined {
  return inversePresets.get(id);
}

function snapPixelCoordinate(coordinate: number, tolerance: number): number {
  const nearestHalf = Math.round(coordinate * 2) / 2;
  return Math.abs(coordinate - nearestHalf) <= tolerance ? nearestHalf : coordinate;
}

export function renderInverse(
  source: PixelImage, inverse: CompiledExpression, method: InterpolationMethod, footprint: 1 | 2 = 1,
): DirectRender {
  const { width, height } = source;
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height)
    || width < 1 || height < 1 || source.data.length !== width * height * 4) {
    throw new RangeError("Dimensions ou données RGBA invalides.");
  }

  const sample = createPixelSampler(source, method, footprint);
  const data = new Uint8ClampedArray(source.data.length);
  const centerX = (width - 1) / 2;
  const centerY = (height - 1) / 2;
  const scale = Math.max(width, height) / 2;
  // Preserve half-pixel boundary and nearest-neighbor ties after conversion through complex units.
  const roundingTolerance = 2 * Number.EPSILON * scale;
  let invalid = 0;
  let outside = 0;

  for (let y = 0; y < height; y += 1) {
    const im = (centerY - y) / scale;
    for (let x = 0; x < width; x += 1) {
      const point = inverse.evaluate({ re: (x - centerX) / scale, im });
      if (point === null || !isFiniteComplex(point)) {
        invalid += 1;
        continue;
      }

      const sourceX = snapPixelCoordinate(centerX + point.re * scale, roundingTolerance);
      const sourceY = snapPixelCoordinate(centerY - point.im * scale, roundingTolerance);
      if (!sample(sourceX, sourceY, data, (y * width + x) * 4)) outside += 1;
    }
  }

  return { width, height, data, invalid, outside, collisions: 0 };
}
