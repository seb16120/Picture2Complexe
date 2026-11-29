import type { CompiledExpression } from "../expression/index.ts";
import { measureDemandAt } from "../math/resolution.ts";
import { planDemandTiles } from "./resolution-plan.ts";
import type { ResolutionPlanOptions } from "./resolution-plan.ts";

export function planImageResolution(
  transform: CompiledExpression,
  width: number,
  height: number,
  targetPixelsPerUnit = Math.max(width, height) / 2,
  options?: ResolutionPlanOptions,
) {
  if (!Number.isFinite(targetPixelsPerUnit) || targetPixelsPerUnit <= 0) {
    throw new RangeError("Échelle de destination invalide.");
  }

  const centerX = (width - 1) / 2;
  const centerY = (height - 1) / 2;
  const sourcePixelsPerUnit = Math.max(width, height) / 2;
  return planDemandTiles(width, height, (x, y) => {
    const demand = measureDemandAt(transform, {
      re: (x - centerX) / sourcePixelsPerUnit,
      im: (centerY - y) / sourcePixelsPerUnit,
    }, sourcePixelsPerUnit, targetPixelsPerUnit);
    return demand?.max ?? null;
  }, options);
}
