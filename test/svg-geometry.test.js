import assert from "node:assert/strict";
import { test } from "node:test";
import { compileExpression } from "../src/expression/index.ts";
import { warpSvgSubpaths } from "../src/render/svg-geometry.js";

const viewport = { width: 100, height: 100 };

function line(a, b) {
  return { pointAt(t) { return { x: (1 - t) * a.x + t * b.x, y: (1 - t) * a.y + t * b.y }; } };
}

function shape(points, closed = false) {
  return {
    closed,
    segments: points.slice(1).map((point, index) => line(points[index], point)),
  };
}

test("un long segment paramétré de façon non uniforme conserve sa continuité", () => {
  const probes = new Set();
  const segment = { pointAt(t) { probes.add(t); return { x: 5 + 90 * t ** 9, y: 20 }; } };
  const warped = warpSvgSubpaths([{ segments: [segment], closed: false }], compileExpression("z"), viewport);
  assert.equal(warped.d, "M5 20 L95 20");
  assert.equal(warped.fillD, "");
  assert.deepEqual(warped.bounds, { left: 5, top: 20, right: 95, bottom: 20 });
  assert.ok(probes.has(0.5));
  assert.equal(warped.stats.breaks, 0);
  assert.equal(warped.stats.truncated, false);
});

test("la rotation utilise le centre géométrique du viewport et l’axe imaginaire vers le haut", () => {
  const area = { x: 20, y: 40, width: 100, height: 60 };
  const input = shape([{ x: 45, y: 70 }, { x: 95, y: 70 }]);
  const warped = warpSvgSubpaths([input], compileExpression("i*z"), area);
  assert.equal(warped.d, "M70 95 L70 45");
  assert.deepEqual(warped.bounds, { left: 70, top: 45, right: 70, bottom: 95 });
});

test("un dernier segment réellement déformé ferme le contour et autorise le remplissage", () => {
  const input = shape([{ x: 20, y: 20 }, { x: 80, y: 20 }, { x: 80, y: 80 }, { x: 20, y: 20 }], true);
  const warped = warpSvgSubpaths([input], compileExpression("z^2"), viewport);
  assert.ok(warped.d.endsWith(" Z"));
  assert.match(warped.d, /L50 50(?: |$)/);
  assert.equal(warped.fillD, warped.d);
  assert.equal(warped.stats.breaks, 0);
  assert.ok(warped.stats.lineSegments > input.segments.length);
});

test("un pôle et une coupure de branche produisent des fragments ouverts", () => {
  const throughZero = shape([{ x: 15, y: 50 }, { x: 85, y: 50 }]);
  const chosen = warpSvgSubpaths([throughZero], compileExpression("1/z"), viewport);
  assert.equal((chosen.d.match(/M/g) ?? []).length, 2);
  assert.ok(chosen.stats.invalidSamples > 0);
  assert.ok(chosen.stats.breaks > 0);

  const acrossCut = shape([{ x: 15, y: 23 }, { x: 15, y: 71 }]);
  const split = warpSvgSubpaths([acrossCut], compileExpression("sqrt(z)"), viewport);
  assert.equal((split.d.match(/M/g) ?? []).length, 2);
  assert.equal(split.stats.invalidSamples, 0);
  assert.ok(split.stats.breaks > 0);
  assert.equal(split.fillD, "");
});

test("une seule rupture interdit le remplissage de l’ensemble, même avec des boucles intactes", () => {
  const crossing = shape([{ x: 10, y: 20 }, { x: 80, y: 20 }, { x: 80, y: 80 }, { x: 10, y: 80 }, { x: 10, y: 20 }], true);
  const intact = shape([{ x: 56, y: 42 }, { x: 65, y: 42 }, { x: 65, y: 47 }, { x: 56, y: 42 }], true);
  const warped = warpSvgSubpaths([crossing, intact], compileExpression("sqrt(z)"), viewport);
  assert.equal((warped.d.match(/Z/g) ?? []).length, 1);
  assert.ok(warped.stats.breaks > 0);
  assert.equal(warped.fillD, "");
});

test("une limite d’échantillons borne le travail et laisse la zone non résolue ouverte", () => {
  const input = shape([{ x: 10, y: 40 }, { x: 90, y: 40 }]);
  const warped = warpSvgSubpaths([input], compileExpression("exp(z)"), viewport, { maxSamples: 4 });
  assert.equal(warped.stats.samples, 4);
  assert.equal(warped.stats.truncated, true);
  assert.equal(warped.d, "");
  assert.equal(warped.bounds, null);
});

test("un budget exactement atteint avant la fin conserve un fragment ouvert", () => {
  const input = shape([{ x: 45, y: 45 }, { x: 50, y: 45 }, { x: 50, y: 50 }, { x: 45, y: 45 }], true);
  const warped = warpSvgSubpaths([input], compileExpression("z"), viewport, { maxSamples: 5 });
  assert.equal(warped.stats.samples, 5);
  assert.equal(warped.stats.truncated, true);
  assert.equal(warped.d, "M45 45 L50 45");
  assert.equal(warped.fillD, "");
});

test("un segment cubique incurvé est subdivisé des deux côtés du point d’inflexion", () => {
  const segment = {
    pointAt(t) {
      const u = 1 - t;
      return {
        x: 15 * u ** 3 + 105 * u ** 2 * t + 195 * u * t ** 2 + 85 * t ** 3,
        y: 50 * u ** 3 + 30 * u ** 2 * t + 270 * u * t ** 2 + 50 * t ** 3,
      };
    },
  };
  const warped = warpSvgSubpaths([{ segments: [segment], closed: false }], compileExpression("z"), viewport);
  assert.ok(warped.stats.lineSegments >= 8);
  assert.ok(warped.bounds.top < 40);
  assert.ok(warped.bounds.bottom > 60);
  assert.equal(warped.stats.breaks, 0);
});
