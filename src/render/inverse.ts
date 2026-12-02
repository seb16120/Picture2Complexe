import { compileExpression } from "../expression/index.ts";
import type { CompiledExpression } from "../expression/index.ts";
import { complex, isFiniteComplex, multiply } from "../math/complex.ts";
import { resolveRenderFrame } from "./direct.ts";
import type { DirectRender, PixelImage, RenderFrame } from "./direct.ts";
import { createPixelSampler } from "./interpolation.ts";
import type { InterpolationMethod } from "./interpolation.ts";

type InversePreset = CompiledExpression & Readonly<{ footprint: 1 | 2 }>;

const clockwise30 = complex(Math.cos(Math.PI / 6), -Math.sin(Math.PI / 6));
const inversePresets = new Map<string, InversePreset>([
  ["identity", { ...compileExpression("z"), footprint: 1 }],
  ["rotate90", { ...compileExpression("-i*z"), footprint: 1 }],
  ["rotate30", { evaluate: (z) => multiply(clockwise30, z), footprint: 1 }],
  ["shrink50", { ...compileExpression("2*z"), footprint: 2 }],
  ["rotate180", { ...compileExpression("-z"), footprint: 1 }],
  ["rotate270", { ...compileExpression("i*z"), footprint: 1 }],
  ["enlarge200", { ...compileExpression("z/2"), footprint: 1 }],
]);

export function getInversePreset(id: string): InversePreset | undefined {
  return inversePresets.get(id);
}

function snapPixelCoordinate(coordinate: number, tolerance: number): number {
  const nearestHalf = Math.round(coordinate * 2) / 2;
  return Math.abs(coordinate - nearestHalf) <= tolerance ? nearestHalf : coordinate;
}

export function renderInverse(
  source: PixelImage,
  inverse: CompiledExpression,
  method: InterpolationMethod,
  footprint: 1 | 2 = 1,
  frame?: RenderFrame,
): DirectRender {
  const { width, height, scale: frameScale, offsetX, offsetY } = resolveRenderFrame(source, frame);
  const sample = createPixelSampler(source, method, footprint);
  const data = new Uint8ClampedArray(width * height * 4);
  const centerX = (source.width - 1) / 2;
  const centerY = (source.height - 1) / 2;
  const scale = Math.max(source.width, source.height) / 2;
  // Preserve half-pixel boundary and nearest-neighbor ties after conversion through complex units.
  const roundingTolerance = 2 * Number.EPSILON * scale;
  let invalid = 0;
  let outside = 0;

  for (let y = 0; y < height; y += 1) {
    const fullY = frame === undefined ? y : (y - offsetY) / frameScale;
    const im = (centerY - fullY) / scale;
    for (let x = 0; x < width; x += 1) {
      const fullX = frame === undefined ? x : (x - offsetX) / frameScale;
      const re = (fullX - centerX) / scale;
      const point = frame === undefined || (Number.isFinite(re) && Number.isFinite(im))
        ? inverse.evaluate({ re, im }) : null;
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
