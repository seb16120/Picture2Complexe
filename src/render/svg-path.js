const commandSize = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, A: 7 };
const position = (x, y) => ({ x, y });

export function svgLine(start, end) {
  return { start, end, linear: true, pointAt: (t) => position(start.x + (end.x - start.x) * t, start.y + (end.y - start.y) * t) };
}

function bezier(points) {
  return {
    start: points[0],
    end: points.at(-1),
    extrema(project) {
      const values = points.map(project);
      const differences = values.slice(1).map((value, index) => value - values[index]);
      const [first, second, third] = differences;
      const slope = second - first;
      if (third === undefined) return slope === 0 ? [] : [-first / slope];
      const quadratic = third - second - slope;
      const linear = 2 * slope;
      if (quadratic === 0) return linear === 0 ? [] : [-first / linear];
      const discriminant = linear * linear - 4 * quadratic * first;
      if (discriminant < 0) return [];
      const root = Math.sqrt(discriminant);
      const q = -(linear + (linear < 0 ? -root : root)) / 2;
      return q === 0 ? [0] : [q / quadratic, first / q];
    },
    pointAt(t) {
      const s = 1 - t;
      const weights = points.length === 3
        ? [s * s, 2 * s * t, t * t]
        : [s * s * s, 3 * s * s * t, 3 * s * t * t, t * t * t];
      return points.reduce((p, q, i) => position(p.x + q.x * weights[i], p.y + q.y * weights[i]), position(0, 0));
    },
  };
}

function svgArc(start, end, [radiusX, radiusY, rotation, large, sweep]) {
  let rx = Math.abs(radiusX);
  let ry = Math.abs(radiusY);
  if (rx === 0 || ry === 0 || (start.x === end.x && start.y === end.y)) return svgLine(start, end);

  const angle = (rotation % 360) * Math.PI / 180;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const dx = (start.x - end.x) / 2;
  const dy = (start.y - end.y) / 2;
  const x = cos * dx + sin * dy;
  const y = -sin * dx + cos * dy;
  const stretch = Math.max(1, Math.hypot(x / rx, y / ry));
  rx *= stretch;
  ry *= stretch;
  const norm = (x / rx) ** 2 + (y / ry) ** 2;
  const centerFactor = (large === sweep ? -1 : 1) * Math.sqrt(Math.max(0, 1 / norm - 1));
  const cx = centerFactor * rx * y / ry;
  const cy = -centerFactor * ry * x / rx;
  const from = Math.atan2((y - cy) / ry, (x - cx) / rx);
  const to = Math.atan2((-y - cy) / ry, (-x - cx) / rx);
  const turn = 2 * Math.PI;
  const difference = sweep ? (to - from + turn) % turn : -((from - to + turn) % turn);
  const centerX = cos * cx - sin * cy + (start.x + end.x) / 2;
  const centerY = sin * cx + cos * cy + (start.y + end.y) / 2;
  return {
    start, end,
    extrema(project) {
      const a = project(position(cos * rx, sin * rx));
      const b = project(position(-sin * ry, cos * ry));
      const angle = Math.atan2(b, a);
      const distance = (theta) => {
        const travel = difference > 0 ? theta - from : from - theta;
        return ((travel % turn + turn) % turn) / Math.abs(difference);
      };
      return [distance(angle), distance(angle + Math.PI)];
    },
    pointAt(t) {
      if (t === 0) return start;
      if (t === 1) return end;
      const theta = from + difference * t;
      const u = rx * Math.cos(theta);
      const v = ry * Math.sin(theta);
      return position(centerX + cos * u - sin * v, centerY + sin * u + cos * v);
    },
  };
}

function cross(a, b, c) {
  return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
}

function segmentsIntersect(a, b) {
  for (const axis of ["x", "y"]) {
    const aMin = Math.min(a.start[axis], a.end[axis]);
    const aMax = Math.max(a.start[axis], a.end[axis]);
    const bMin = Math.min(b.start[axis], b.end[axis]);
    const bMax = Math.max(b.start[axis], b.end[axis]);
    if (aMax < bMin || bMax < aMin) return false;
  }
  const sameSide = (edge, other) => {
    const start = cross(edge.start, edge.end, other.start);
    const end = cross(edge.start, edge.end, other.end);
    return (start > 0 && end > 0) || (start < 0 && end < 0);
  };
  return !sameSide(a, b) && !sameSide(b, a);
}

export function isSimpleClosedPolygon(paths) {
  const [path] = paths;
  // Keep the pairwise intersection check bounded for complex imports.
  if (paths.length !== 1 || !path.closed || path.segments.length > 512
    || !path.segments.every((segment) => segment.linear)) return false;
  const edges = path.segments.filter(({ start, end }) => start.x !== end.x || start.y !== end.y);
  if (edges.length < 3) return false;
  for (const [index, edge] of edges.entries()) {
    const next = edges[(index + 1) % edges.length];
    if (cross(edge.start, edge.end, next.end) === 0) {
      const dot = (edge.end.x - edge.start.x) * (next.end.x - next.start.x)
        + (edge.end.y - edge.start.y) * (next.end.y - next.start.y);
      if (dot < 0) return false;
    }
    const limit = index === 0 ? edges.length - 1 : edges.length;
    for (let other = index + 2; other < limit; other++) {
      if (segmentsIntersect(edge, edges[other])) return false;
    }
  }
  return true;
}

export function parseSvgPath(data) {
  const number = /[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?/iy;
  const skip = /[\s,]*/y;
  let offset = 0;
  let command = "";
  let current = position(0, 0);
  let subpath;
  let previous = "";
  let control;
  const subpaths = [];

  function skipWhitespace() {
    skip.lastIndex = offset;
    offset += skip.exec(data)[0].length;
  }

  function readNumber(flag) {
    skipWhitespace();
    if (flag) {
      if (data[offset] !== "0" && data[offset] !== "1") throw new Error("Indicateur d’arc SVG invalide.");
      return Number(data[offset++]);
    }
    number.lastIndex = offset;
    const token = number.exec(data);
    if (!token || !Number.isFinite(Number(token[0]))) throw new Error("Coordonnée SVG invalide.");
    offset = number.lastIndex;
    return Number(token[0]);
  }

  function begin(point) {
    subpath = { start: point, segments: [], closed: false };
    subpaths.push(subpath);
  }

  for (;;) {
    skipWhitespace();
    if (offset === data.length) break;
    if (/[a-z]/i.test(data[offset])) command = data[offset++];
    const kind = command.toUpperCase();
    if (kind === "Z") {
      if (!subpath || subpath.closed) throw new Error("Fermeture de tracé SVG invalide.");
      if (current.x !== subpath.start.x || current.y !== subpath.start.y) {
        subpath.segments.push(svgLine(current, subpath.start));
      }
      subpath.closed = true;
      current = subpath.start;
      command = "";
      previous = "Z";
      continue;
    }
    if (!Object.hasOwn(commandSize, kind) || (!subpath && kind !== "M")) throw new Error("Commande de tracé SVG invalide.");
    const args = Array.from({ length: commandSize[kind] }, (_, i) => readNumber(kind === "A" && (i === 3 || i === 4)));
    const relative = command !== kind;
    const origin = current;
    const point = (i) => position(args[i] + (relative ? origin.x : 0), args[i + 1] + (relative ? origin.y : 0));
    if (kind === "M") {
      current = point(0);
      begin(current);
      command = relative ? "l" : "L";
      previous = "M";
      continue;
    }
    if (subpath.closed) begin(current);
    let segment;
    const reflected = (accepted) => accepted.includes(previous)
      ? position(2 * current.x - control.x, 2 * current.y - control.y) : current;
    switch (kind) {
      case "L": segment = svgLine(current, point(0)); break;
      case "H": segment = svgLine(current, position(args[0] + (relative ? current.x : 0), current.y)); break;
      case "V": segment = svgLine(current, position(current.x, args[0] + (relative ? current.y : 0))); break;
      case "C": segment = bezier([current, point(0), point(2), point(4)]); control = point(2); break;
      case "S": segment = bezier([current, reflected("CS"), point(0), point(2)]); control = point(0); break;
      case "Q": segment = bezier([current, point(0), point(2)]); control = point(0); break;
      case "T": control = reflected("QT"); segment = bezier([current, control, point(0)]); break;
      case "A": segment = svgArc(current, point(5), args); break;
    }
    subpath.segments.push(segment);
    current = segment.end;
    previous = kind;
  }
  return subpaths.filter((path) => path.segments.length > 0);
}
