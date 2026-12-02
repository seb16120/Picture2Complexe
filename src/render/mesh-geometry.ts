import type { CompiledExpression } from "../expression/index.ts";
import { isFiniteComplex } from "../math/complex.ts";

export type MeshOptions = Readonly<{
  baseStep?: number;
  minStep?: number;
  tolerance?: number;
  maxCells?: number;
  maxTriangles?: number;
  maxProbes?: number;
  deadline?: number;
}>;

type Bounds = Readonly<{ left: number; top: number; right: number; bottom: number }>;
type Point = Readonly<{ x: number; y: number }>;
type Assessment = Readonly<{ center: Point | null; error: number; unsafe: boolean; refine: boolean }>;
type Leaf = Bounds & { assessment?: Assessment };
type Probe = (x: number, y: number) => Point | null | undefined;

function positiveInteger(value: number): boolean {
  return Number.isSafeInteger(value) && value > 0;
}

function half(a: number, b: number): number {
  return a + (b - a) / 2;
}

function span(cell: Bounds): number {
  return Math.max(cell.right - cell.left, cell.bottom - cell.top);
}

function severeError(cell: Bounds, tolerance: number): number {
  return Math.max(4 * tolerance, 2 * span(cell));
}

function assess(cell: Bounds, probe: Probe, tolerance: number, parent?: Leaf): Assessment | undefined {
  const x = half(cell.left, cell.right);
  const y = half(cell.top, cell.bottom);
  const a = probe(cell.left, cell.top);
  const b = probe(cell.right, cell.top);
  const c = probe(cell.right, cell.bottom);
  const d = probe(cell.left, cell.bottom);
  const top = probe(x, cell.top);
  const right = probe(cell.right, y);
  const bottom = probe(x, cell.bottom);
  const left = probe(cell.left, y);
  const center = probe(x, y);
  const samples = [a, b, c, d, top, right, bottom, left, center];
  if (samples.includes(undefined)) return undefined;

  if (!a || !b || !c || !d || !top || !right || !bottom || !left || !center) {
    return { center: center ?? null, error: Infinity, unsafe: true, refine: samples.some((point) => point !== null) };
  }

  function deviation(point: Point, start: Point, end: Point): number {
    return Math.hypot(point.x - (0.5 * start.x + 0.5 * end.x), point.y - (0.5 * start.y + 0.5 * end.y));
  }

  // The mixed corner difference catches curvature along the fan diagonals
  // even when the center and all four edge midpoints agree.
  const mixed = Math.hypot(
    (a.x / 16 + c.x / 16) - (b.x / 16 + d.x / 16),
    (a.y / 16 + c.y / 16) - (b.y / 16 + d.y / 16),
  );
  const error = Math.max(
    mixed, deviation(top, a, b), deviation(right, b, c), deviation(bottom, c, d), deviation(left, d, a),
    Math.hypot(
      center.x - (0.25 * a.x + 0.25 * b.x + 0.25 * c.x + 0.25 * d.x),
      center.y - (0.25 * a.y + 0.25 * b.y + 0.25 * c.y + 0.25 * d.y),
    ),
  );

  // A jump that persists as the source cell shrinks is not ordinary curvature.
  const previous = parent?.assessment?.error;
  const persistentJump = previous !== undefined && Number.isFinite(previous) && parent !== undefined
    && span(cell) <= 0.75 * span(parent) && error > tolerance && error >= 0.75 * previous;
  return { center, error, unsafe: error > severeError(cell, tolerance) || persistentJump, refine: error > tolerance };
}

function subdivide(cell: Bounds, minStep: number): Leaf[] {
  const x = half(cell.left, cell.right);
  const y = half(cell.top, cell.bottom);
  const splitX = x > cell.left && x < cell.right && x - cell.left >= minStep && cell.right - x >= minStep;
  const splitY = y > cell.top && y < cell.bottom && y - cell.top >= minStep && cell.bottom - y >= minStep;
  if (!splitX && !splitY) return [];
  const xs = splitX ? [cell.left, x, cell.right] : [cell.left, cell.right];
  const ys = splitY ? [cell.top, y, cell.bottom] : [cell.top, cell.bottom];
  const children: Leaf[] = [];
  for (let row = 0; row < ys.length - 1; row += 1) {
    for (let column = 0; column < xs.length - 1; column += 1) {
      children.push({ left: xs[column], top: ys[row], right: xs[column + 1], bottom: ys[row + 1] });
    }
  }
  return children;
}

function addCorner(lines: Map<number, Set<number>>, fixed: number, along: number): void {
  let points = lines.get(fixed);
  if (!points) {
    points = new Set();
    lines.set(fixed, points);
  }
  points.add(along);
}

function sortedLines(lines: Map<number, Set<number>>): Map<number, number[]> {
  return new Map(Array.from(lines, ([fixed, points]) => [fixed, [...points].sort((a, b) => a - b)]));
}

function lowerBound(points: number[], value: number): number {
  let low = 0;
  let high = points.length;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    if (points[mid] < value) low = mid + 1;
    else high = mid;
  }
  return low;
}

function visitSide(points: number[], start: number, end: number, reverse: boolean, visit: (n: number) => void): void {
  const first = lowerBound(points, start);
  const last = lowerBound(points, end);
  // Include the starting corner of the directed edge, leaving its end to the next edge.
  if (reverse) {
    for (let i = last; i > first; i -= 1) visit(points[i]);
  } else {
    for (let i = first; i < last; i += 1) visit(points[i]);
  }
}

/**
 * Builds a conforming, piecewise-affine source mesh. Each triangle stores
 * [sourceX, sourceY, destinationX, destinationY] for its three vertices.
 * The deadline limits probes and refinement; assembling the retained mesh still takes time.
 * Finite probes can flag a pole or jump, but cannot certify that a cell has no singularity.
 */
export function buildWarpMesh(
  width: number, height: number, transform: CompiledExpression, options: MeshOptions = {},
): { triangles: Float64Array; limited: boolean; cells: number; probes: number; unknownCells: number; unknownArea: number } {
  const {
    baseStep = 64, minStep = 2, tolerance = 0.75, maxCells = 24_000, maxTriangles = 160_000,
    maxProbes = 120_000, deadline = Infinity,
  } = options;
  if (!positiveInteger(width) || !positiveInteger(height)) throw new RangeError("Dimensions du maillage invalides.");
  if (!positiveInteger(baseStep) || !positiveInteger(maxCells) || !positiveInteger(maxTriangles) || !positiveInteger(maxProbes)
    || !(minStep > 0 && Number.isFinite(minStep)) || !(tolerance > 0 && Number.isFinite(tolerance))
    || Number.isNaN(deadline)) {
    throw new RangeError("Options du maillage invalides.");
  }
  const expired = () => deadline !== Infinity && performance.now() >= deadline;
  if (maxTriangles < 4 || maxProbes < 9 || expired()) {
    return { triangles: new Float64Array(), limited: true, cells: 0, probes: 0, unknownCells: 1, unknownArea: width * height };
  }

  // Each T-junction inserted into a coarse side uses two fine corners, so a fan needs at most six triangles per leaf.
  const maxLeaves = Math.max(1, Math.floor(maxTriangles / 6));
  let step = baseStep;
  let columns = Math.ceil(width / step);
  let rows = Math.ceil(height / step);
  const rootLimit = Math.min(maxCells, maxLeaves);
  while (columns * rows > rootLimit || (2 * columns + 1) * (2 * rows + 1) > maxProbes) {
    step = Math.min(Math.max(width, height), 2 * step);
    columns = Math.ceil(width / step);
    rows = Math.ceil(height / step);
  }

  let limited = step !== baseStep;
  let cells = 0;
  let probes = 0;
  const samples = new Map<number, Map<number, Point | null>>();
  const centerX = (width - 1) / 2;
  const centerY = (height - 1) / 2;
  const scale = Math.max(width, height) / 2;

  const probe: Probe = (x, y) => {
    let line = samples.get(y);
    const cached = line?.get(x);
    if (cached !== undefined) return cached;
    if (probes >= maxProbes || expired()) return undefined;
    probes += 1;
    const point = transform.evaluate({ re: (x - centerX) / scale, im: (centerY - y) / scale });
    let mapped = null;
    if (point !== null && isFiniteComplex(point)) {
      const dx = centerX + point.re * scale;
      const dy = centerY - point.im * scale;
      if (Number.isFinite(dx) && Number.isFinite(dy)) mapped = { x: dx, y: dy };
    }
    if (!line) {
      line = new Map();
      samples.set(y, line);
    }
    line.set(x, mapped);
    return mapped;
  };

  const leaves = new Set<Leaf>();
  let candidates: Leaf[] = [];
  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < columns; column += 1) {
      const cell: Leaf = {
        left: column * step - 0.5, top: row * step - 0.5,
        right: Math.min((column + 1) * step, width) - 0.5,
        bottom: Math.min((row + 1) * step, height) - 0.5,
      };
      leaves.add(cell);
      if (expired() || probes >= maxProbes) {
        limited = true;
        continue;
      }
      cells += 1;
      cell.assessment = assess(cell, probe, tolerance);
      if (!cell.assessment) limited = true;
      if (cell.assessment?.refine) candidates.push(cell);
    }
  }

  // Finish a whole coarse pass before refining its leaves.
  while (candidates.length > 0) {
    if (expired() || probes >= maxProbes || cells >= maxCells || leaves.size >= maxLeaves) {
      limited = true;
      break;
    }
    candidates.sort((a, b) => {
      const first = a.assessment!;
      const second = b.assessment!;
      // Recover coverage first. Among discarded cells, a smaller error is more
      // likely to be resolved in one split. The safety checks remain unchanged.
      if (first.unsafe !== second.unsafe) return first.unsafe ? -1 : 1;
      if (first.error === second.error) return 0;
      if (first.unsafe) return first.error < second.error ? -1 : 1;
      return first.error > second.error ? -1 : 1;
    });
    const next: Leaf[] = [];
    for (const parent of candidates) {
      if (expired() || probes >= maxProbes) {
        limited = true;
        break;
      }
      const children = subdivide(parent, minStep);
      if (children.length === 0 || cells + children.length > maxCells
        || leaves.size + children.length - 1 > maxLeaves) {
        limited = true;
        continue;
      }
      for (const child of children) {
        cells += 1;
        child.assessment = assess(child, probe, tolerance, parent);
      }
      if (children.some((child) => !child.assessment)) {
        limited = true;
        break;
      }
      leaves.delete(parent);
      for (const child of children) {
        leaves.add(child);
        if (child.assessment?.refine) next.push(child);
      }
    }
    candidates = next;
  }

  const horizontal = new Map<number, Set<number>>();
  const vertical = new Map<number, Set<number>>();
  for (const { left, top, right, bottom } of leaves) {
    for (const y of [top, bottom]) {
      addCorner(horizontal, y, left);
      addCorner(horizontal, y, right);
    }
    for (const x of [left, right]) {
      addCorner(vertical, x, top);
      addCorner(vertical, x, bottom);
    }
  }
  const xs = sortedLines(horizontal);
  const ys = sortedLines(vertical);
  const triangles = new Float64Array(12 * Math.min(maxTriangles, 6 * leaves.size));
  let used = 0;
  let unknownCells = 0;
  let unknownArea = 0;
  const ordered = [...leaves].sort((a, b) => a.top - b.top || a.left - b.left);

  for (const cell of ordered) {
    const { left, top, right, bottom, assessment } = cell;
    if (assessment?.center && !assessment.unsafe) {
      const { center } = assessment;
      const ring: number[] = [];
      let valid = true;
      const threshold = severeError(cell, tolerance);
      function append(x: number, y: number, a: Point | null | undefined, b: Point | null | undefined, ratio: number) {
        const point = samples.get(y)?.get(x);
        if (!point || !a || !b
          || Math.hypot(point.x - ((1 - ratio) * a.x + ratio * b.x), point.y - ((1 - ratio) * a.y + ratio * b.y)) > threshold) {
          valid = false;
          return;
        }
        ring.push(x, y, point.x, point.y);
      }
      const a = samples.get(top)?.get(left);
      const b = samples.get(top)?.get(right);
      const c = samples.get(bottom)?.get(right);
      const d = samples.get(bottom)?.get(left);
      visitSide(xs.get(top)!, left, right, false, (x) => append(x, top, a, b, (x - left) / (right - left)));
      visitSide(ys.get(right)!, top, bottom, false, (y) => append(right, y, b, c, (y - top) / (bottom - top)));
      visitSide(xs.get(bottom)!, left, right, true, (x) => append(x, bottom, d, c, (x - left) / (right - left)));
      visitSide(ys.get(left)!, top, bottom, true, (y) => append(left, y, a, d, (y - top) / (bottom - top)));
      if (valid && used + 3 * ring.length <= triangles.length) {
        const cx = half(left, right);
        const cy = half(top, bottom);
        for (let start = 0; start < ring.length; start += 4) {
          const end = (start + 4) % ring.length;
          triangles[used++] = cx;
          triangles[used++] = cy;
          triangles[used++] = center.x;
          triangles[used++] = center.y;
          for (let component = 0; component < 4; component += 1) triangles[used++] = ring[start + component];
          for (let component = 0; component < 4; component += 1) triangles[used++] = ring[end + component];
        }
        continue;
      }
      if (valid) limited = true;
    }
    unknownCells += 1;
    unknownArea += (right - left) * (bottom - top);
  }

  return { triangles: triangles.subarray(0, used), limited, cells, probes, unknownCells, unknownArea };
}
