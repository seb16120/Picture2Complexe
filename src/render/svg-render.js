import { instruction } from "../expression/program.ts";
import { complex, divide, log, multiply, negate, power } from "../math/complex.ts";
import { svgViewport } from "../svg-import.js";
import { isSimpleClosedPolygon, parseSvgPath, svgLine } from "./svg-path.js";
import { warpSvgSubpaths } from "./svg-geometry.js";

const namespace = "http://www.w3.org/2000/svg";
const wholeFramePath = "__picture2complexe_frame__";
const inheritedNames = [
  "fill", "fill-opacity", "fill-rule", "stroke", "stroke-width", "stroke-opacity",
  "stroke-linecap", "stroke-linejoin", "stroke-miterlimit", "stroke-dasharray", "stroke-dashoffset", "visibility", "color",
];
const allowedStyles = new Set([...inheritedNames, "opacity", "display"]);
const shapeNames = new Set(["path", "rect", "circle", "ellipse", "line", "polyline", "polygon"]);
const escaped = (value) => String(value).replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;");
const attr = (name, value) => " " + name + '="' + escaped(value) + '"';
const read = (node, name) => (node.style?.getPropertyValue(name) || node.getAttribute(name) || "").trim();
const number = /[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?/gi;

export class UnsupportedVectorSvg extends Error {}

function unsupported(feature) {
  throw new UnsupportedVectorSvg(feature);
}

function shapeLength(node, name) {
  const value = read(node, name);
  if (value === "" || value === "auto") return 0;
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?(?:px)?$/i.test(value)) {
    unsupported("unités relatives de " + name);
  }
  const length = Number(value.replace(/px$/i, ""));
  if (!Number.isFinite(length)) throw new Error("Dimension SVG invalide.");
  return length;
}

function shapePath(node) {
  const name = node.localName;
  const length = (key) => shapeLength(node, key);
  if (name === "path") return read(node, "d");
  if (name === "polygon" || name === "polyline") {
    const source = read(node, "points");
    // The path parser also handles sign-separated numbers and rejects incomplete pairs.
    return source ? "M" + source + (name === "polygon" ? "Z" : "") : "";
  }
  if (name === "line") return "M" + length("x1") + " " + length("y1") + "L" + length("x2") + " " + length("y2");

  if (name === "circle" || name === "ellipse") {
    const x = length("cx");
    const y = length("cy");
    const rx = length(name === "circle" ? "r" : "rx");
    const ry = length(name === "circle" ? "r" : "ry");
    if (rx <= 0 || ry <= 0) return "";
    const arc = "A" + rx + " " + ry + " 0 0 1 ";
    return "M" + (x - rx) + " " + y + arc + (x + rx) + " " + y + arc + (x - rx) + " " + y + "Z";
  }

  const x = length("x");
  const y = length("y");
  const w = length("width");
  const h = length("height");
  if (w <= 0 || h <= 0) return "";
  const rx = Math.min(w / 2, Math.max(0, length(read(node, "rx") ? "rx" : "ry")));
  const ry = Math.min(h / 2, Math.max(0, length(read(node, "ry") ? "ry" : "rx")));
  if (!rx || !ry) return "M" + x + " " + y + "h" + w + "v" + h + "h" + -w + "Z";
  const arc = "A" + rx + " " + ry + " 0 0 1 ";
  return "M" + (x + rx) + " " + y + "H" + (x + w - rx) + arc + (x + w) + " " + (y + ry)
    + "V" + (y + h - ry) + arc + (x + w - rx) + " " + (y + h)
    + "H" + (x + rx) + arc + x + " " + (y + h - ry) + "V" + (y + ry) + arc + (x + rx) + " " + y + "Z";
}

function transformMatrix(node, parent) {
  const list = node.transform?.baseVal;
  let result = parent;
  for (let index = 0; index < (list?.numberOfItems ?? 0); index++) {
    const { a, b, c, d, e, f } = list.getItem(index).matrix;
    result = result.multiply(new DOMMatrix([a, b, c, d, e, f]));
  }
  return result;
}

function toViewport(svg, dimensions, viewport) {
  const box = dimensions.box ?? { x: 0, y: 0, width: dimensions.width, height: dimensions.height };
  let xScale = viewport.width / box.width;
  let yScale = viewport.height / box.height;
  const ratio = svg.preserveAspectRatio.baseVal;
  const alignment = ratio.align;
  let x = 0;
  let y = 0;
  if (alignment !== 1) {
    if (ratio.meetOrSlice === 2) unsupported("cadrage SVG slice");
    xScale = yScale = Math.min(xScale, yScale);
    // xMinYMin has value 2; horizontal alignment varies fastest.
    const place = Math.max(0, alignment - 2);
    x = (viewport.width - xScale * box.width) * (place % 3) / 2;
    y = (viewport.height - yScale * box.height) * Math.floor(place / 3) / 2;
  }
  return new DOMMatrix([xScale, 0, 0, yScale, x - box.x * xScale, y - box.y * yScale]);
}

function mapSubpaths(paths, matrix) {
  const warp = ({ x, y }) => ({ x: matrix.a * x + matrix.c * y + matrix.e, y: matrix.b * x + matrix.d * y + matrix.f });
  return paths.map(({ segments, closed }) => ({
    closed,
    segments: segments.map((segment) => ({
      start: warp(segment.start),
      end: warp(segment.end),
      pointAt: (t) => warp(segment.pointAt(t)),
    })),
  }));
}

function color(value) {
  if (!CSS.supports("color", value) || /\b(?:var|env|attr|inherit|initial|unset|revert)\b/i.test(value)) {
    unsupported("peinture SVG " + value.slice(0, 40));
  }
  return value;
}

function gradientMarkup(node, id) {
  if (read(node, "gradientUnits") === "userSpaceOnUse" || node.hasAttribute("gradientTransform")
    || node.hasAttribute("href") || node.hasAttributeNS("http://www.w3.org/1999/xlink", "href") || node.hasAttribute("style")) {
    unsupported("dégradé SVG à repère externe");
  }
  const type = node.localName;
  const names = type === "linearGradient" ? ["x1", "y1", "x2", "y2"] : ["cx", "cy", "r", "fx", "fy", "fr"];
  let markup = "<" + type + attr("id", id);
  for (const name of names) {
    const value = read(node, name);
    if (value) markup += attr(name, value);
  }
  const spread = read(node, "spreadMethod");
  if (spread) markup += attr("spreadMethod", spread);
  markup += ">";
  for (const stop of node.children) {
    if (stop.namespaceURI !== namespace || stop.localName !== "stop") unsupported("dégradé SVG animé ou complexe");
    markup += "<stop" + attr("offset", read(stop, "offset") || "0")
      + attr("stop-color", color(read(stop, "stop-color") || "black"))
      + attr("stop-opacity", read(stop, "stop-opacity") || "1") + "/>";
  }
  return markup + "</" + type + ">";
}

export function prepareVectorSvg(svg) {
  if (svg.querySelector("style")) unsupported("feuille de style intégrée");
  const dimensions = svgViewport(svg);
  const scale = 1024 / Math.max(dimensions.width, dimensions.height);
  const viewport = { width: dimensions.width * scale, height: dimensions.height * scale };
  if (!Number.isFinite(viewport.width) || !Number.isFinite(viewport.height)
    || !(viewport.width > 0 && viewport.height > 0)) throw new Error("Cadre SVG invalide.");

  const gradients = new Map();
  const hitTest = document.createElement("canvas").getContext("2d");
  const samplePositions = [0.25, 0.5, 0.75];
  function paint(value, style) {
    if (value === "none") return value;
    if (value.toLowerCase() === "currentcolor") return color(style.color ?? "black");
    const reference = /^url\(\s*["']?#([\w:.-]+)["']?\s*\)$/i.exec(value);
    if (!reference) return color(value);
    const id = reference[1];
    if (!gradients.has(id)) {
      const definition = svg.ownerDocument.getElementById(id);
      if (!definition || definition.namespaceURI !== namespace || !["linearGradient", "radialGradient"].includes(definition.localName)) {
        unsupported("peinture SVG référencée");
      }
      gradients.set(id, gradientMarkup(definition, id));
    }
    return "url(#" + id + ")";
  }

  function visit(node, matrix, inherited) {
    const name = node.localName;
    if (node.namespaceURI !== namespace) unsupported("contenu hors SVG");
    if (["title", "desc", "metadata", "defs"].includes(name)) return null;
    if (read(node, "display") === "none") return null;
    for (const property of Array.from(node.style ?? [])) {
      if (!allowedStyles.has(property)) unsupported("style « " + property + " »");
    }
    for (const property of ["clip-path", "mask", "filter", "vector-effect", "marker-start", "marker-mid", "marker-end", "paint-order"]) {
      const value = read(node, property);
      if (value && value !== "none" && value !== "normal") unsupported(property);
    }

    const style = { ...inherited };
    for (const property of inheritedNames) {
      const value = read(node, property);
      if (value && value !== "inherit") style[property] = value;
    }
    const opacity = read(node, "opacity");
    const transform = transformMatrix(node, matrix);
    if (node === svg || name === "g") {
      const children = [...node.children].map((child) => visit(child, transform, style)).filter(Boolean);
      return { children, opacity };
    }
    if (!shapeNames.has(name)) unsupported("élément <" + name + ">");
    if (style.visibility === "hidden" || style.visibility === "collapse") return null;
    for (const child of node.children) {
      if (!["title", "desc", "metadata"].includes(child.localName)) unsupported("élément <" + child.localName + ">");
    }

    const fill = paint(style.fill ?? "black", style);
    const stroke = paint(style.stroke ?? "none", style);
    if (fill === "none" && stroke === "none") return null;
    const data = shapePath(node);
    const originalPaths = parseSvgPath(data);
    const paths = mapSubpaths(originalPaths, transform);
    const fillRule = style["fill-rule"] === "evenodd" ? "evenodd" : "nonzero";
    const interior = [];
    if (hitTest && fill !== "none" && paths.length) {
      const contour = new Path2D(data);
      const inverse = transform.inverse();
      // Detect a sampled pole inside the fill even when its boundary stays finite.
      for (const y of samplePositions) {
        for (const x of samplePositions) {
          const point = inverse.transformPoint(new DOMPoint(viewport.width * x, viewport.height * y));
          if (hitTest.isPointInPath(contour, point.x, point.y, fillRule)) interior.push({ x, y });
        }
      }
    }
    const strokeScale = Math.sqrt(Math.abs(transform.a * transform.d - transform.b * transform.c));
    const width = (style["stroke-width"] ?? "1").replace(/px$/i, "");
    const strokeWidth = Number(width);
    if (stroke !== "none" && (!Number.isFinite(strokeWidth * strokeScale) || strokeWidth < 0)) unsupported("largeur de trait");
    const strokeStyle = {};
    for (const key of inheritedNames.filter((name) => name.startsWith("stroke-") && name !== "stroke-width")) {
      if (style[key] === undefined) continue;
      if (key === "stroke-dasharray" || key === "stroke-dashoffset") {
        if (style[key] === "none") continue;
        if (style[key].replace(number, "").replace(/[\s,]/g, "")) unsupported("tirets SVG à unités relatives");
        strokeStyle[key] = (style[key].match(number) ?? []).map(Number);
      } else {
        strokeStyle[key] = style[key];
      }
    }
    return { data, transform, originalPaths, paths, interior, fill, stroke, opacity, strokeWidth, strokeScale,
      strokeStyle, fillRule, fillOpacity: style["fill-opacity"] ?? "1" };
  }

  const tree = visit(svg, toViewport(svg, dimensions, viewport), {});
  return { viewport, tree, gradients };
}

function closeFillPath(path) {
  if (path.closed) return path;
  const first = path.segments[0].start;
  const last = path.segments.at(-1).end;
  return { segments: [...path.segments, svgLine(last, first)], closed: true };
}

function rotationMatrix(program, viewport) {
  const { constant, variable, negate, multiply } = instruction;
  let real, imaginary;
  // The compiler folds constant subexpressions, including exp(i*pi/6).
  if (program?.length === 3 && program[0] === variable) {
    real = 1;
    imaginary = 0;
  } else if (program?.length === 6 && program[0] === variable && program[3] === negate) {
    real = -1;
    imaginary = 0;
  } else if (program?.length === 9 && program[6] === multiply) {
    const first = program[0] === constant && program[3] === variable;
    const second = program[0] === variable && program[3] === constant;
    if (!first && !second) return null;
    [real, imaginary] = first ? program.slice(1, 3) : program.slice(4, 6);
    if (Math.abs(Math.hypot(real, imaginary) - 1) > Number.EPSILON) return null;
  } else {
    return null;
  }

  const x = viewport.width / 2;
  const y = viewport.height / 2;
  return new DOMMatrix([real, -imaginary, imaginary, real, x - real * x - imaginary * y, y + imaginary * x - real * y]);
}

const entireOperations = new Set([instruction.constant, instruction.variable, instruction.negate,
  instruction.add, instruction.subtract, instruction.multiply, instruction.sin, instruction.cos, instruction.exp]);

function isEntireProgram(program) {
  if (!program?.length) return false;
  for (let index = 0; index < program.length; index += 3) {
    const opcode = program[index];
    if (entireOperations.has(opcode)) continue;
    const constant = program[index - 3] === instruction.constant;
    const [re, im] = [program[index - 2], program[index - 1]];
    if (opcode === instruction.power && constant && im === 0 && Number.isSafeInteger(re) && re >= 0) continue;
    if (opcode === instruction.divide && constant && (re !== 0 || im !== 0)) continue;
    return false;
  }
  return true;
}

const maximumInverseOrder = 32;
const inverseLimit = 32;

function inverseMonomial(program) {
  if (!program?.length) return null;
  const stack = [];
  let input = { exponent: 1, coefficient: complex(1) };
  for (let index = 0; index < program.length; index += 3) {
    const opcode = program[index];
    if (opcode === instruction.variable) {
      stack.push(input);
    } else if (opcode === instruction.constant) {
      stack.push({ exponent: 0, coefficient: complex(program[index + 1], program[index + 2]) });
    } else if (opcode === instruction.stage && stack.length === 1) {
      input = stack.pop();
    } else if (opcode === instruction.negate && stack.length) {
      const term = stack.pop();
      stack.push({ ...term, coefficient: negate(term.coefficient) });
    } else if (stack.length >= 2) {
      const right = stack.pop();
      const left = stack.pop();
      let exponent, coefficient;
      if (opcode === instruction.power && right.exponent === 0 && right.coefficient.im === 0
        && Number.isSafeInteger(right.coefficient.re)) {
        exponent = left.exponent * right.coefficient.re;
        coefficient = power(left.coefficient, right.coefficient);
      } else if (opcode === instruction.multiply) {
        exponent = left.exponent + right.exponent;
        coefficient = multiply(left.coefficient, right.coefficient);
      } else if (opcode === instruction.divide) {
        exponent = left.exponent - right.exponent;
        coefficient = divide(left.coefficient, right.coefficient);
      } else return null;
      if (!Number.isSafeInteger(exponent) || !coefficient) return null;
      stack.push({ exponent, coefficient });
    } else return null;
  }
  const term = stack.length === 1 ? stack[0] : null;
  if (!term || term.exponent >= 0 || (term.coefficient.re === 0 && term.coefficient.im === 0)) return null;
  return { order: -term.exponent, coefficient: term.coefficient };
}

function splitAtCircle({ start, end }, center, radius, visit) {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const length = dx * dx + dy * dy;
  if (length === 0) return;
  const x = start.x - center.x;
  const y = start.y - center.y;
  const nearest = -(x * dx + y * dy) / length;
  const distance = Math.hypot(x + nearest * dx, y + nearest * dy);
  const span = Math.sqrt(Math.max(0, (radius * radius - distance * distance) / length));
  const from = Math.max(0, nearest - span);
  const to = Math.min(1, nearest + span);
  if (!(from < to)) {
    visit(start, end, false);
    return;
  }
  const boundary = (t) => ({ x: start.x + t * dx, y: start.y + t * dy });
  const first = from === 0 ? start : boundary(from);
  const last = to === 1 ? end : boundary(to);
  if (from > 0) visit(start, first, false);
  visit(first, last, true);
  if (to < 1) visit(last, end, false);
}

const logMinimum = -12;

function avoidsDisk({ segments }, { x, y }, radius) {
  return segments.every(({ start, end }) => {
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    const length = dx * dx + dy * dy;
    const t = length ? Math.min(1, Math.max(0, ((x - start.x) * dx + (y - start.y) * dy) / length)) : 0;
    return Math.hypot(start.x + t * dx - x, start.y + t * dy - y) > radius;
  });
}

function logAxisSegment(start, end, center) {
  const direction = Math.sign(start.x - center.x);
  const from = Math.log(Math.abs(start.x - center.x));
  const to = Math.log(Math.abs(end.x - center.x));
  return {
    start, end,
    pointAt(t) {
      if (t === 0) return start;
      if (t === 1) return end;
      return { x: center.x + direction * Math.exp(from + (to - from) * t), y: center.y };
    },
  };
}

function logCutSegments(start, end, center, side, radius) {
  const direction = Math.sign(end.x - start.x);
  const first = { x: center.x - direction * radius, y: center.y };
  const last = { x: center.x + direction * radius, y: center.y };
  // The excluded semicircle maps to the vertical edge at the chosen logarithm limit.
  const arc = {
    start: first, end: last,
    pointAt(t) {
      if (t === 0) return first;
      if (t === 1) return last;
      const angle = (direction > 0 ? 1 - t : t) * Math.PI;
      return { x: center.x + radius * Math.cos(angle), y: center.y + side * radius * Math.sin(angle) };
    },
  };
  return [logAxisSegment(start, first, center), arc, logAxisSegment(last, end, center)];
}

function clipBranchPolygon({ segments }, center, side, radius) {
  const vertices = segments.map(({ start }) => start);
  const distance = (point) => side * (point.y - center.y);
  if (!vertices.some((point) => distance(point) > 0)) return null;

  const points = [];
  let previous = vertices.at(-1);
  for (const point of vertices) {
    const before = distance(previous);
    const after = distance(point);
    if ((before < 0) !== (after < 0)) {
      const t = before / (before - after);
      points.push({ x: previous.x + (point.x - previous.x) * t, y: center.y });
    }
    if (after >= 0) points.push(point);
    previous = point;
  }

  const edges = [];
  const atOrigin = (point) => point.x === center.x && point.y === center.y;
  function add(start, end) {
    if (start.x === end.x && start.y === end.y) return;
    const line = svgLine(start, end);
    // A quadratic parameter near zero makes the square root of a line smooth to sample.
    if (atOrigin(start)) edges.push({ ...line, pointAt: (t) => line.pointAt(t * t) });
    else if (atOrigin(end)) edges.push({ ...line, pointAt: (t) => line.pointAt(t * (2 - t)) });
    else edges.push(line);
  }
  for (const [index, start] of points.entries()) {
    const end = points[(index + 1) % points.length];
    if (start.y === center.y && end.y === center.y && (start.x - center.x) * (end.x - center.x) < 0) {
      if (radius) edges.push(...logCutSegments(start, end, center, side, radius));
      else {
        add(start, center);
        add(center, end);
      }
    } else add(start, end);
  }
  return edges.length >= 3 ? { segments: edges, closed: true } : null;
}

function strokeAttributes(node, scale) {
  return attr("stroke", node.stroke) + attr("stroke-width", node.strokeWidth * scale)
    + Object.entries(node.strokeStyle).map(([key, value]) => attr(key,
      Array.isArray(value) ? value.map((length) => length * scale).join(" ") : value,
    )).join("");
}

export function renderVectorSvg(source, transform) {
  const { viewport, tree, gradients } = source;
  let remaining = 240_000;
  let truncated = false;
  let skippedFills = 0;
  let breaks = 0;
  let bounds = null;
  let paths = 0;
  let logCutoff = false;
  let inverseRadius = 0;
  const diagnostics = { samples: 0, invalidSamples: 0, nonfiniteInteriors: 0, overlapFills: 0, splitFills: 0, fullFrameFills: 0, hasStrokes: false };
  const unitsPerPixel = 2 / Math.max(viewport.width, viewport.height);
  const program = transform.program;
  const rotation = rotationMatrix(program, viewport);
  const entire = isEntireProgram(program);
  const inverse = inverseMonomial(program);
  const exponentialInverse = program?.at(-3) === instruction.exp && inverseMonomial(program.slice(0, -3));
  const inverseOrder = inverse?.order ?? 0;
  const plainReciprocal = inverseOrder === 1 && inverse.coefficient.re === 1 && inverse.coefficient.im === 0;
  const reciprocal = inverseOrder > 0 && inverseOrder <= maximumInverseOrder;
  const unary = program?.length === 6 && program[0] === instruction.variable ? program[3] : null;
  const logarithm = unary === instruction.log;
  const center = { x: viewport.width / 2, y: viewport.height / 2 };
  const radius = logarithm ? Math.exp(logMinimum) / unitsPerPixel : 0;

  function includeBounds({ left, right, top, bottom }, xPadding, yPadding = xPadding) {
    bounds = {
      left: Math.min(left - xPadding, bounds?.left ?? Infinity),
      right: Math.max(right + xPadding, bounds?.right ?? -Infinity),
      top: Math.min(top - yPadding, bounds?.top ?? Infinity),
      bottom: Math.max(bottom + yPadding, bounds?.bottom ?? -Infinity),
    };
  }

  function drawRotation(node, hasStroke, fillAttrs) {
    const { a, b, c, d, e, f } = rotation.multiply(node.transform);
    const projectX = ({ x, y }) => a * x + c * y;
    const projectY = ({ x, y }) => b * x + d * y;
    const halfStroke = hasStroke ? node.strokeWidth / 2 : 0;
    const xPadding = halfStroke * Math.hypot(a, c);
    const yPadding = halfStroke * Math.hypot(b, d);
    for (const { segments } of node.originalPaths) {
      for (const segment of segments) {
        const x = [segment.start, segment.end];
        const y = [...x];
        for (const t of segment.extrema?.(projectX) ?? []) if (t > 0 && t < 1) x.push(segment.pointAt(t));
        for (const t of segment.extrema?.(projectY) ?? []) if (t > 0 && t < 1) y.push(segment.pointAt(t));
        const horizontal = x.map((point) => projectX(point) + e);
        const vertical = y.map((point) => projectY(point) + f);
        includeBounds({ left: Math.min(...horizontal), right: Math.max(...horizontal),
          top: Math.min(...vertical), bottom: Math.max(...vertical) }, xPadding, yPadding);
      }
    }
    paths++;
    return "<path" + attr("d", node.data) + attr("transform", "matrix(" + [a, b, c, d, e, f].join(" ") + ")")
      + fillAttrs + (hasStroke ? strokeAttributes(node, 1) : "") + "/>";
  }

  function hasInteriorPole(points) {
    return points.some(({ x, y }) => {
      const mapped = transform.evaluate({
        re: (x - 0.5) * viewport.width * unitsPerPixel,
        im: (0.5 - y) * viewport.height * unitsPerPixel,
      });
      return !mapped || !Number.isFinite(mapped.re) || !Number.isFinite(mapped.im);
    });
  }

  function warp(input, padding, branch = transform) {
    if (remaining < 5) {
      truncated = true;
      return { d: "", fillD: "" };
    }
    const result = warpSvgSubpaths(input, branch, viewport, { maxSamples: Math.min(remaining, 60_000), tolerance: 0.22 });
    remaining -= result.stats.samples;
    diagnostics.samples += result.stats.samples;
    diagnostics.invalidSamples += result.stats.invalidSamples;
    breaks += result.stats.breaks;
    truncated ||= result.stats.truncated;
    if (result.bounds) includeBounds(result.bounds, padding);
    return result;
  }

  function fillAcrossCut(path) {
    const lowerBranch = {
      evaluate(point) {
        // On the negative real axis, use the limit from below for this half only.
        if (point.im !== 0 || point.re >= 0) return transform.evaluate(point);
        return logarithm ? { re: Math.log(-point.re), im: -Math.PI } : { re: 0, im: -Math.sqrt(-point.re) };
      },
    };
    const upper = clipBranchPolygon(path, center, -1, radius);
    const lower = clipBranchPolygon(path, center, 1, radius);
    const upperFill = upper ? warp([upper], 0).fillD : "";
    const lowerFill = lower ? warp([lower], 0, lowerBranch).fillD : "";
    if ((upper && !upperFill) || (lower && !lowerFill)) return "";
    return [upperFill, lowerFill].filter(Boolean).join(" ");
  }

  function fillReciprocalExterior(path) {
    const hole = warp([path], 0);
    if (!hole.fillD) return "";
    const x = Math.max(Math.abs(hole.bounds.left - center.x), Math.abs(hole.bounds.right - center.x));
    const y = Math.max(Math.abs(hole.bounds.top - center.y), Math.abs(hole.bounds.bottom - center.y));
    const limit = Math.max(inverseLimit / unitsPerPixel, Math.hypot(x, y) + 1);
    const left = center.x - limit;
    const right = center.x + limit;
    includeBounds({ left, right, top: center.y - limit, bottom: center.y + limit }, 0);
    inverseRadius = Math.max(inverseRadius, limit * unitsPerPixel);
    const arc = "A" + limit + " " + limit + " 0 0 1 ";
    return "M" + left + " " + center.y + arc + right + " " + center.y + arc + left + " " + center.y + "Z " + hole.fillD;
  }

  function fillInversePower(path) {
    const radius = inverseLimit / unitsPerPixel;
    const polar = log(inverse.coefficient);
    if (!polar) return "";
    const logLimit = Math.log(inverseLimit);
    const cutoff = Math.exp((polar.re - logLimit) / inverseOrder) / unitsPerPixel;
    const projected = {
      evaluate({ re, im }) {
        const magnitude = Math.exp(Math.min(logLimit, polar.re - inverseOrder * Math.log(Math.hypot(re, im))));
        const angle = polar.im - inverseOrder * Math.atan2(im, re);
        return { re: magnitude * Math.cos(angle), im: magnitude * Math.sin(angle) };
      },
    };
    const commands = [];
    let segments = [];
    let incomplete = false;
    let signedArea = 0;
    const onCircle = (angle) => (center.x + radius * Math.cos(angle)) + " " + (center.y + radius * Math.sin(angle));

    function flush() {
      if (!segments.length) return;
      const result = warp([{ segments, closed: false }], 0, projected);
      segments = [];
      if (!result.d || result.stats?.truncated || result.stats?.breaks) {
        incomplete = true;
        return;
      }
      commands.push(commands.length ? "L" + result.d.slice(1) : result.d);
    }

    function visit(start, end, capped) {
      if (incomplete) return;
      if (!capped) {
        segments.push(svgLine(start, end));
        return;
      }
      flush();
      if (incomplete) return;
      // A straight source edge advances monotonically in angle away from zero.
      // Its portion inside the cutoff maps to exact arcs on the outer circle.
      const x = start.x - center.x, y = start.y - center.y;
      const toX = end.x - center.x, toY = end.y - center.y;
      const from = -polar.im - inverseOrder * Math.atan2(y, x);
      const sweep = -inverseOrder * Math.atan2(x * toY - y * toX, x * toX + y * toY);
      commands.push((commands.length ? "L" : "M") + onCircle(from));
      const steps = Math.ceil(Math.abs(sweep) / Math.PI);
      const arc = "A" + radius + " " + radius + " 0 0 " + Number(sweep > 0) + " ";
      for (let step = 1; step <= steps; step++) commands.push(arc + onCircle(from + sweep * step / steps));
    }

    for (const edge of path.segments) {
      const { start, end } = edge;
      signedArea += (start.x - center.x) * (end.y - center.y) - (start.y - center.y) * (end.x - center.x);
      splitAtCircle(edge, center, cutoff, visit);
      if (incomplete) break;
    }
    if (!incomplete) flush();
    if (incomplete || !commands.length || !signedArea) return "";

    // The boundary winding equals the number of preimages minus the pole order.
    // Add that order with the source orientation to recover coverage by nonzero winding.
    const left = center.x - radius, right = center.x + radius;
    const arc = "A" + radius + " " + radius + " 0 0 " + Number(signedArea > 0) + " ";
    const disk = "M" + left + " " + center.y + arc + right + " " + center.y + arc + left + " " + center.y + "Z ";
    includeBounds({ left, right, top: center.y - radius, bottom: center.y + radius }, 0);
    inverseRadius = Math.max(inverseRadius, inverseLimit);
    return disk.repeat(inverseOrder) + commands.join(" ") + " Z";
  }

  function draw(node) {
    if (!node) return "";
    if (node.children) {
      const children = node.children.map(draw).join("");
      return node.opacity ? "<g" + attr("opacity", node.opacity) + ">" + children + "</g>" : children;
    }
    if (!node.paths.length) return "";
    const strokeWidth = node.strokeWidth * node.strokeScale;
    const hasStroke = node.stroke !== "none" && (rotation ? node.strokeWidth : strokeWidth) > 0;
    const hasFill = node.fill !== "none";
    if (hasStroke) diagnostics.hasStrokes = true;
    if (!hasFill && !hasStroke) return "";
    const fillAttributes = (rule) => attr("fill", node.fill) + attr("fill-rule", rule) + attr("fill-opacity", node.fillOpacity);
    if (rotation) {
      const body = drawRotation(node, hasStroke, fillAttributes(node.fillRule));
      return node.opacity ? "<g" + attr("opacity", node.opacity) + ">" + body + "</g>" : body;
    }

    const acrossCut = unary === instruction.sqrt || logarithm;
    const checkSimple = hasFill && ((entire && node.fillRule === "evenodd")
      || (!hasStroke && (acrossCut || reciprocal || exponentialInverse)));
    const simple = checkSimple && isSimpleClosedPolygon(node.originalPaths);
    const containsOrigin = node.interior.some(({ x, y }) => x === 0.5 && y === 0.5);
    const splitCut = simple && !hasStroke && acrossCut && (!logarithm || avoidsDisk(node.paths[0], center, radius));
    const aroundOrigin = simple && !hasStroke && containsOrigin && !node.fill.startsWith("url(")
      && (reciprocal || exponentialInverse) && avoidsDisk(node.paths[0], center, 1e-8 / unitsPerPixel);
    const exterior = aroundOrigin && reciprocal;
    const coversFrame = aroundOrigin && exponentialInverse;
    const invalidInterior = hasFill && hasInteriorPole(node.interior);
    if (invalidInterior) diagnostics.nonfiniteInteriors++;
    const regularFill = hasFill && !splitCut && !exterior && !coversFrame && !invalidInterior;
    const allClosed = node.paths.every((path) => path.closed);
    let result;
    if ((regularFill && allClosed) || hasStroke) result = warp(node.paths, hasStroke ? strokeWidth / 2 : 0);
    let fill = "";
    if (coversFrame) {
      // exp(a/z^n) attains each nonzero w arbitrarily close to zero:
      // solve a/z^n = log(w) + 2*pi*i*k for large integer k.
      fill = wholeFramePath;
      diagnostics.fullFrameFills++;
      includeBounds({ left: 0, top: 0, right: viewport.width, bottom: viewport.height }, 0);
    } else if (splitCut) {
      fill = fillAcrossCut(node.paths[0]);
      if (fill) {
        diagnostics.splitFills++;
        if (logarithm) logCutoff ||= containsOrigin;
      }
    } else if (exterior) {
      fill = plainReciprocal ? fillReciprocalExterior(node.paths[0]) : fillInversePower(node.paths[0]);
    } else if (regularFill) fill = allClosed ? result.fillD : warp(node.paths.map(closeFillPath), 0).fillD;
    // A continuous holomorphic map of a simple filled contour counts all preimages
    // with the same sign. The SVG parity rule would erase even multiplicities.
    const countOverlap = simple && entire && node.fillRule === "evenodd";
    if (countOverlap && fill) diagnostics.overlapFills++;
    const fillRule = exterior ? (plainReciprocal ? "evenodd" : "nonzero") : countOverlap ? "nonzero" : node.fillRule;
    const fillAttrs = fillAttributes(fillRule);
    const stroke = hasStroke ? result.d : "";
    if (hasFill && !fill) skippedFills++;
    if (!fill && !stroke) return "";

    let body = "";
    if (fill && fill !== stroke) {
      body += "<path" + attr("d", fill) + fillAttrs + "/>";
      paths++;
    }
    if (stroke) {
      body += "<path" + attr("d", stroke) + (stroke === fill ? fillAttrs : ' fill="none"')
        + strokeAttributes(node, node.strokeScale) + "/>";
      paths++;
    }
    return node.opacity ? "<g" + attr("opacity", node.opacity) + ">" + body + "</g>" : body;
  }

  const body = draw(tree);
  const definitions = gradients.size ? "<defs>" + [...gradients.values()].join("") + "</defs>" : "";
  return { viewport, bounds, body: definitions + body, gradients: gradients.size, paths, truncated, skippedFills, breaks,
    diagnostics, inverseRadius, inverseOrder, maximumInverseOrder, logMinimum: logCutoff ? logMinimum : null };
}

function vectorViewBox(scene, centered, zoom) {
  let { width, height } = scene.viewport;
  let x = 0;
  let y = 0;
  if (centered && scene.bounds) {
    const { left, top, right, bottom } = scene.bounds;
    width = Math.max(width, right - left);
    height = Math.max(height, bottom - top);
    x = (left + right - width) / 2;
    y = (top + bottom - height) / 2;
  } else if (zoom < 1) {
    x = (width - width / zoom) / 2;
    y = (height - height / zoom) / 2;
    width /= zoom;
    height /= zoom;
  }
  return { x, y, width, height };
}

function visibleViewBox({ x, y, width, height }, size) {
  // Preserve the SVG proportions even when the PNG adds margins.
  const visibleWidth = Math.max(width, height * size.width / size.height);
  const visibleHeight = Math.max(height, width * size.height / size.width);
  return { left: x + (width - visibleWidth) / 2, top: y + (height - visibleHeight) / 2,
    width: visibleWidth, height: visibleHeight };
}

export function vectorSvgExpectsTransparency(scene, size, centered = false, zoom = 1) {
  if (!scene.bounds || scene.truncated || scene.skippedFills
    || scene.diagnostics.hasStrokes || scene.diagnostics.fullFrameFills) return false;
  const { left, top, width, height } = visibleViewBox(vectorViewBox(scene, centered, zoom), size);
  const bounds = scene.bounds;
  // Require a margin wide enough to survive the diagnostic's 128-pixel sample.
  const margin = Math.max(width, height) / 64;
  return bounds.left > left + margin || bounds.right < left + width - margin
    || bounds.top > top + margin || bounds.bottom < top + height - margin;
}

export function vectorSvgDocument(scene, size, centered = false, zoom = 1) {
  const { x, y, width, height } = vectorViewBox(scene, centered, zoom);
  const viewBox = [x, y, width, height].join(" ");
  const description = scene.truncated || scene.skippedFills
    ? "<desc>Rendu partiel. Des subdivisions ou des remplissages peuvent manquer.</desc>" : "";
  let body = scene.body;
  if (scene.diagnostics?.fullFrameFills) {
    // The paint covers the full output, including any margins from preserveAspectRatio=meet.
    const { left, top, width: visibleWidth, height: visibleHeight } = visibleViewBox({ x, y, width, height }, size);
    const mask = "M" + left + " " + top + "h" + visibleWidth + "v" + visibleHeight + "h" + (-visibleWidth) + "Z";
    body = body.replaceAll(attr("d", wholeFramePath), attr("d", mask));
  }
  return "<svg xmlns=\"" + namespace + "\"" + attr("width", size.width) + attr("height", size.height)
    + attr("viewBox", viewBox) + ">" + description + body + "</svg>";
}
