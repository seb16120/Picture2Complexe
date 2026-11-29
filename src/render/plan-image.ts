import type { CompiledExpression } from "../expression/index.ts";
import { measureDemandAt } from "../math/resolution.ts";
import { planDemandTiles } from "./resolution-plan.ts";
import type { ResolutionPlanOptions } from "./resolution-plan.ts";

const targetTileSize = 128;
const standardPlanTimeMs = 333;
const max8kPlanTimeMs = 500;
const uhd8kPixels = 7680 * 4320;
const max8kTiles = (8192 / targetTileSize) * Math.ceil(4320 / targetTileSize);

function imageTileBudget(width: number, height: number, tileSize: number): number {
  const pixels = width * height;
  if (pixels <= 3_000_000) return 2048;
  if (pixels <= 12_000_000) return 1024;
  return Math.min(max8kTiles, Math.ceil(width / tileSize) * Math.ceil(height / tileSize));
}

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

  const maxTileSize = options?.maxTileSize ?? Math.max(targetTileSize, options?.minTileSize ?? 0);
  const maxTiles = options?.maxTiles ?? imageTileBudget(width, height, maxTileSize);
  const maxPlanTimeMs = width * height >= uhd8kPixels ? max8kPlanTimeMs : standardPlanTimeMs;
  const requestedTime = options?.timeBudgetMs ?? maxPlanTimeMs;
  const timeBudgetMs = Number.isFinite(requestedTime) ? Math.min(requestedTime, maxPlanTimeMs) : requestedTime;
  const centerX = (width - 1) / 2;
  const centerY = (height - 1) / 2;
  const sourcePixelsPerUnit = Math.max(width, height) / 2;
  return planDemandTiles(width, height, (x, y) => {
    const demand = measureDemandAt(transform, {
      re: (x - centerX) / sourcePixelsPerUnit,
      im: (centerY - y) / sourcePixelsPerUnit,
    }, sourcePixelsPerUnit, targetPixelsPerUnit);
    return demand?.max ?? null;
  }, { ...options, maxTileSize, maxTiles, timeBudgetMs });
}
