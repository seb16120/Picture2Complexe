import { estimateJacobian } from "./jacobian.ts";
import { measurePixelDemand } from "./pixel-demand.ts";
import type { CompiledExpression } from "../expression/index.ts";
import type { Complex } from "./complex.ts";

export function measureDemandAt(
  transform: CompiledExpression,
  z: Complex,
  sourcePixelsPerUnit: number,
  targetPixelsPerUnit: number,
) {
  if (!Number.isFinite(targetPixelsPerUnit) || targetPixelsPerUnit <= 0) return null;
  const jacobian = estimateJacobian(transform, z, sourcePixelsPerUnit);
  return jacobian === null ? null : measurePixelDemand(jacobian, sourcePixelsPerUnit, targetPixelsPerUnit);
}
