const probes = [0.25, 0.5, 0.75];

function closePoints(a, b, epsilon) {
  return Math.hypot(a.x - b.x, a.y - b.y) <= epsilon;
}

function linearEnough(samples, tolerance) {
  if (samples.some((sample) => sample === null)) return false;
  const start = samples[0].output;
  const end = samples[4].output;
  return probes.every((t, index) => closePoints(samples[index + 1].output, {
    x: (1 - t) * start.x + t * end.x,
    y: (1 - t) * start.y + t * end.y,
  }, tolerance));
}

function sourceLength(samples) {
  let length = 0;
  for (let index = 1; index < samples.length; index++) {
    const { input: start } = samples[index - 1];
    const { input: end } = samples[index];
    length += Math.hypot(end.x - start.x, end.y - start.y);
  }
  return length;
}

function samePoint(a, b) {
  return a.x === b.x && a.y === b.y;
}

function appendPoint(fragment, point) {
  const last = fragment.at(-1);
  if (fragment.length >= 2 && samePoint(last, point)) return;
  // Merge only exactly collinear steps in the same direction.
  if (fragment.length >= 2) {
    const before = fragment.at(-2);
    const dx = last.x - before.x;
    const dy = last.y - before.y;
    const nextX = point.x - last.x;
    const nextY = point.y - last.y;
    if ((dx !== 0 || dy !== 0) && dx * nextY - dy * nextX === 0 && dx * nextX + dy * nextY >= 0) {
      fragment[fragment.length - 1] = point;
      return;
    }
  }
  fragment.push(point);
}

/**
 * Subpaths describe the authored strokes. A closed subpath includes its source closing segment.
 * Traces with a detected break have no fill path. Samples cannot prove continuity at arbitrary frequencies.
 */
export function warpSvgSubpaths(subpaths, transform, viewport, options = {}) {
  const { x = 0, y = 0, width, height } = viewport;
  const extent = Math.max(width, height);
  const {
    tolerance = 0.35,
    maxDepth = 16,
    maxSamples = 60_000,
    maxExtent = Math.min(Number.MAX_VALUE, 64 * extent),
  } = options;
  const centerX = x + width / 2;
  const centerY = y + height / 2;
  const scale = extent / 2;
  if (![x, y, width, height, centerX, centerY].every(Number.isFinite) || width <= 0 || height <= 0 || scale === 0) {
    throw new RangeError("Viewport SVG invalide.");
  }
  if (!Number.isFinite(tolerance) || tolerance <= 0 || !Number.isFinite(maxExtent) || maxExtent <= 0
    || !Number.isSafeInteger(maxDepth) || maxDepth < 0 || !Number.isSafeInteger(maxSamples) || maxSamples < 1) {
    throw new RangeError("Paramètres de subdivision SVG invalides.");
  }

  const joinTolerance = tolerance / 1024;
  const stats = { samples: 0, lineSegments: 0, breaks: 0, invalidSamples: 0, truncated: false };
  const commands = [];
  let bounds = null;
  let canFill = true;

  function sample(segment, t) {
    if (stats.samples === maxSamples) {
      stats.truncated = true;
      return null;
    }
    stats.samples++;
    const input = segment.pointAt(t);
    if (Number.isFinite(input?.x) && Number.isFinite(input?.y)) {
      const re = (input.x - centerX) / scale;
      const im = (centerY - input.y) / scale;
      if (Number.isFinite(re) && Number.isFinite(im)) {
        const mapped = transform.evaluate({ re, im });
        const dx = mapped?.re * scale;
        const dy = -mapped?.im * scale;
        const output = { x: centerX + dx, y: centerY + dy };
        if (Math.abs(dx) <= maxExtent && Math.abs(dy) <= maxExtent
          && Number.isFinite(output.x) && Number.isFinite(output.y)) {
          return { input: { x: input.x, y: input.y }, output };
        }
      }
    }
    stats.invalidSamples++;
    return null;
  }

  function writePoint(command, point) {
    const x = Number(point.x.toPrecision(15));
    const y = Number(point.y.toPrecision(15));
    if (bounds === null) bounds = { left: x, top: y, right: x, bottom: y };
    else {
      bounds.left = Math.min(bounds.left, x);
      bounds.top = Math.min(bounds.top, y);
      bounds.right = Math.max(bounds.right, x);
      bounds.bottom = Math.max(bounds.bottom, y);
    }
    commands.push(command + x + " " + y);
  }

  for (const { segments, closed } of subpaths) {
    if (!segments.length) continue;

    const fragments = [];
    let fragment = null;
    let inGap = false;
    let continuous = true;

    function cut() {
      fragment = null;
      continuous = false;
      if (!inGap) stats.breaks++;
      inGap = true;
    }

    function emit(start, end) {
      if (fragment && !closePoints(fragment.at(-1), start, joinTolerance)) cut();
      if (!fragment) {
        fragment = [start];
        fragments.push(fragment);
      }
      inGap = false;
      appendPoint(fragment, end);
    }

    function subdivide(segment, start, end, a, midpoint, b, depth) {
      const middle = (start + end) / 2;
      const quarter = sample(segment, (start + middle) / 2);
      const threeQuarters = sample(segment, (middle + end) / 2);
      const samples = [a, quarter, midpoint, threeQuarters, b];
      if (samples.every((point) => point === null)) {
        cut();
        return;
      }

      const flat = linearEnough(samples, tolerance);
      // Probe long input curves even when the first mapped points happen to agree.
      if (flat && sourceLength(samples) <= extent / 8) {
        emit(a.output, b.output);
        return;
      }
      if (depth >= maxDepth || stats.samples === maxSamples || middle === start || middle === end) {
        stats.truncated = true;
        if (flat) emit(a.output, b.output);
        else cut();
        return;
      }

      subdivide(segment, start, middle, a, quarter, midpoint, depth + 1);
      subdivide(segment, middle, end, midpoint, threeQuarters, b, depth + 1);
    }

    for (const segment of segments) {
      if (stats.samples === maxSamples) {
        stats.truncated = true;
        cut();
        break;
      }
      const a = sample(segment, 0);
      const middle = sample(segment, 0.5);
      const b = sample(segment, 1);
      subdivide(segment, 0, 1, a, middle, b, 0);
    }

    if (closed && continuous && fragments.length) {
      const points = fragments[0];
      if (!closePoints(points[0], points.at(-1), joinTolerance)) cut();
    }

    if (closed && !continuous && fragments.length > 1) {
      // Preserve the real stroke join where the original loop starts.
      const first = fragments[0];
      const last = fragments.at(-1);
      if (closePoints(first[0], last.at(-1), joinTolerance)) {
        for (let index = 1; index < first.length; index++) appendPoint(last, first[index]);
        fragments.shift();
      }
    }

    const emitClose = Boolean(closed && continuous && fragments.length);
    if (!emitClose) canFill = false;
    for (const points of fragments) {
      const omitLast = emitClose && points.length > 2 && samePoint(points[0], points.at(-1));
      writePoint("M", points[0]);
      for (const point of omitLast ? points.slice(1, -1) : points.slice(1)) {
        writePoint("L", point);
        stats.lineSegments++;
      }
      if (emitClose) {
        commands.push("Z");
        if (omitLast) stats.lineSegments++;
      }
    }
  }

  const d = commands.join(" ");
  return { d, fillD: canFill ? d : "", bounds, stats };
}
