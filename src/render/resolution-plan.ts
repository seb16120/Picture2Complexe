type TileBounds = Readonly<{ x: number; y: number; width: number; height: number }>;

export type ResolutionTile = TileBounds & Readonly<{
  scale: 1 | 2 | 4 | null;
  maxDemand: number | null;
  status: "known" | "partial" | "unknown";
  demandCapped: boolean;
  limit: "tile-budget" | "time-budget" | "minimum-size" | null;
}>;

export type ResolutionPlanOptions = Readonly<{
  minTileSize?: number;
  maxTileSize?: number;
  relativeVariation?: number;
  maxTiles?: number;
  timeBudgetMs?: number;
  previousTiles?: readonly ResolutionTile[];
  hysteresis?: number;
}>;

export type ResolutionPlan = Readonly<{
  tiles: readonly ResolutionTile[];
  sampleCount: number;
  tileLimitReached: boolean;
  timeLimitReached: boolean;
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

function probeTile(tile: TileBounds, sample: (x: number, y: number) => number | null | undefined) {
  let minimum = Infinity;
  let maximum = -Infinity;
  let missing = false;

  for (const y of probeAxis(tile.y, tile.height)) {
    for (const x of probeAxis(tile.x, tile.width)) {
      const value = sample(x, y);
      if (value === undefined) {
        const status = maximum === -Infinity ? "unknown" : "partial";
        return { minimum, maximum, status, interrupted: true } as const;
      }
      if (value === null) {
        missing = true;
      } else {
        minimum = Math.min(minimum, value);
        maximum = Math.max(maximum, value);
      }
    }
  }

  const status = maximum === -Infinity ? "unknown" : missing ? "partial" : "known";
  return { minimum, maximum, status, interrupted: false } as const;
}

function baseTiles(width: number, height: number, minSize: number, maxSize: number, budget: number): TileBounds[] {
  const columns = Math.ceil(width / maxSize);
  const rows = Math.ceil(height / maxSize);
  if (columns > Math.floor(budget / rows)
    || (columns > 1 && Math.floor(width / columns) < minSize)
    || (rows > 1 && Math.floor(height / rows) < minSize)) return [{ x: 0, y: 0, width, height }];

  const tiles: TileBounds[] = [];
  let y = 0;
  for (let row = 0; row < rows; row += 1) {
    const tileHeight = Math.floor(height / rows) + Number(row < height % rows);
    let x = 0;
    for (let column = 0; column < columns; column += 1) {
      const tileWidth = Math.floor(width / columns) + Number(column < width % columns);
      tiles.push({ x, y, width: tileWidth, height: tileHeight });
      x += tileWidth;
    }
    y += tileHeight;
  }
  return tiles;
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
  const timeBudgetMs = options.timeBudgetMs;
  if (!isPositiveInteger(minTileSize) || !isPositiveInteger(maxTileSize) || minTileSize > maxTileSize
    || !isPositiveInteger(maxTiles) || !(relativeVariation >= 0 && relativeVariation <= 1)
    || !(hysteresis >= 0 && hysteresis < 1)
    || (timeBudgetMs !== undefined && (!Number.isFinite(timeBudgetMs) || timeBudgetMs < 0))) {
    throw new RangeError("Options du plan de résolution invalides.");
  }

  // Reserve a little time to return the remaining geometry after stopping probes.
  const deadline = timeBudgetMs === undefined ? undefined
    : performance.now() + timeBudgetMs - Math.min(12, timeBudgetMs * 0.05);
  const outOfTime = () => deadline !== undefined && performance.now() >= deadline;
  const previous = new Map(options.previousTiles?.map((tile) => [boundsKey(tile), tile.scale]));
  const cache = new Map<string, number | null>();
  function sampleOnce(x: number, y: number): number | null | undefined {
    const key = x + "," + y;
    const existing = cache.get(key);
    if (existing !== undefined) return existing;
    if (outOfTime()) return undefined;
    const observed = sample(x, y);
    const demand = observed !== null && Number.isFinite(observed) && observed >= 0 ? observed : null;
    cache.set(key, demand);
    return demand;
  }

  const pending = baseTiles(width, height, minTileSize, maxTileSize, maxTiles);
  const tiles: ResolutionTile[] = [];
  let leafCount = pending.length;
  let tileLimitReached = false;
  let timeLimitReached = false;

  for (let index = 0; index < pending.length; index += 1) {
    const tile = pending[index];
    if (timeLimitReached || outOfTime()) {
      timeLimitReached = true;
      tiles.push({ ...tile, scale: null, maxDemand: null, status: "unknown", demandCapped: false, limit: "time-budget" });
      continue;
    }

    const { minimum, maximum, status, interrupted } = probeTile(tile, sampleOnce);
    const hasVariation = maximum > 0 && (maximum - minimum) / maximum > relativeVariation;
    const refineDemand = status === "partial" || hasVariation;
    const refineX = refineDemand || tile.width > maxTileSize;
    const refineY = refineDemand || tile.height > maxTileSize;
    let splitX = refineX && Math.floor(tile.width / 2) >= minTileSize;
    let splitY = refineY && Math.floor(tile.height / 2) >= minTileSize;
    const canSplit = splitX || splitY;

    const canRefine = canSplit && leafCount < maxTiles;
    timeLimitReached = interrupted || (canRefine && outOfTime());
    if (canRefine && !timeLimitReached) {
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

    const limit = timeLimitReached ? "time-budget"
      : canSplit ? "tile-budget" : refineX || refineY ? "minimum-size" : null;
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

  return { tiles, sampleCount: cache.size, tileLimitReached, timeLimitReached };
}
