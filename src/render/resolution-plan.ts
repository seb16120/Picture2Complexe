type TileBounds = Readonly<{ x: number; y: number; width: number; height: number }>;

export type ResolutionTile = TileBounds & Readonly<{
  scale: 1 | 2 | 4 | null;
  maxDemand: number | null;
  status: "known" | "partial" | "unknown";
  demandCapped: boolean;
  limit: "tile-budget" | "minimum-size" | null;
}>;

export type ResolutionPlanOptions = Readonly<{
  minTileSize?: number;
  maxTileSize?: number;
  relativeVariation?: number;
  maxTiles?: number;
  previousTiles?: readonly ResolutionTile[];
  hysteresis?: number;
}>;

export type ResolutionPlan = Readonly<{
  tiles: readonly ResolutionTile[];
  sampleCount: number;
  tileLimitReached: boolean;
}>;

type DemandSample = (x: number, y: number) => number | null;

function isPositiveInteger(value: number): boolean {
  return Number.isSafeInteger(value) && value > 0;
}

function boundsKey({ x, y, width, height }: TileBounds): string {
  return [x, y, width, height].join(",");
}

function probeAxis(start: number, size: number): number[] {
  const end = start + size - 1;
  return size > 2 ? [start, start + Math.floor((size - 1) / 2), end] : size === 2 ? [start, end] : [start];
}

function probeTile(tile: TileBounds, sample: DemandSample) {
  let minimum = Infinity;
  let maximum = -Infinity;
  let missing = false;

  for (const y of probeAxis(tile.y, tile.height)) {
    for (const x of probeAxis(tile.x, tile.width)) {
      const value = sample(x, y);
      if (value === null) {
        missing = true;
      } else {
        minimum = Math.min(minimum, value);
        maximum = Math.max(maximum, value);
      }
    }
  }

  const status = maximum === -Infinity ? "unknown" : missing ? "partial" : "known";
  return { minimum, maximum, status } as const;
}

function splitTile(tile: TileBounds, splitX: boolean, splitY: boolean): TileBounds[] {
  const left = Math.floor(tile.width / 2);
  const top = Math.floor(tile.height / 2);
  const widths = splitX ? [left, tile.width - left] : [tile.width];
  const heights = splitY ? [top, tile.height - top] : [tile.height];
  const children: TileBounds[] = [];
  let y = tile.y;
  for (const height of heights) {
    let x = tile.x;
    for (const width of widths) {
      children.push({ x, y, width, height });
      x += width;
    }
    y += height;
  }
  return children;
}

function aboveDemandThreshold(demand: number, threshold: number): boolean {
  return demand > threshold * (1 + 1e-7);
}

function demandScale(
  demand: number, previous: ResolutionTile["scale"] | undefined, hysteresis: number,
): 1 | 2 | 4 {
  // Compare only tiles with identical bounds and leave an interval around each previous threshold.
  const first = previous == null ? 1 : previous === 1 ? 1 + hysteresis : 1 - hysteresis;
  const second = previous == null ? 2 : previous === 4 ? 2 * (1 - hysteresis) : 2 * (1 + hysteresis);
  if (!aboveDemandThreshold(demand, first)) return 1;
  return aboveDemandThreshold(demand, second) ? 4 : 2;
}

/**
 * Covers the source with nonoverlapping half-open rectangles.
 * Status and maximum demand describe the observed probes, with up to nine samples per visited rectangle.
 */
export function planDemandTiles(
  width: number, height: number, sample: DemandSample, options: ResolutionPlanOptions = {},
): ResolutionPlan {
  if (!isPositiveInteger(width) || !isPositiveInteger(height)) throw new RangeError("Dimensions du plan invalides.");

  const minTileSize = options.minTileSize ?? Math.min(16, options.maxTileSize ?? 16);
  const maxTileSize = options.maxTileSize ?? Math.max(128, minTileSize);
  const relativeVariation = options.relativeVariation ?? 0.25;
  const maxTiles = options.maxTiles ?? 256;
  const hysteresis = options.hysteresis ?? 0.1;
  if (!isPositiveInteger(minTileSize) || !isPositiveInteger(maxTileSize) || minTileSize > maxTileSize
    || !isPositiveInteger(maxTiles) || !(relativeVariation >= 0 && relativeVariation <= 1)
    || !(hysteresis >= 0 && hysteresis < 1)) {
    throw new RangeError("Options du plan de résolution invalides.");
  }

  const previous = new Map(options.previousTiles?.map((tile) => [boundsKey(tile), tile.scale]));
  const cache = new Map<string, number | null>();
  function sampleOnce(x: number, y: number): number | null {
    const key = x + "," + y;
    const existing = cache.get(key);
    if (existing !== undefined) return existing;
    const observed = sample(x, y);
    const demand = observed !== null && Number.isFinite(observed) && observed >= 0 ? observed : null;
    cache.set(key, demand);
    return demand;
  }

  const pending: TileBounds[] = [{ x: 0, y: 0, width, height }];
  const tiles: ResolutionTile[] = [];
  let leafCount = 1;
  let tileLimitReached = false;

  for (let index = 0; index < pending.length; index += 1) {
    const tile = pending[index];
    const { minimum, maximum, status } = probeTile(tile, sampleOnce);
    const hasVariation = maximum > 0 && (maximum - minimum) / maximum > relativeVariation;
    const refineDemand = status === "partial" || hasVariation;
    const refineX = refineDemand || tile.width > maxTileSize;
    const refineY = refineDemand || tile.height > maxTileSize;
    let splitX = refineX && Math.floor(tile.width / 2) >= minTileSize;
    let splitY = refineY && Math.floor(tile.height / 2) >= minTileSize;
    const canSplit = splitX || splitY;

    if (canSplit && leafCount < maxTiles) {
      // Replace one scheduled leaf with two or four children without exceeding the remaining budget.
      if (splitX && splitY && maxTiles - leafCount < 3) {
        splitX = tile.width >= tile.height;
        splitY = !splitX;
      }
      const children = splitTile(tile, splitX, splitY);
      leafCount += children.length - 1;
      pending.push(...children);
      continue;
    }

    const limit = canSplit ? "tile-budget" : refineX || refineY ? "minimum-size" : null;
    if (limit === "tile-budget") tileLimitReached = true;
    const maxDemand = status === "unknown" ? null : maximum;
    tiles.push({
      ...tile,
      scale: maxDemand === null ? null : demandScale(maxDemand, previous.get(boundsKey(tile)), hysteresis),
      maxDemand,
      status,
      demandCapped: maxDemand !== null && aboveDemandThreshold(maxDemand, 4),
      limit,
    });
  }

  return { tiles, sampleCount: cache.size, tileLimitReached };
}
