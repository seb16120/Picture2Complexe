import assert from "node:assert/strict";
import { test } from "node:test";
import { measurePixelDemand } from "../src/math/pixel-demand.ts";

const identity = { xx: 1, xy: 0, yx: 0, yy: 1 };

function near(actual: number, expected: number): void {
  if (expected === 0) assert.equal(actual, 0);
  else assert.ok(Math.abs(actual / expected - 1) <= 4 * Number.EPSILON,
    "Expected " + actual + " to be near " + expected);
}

test("l’identité et une rotation conservent longueurs, aire et orientation", () => {
  for (const matrix of [identity, { xx: 0, xy: -1, yx: 1, yy: 0 }]) {
    assert.deepEqual(measurePixelDemand(matrix, 10, 10), { min: 1, max: 1, area: 1, orientation: 1 });
  }
});

test("le rapport d’échelles agit une fois sur les longueurs et deux sur l’aire", () => {
  assert.deepEqual(measurePixelDemand(identity, 10, 20), { min: 2, max: 2, area: 4, orientation: 1 });
  assert.deepEqual(measurePixelDemand(identity, 20, 10), { min: 0.5, max: 0.5, area: 0.25, orientation: 1 });
});

test("la conjugaison inverse l’orientation et conserve l’aire absolue", () => {
  const conjugation = { xx: 1, xy: 0, yx: 0, yy: -1 };
  assert.deepEqual(measurePixelDemand(conjugation, 10, 30), { min: 3, max: 3, area: 9, orientation: -1 });
});

test("les valeurs singulières couvrent anisotropie, cisaillement et rang déficient", () => {
  assert.deepEqual(measurePixelDemand({ xx: 4, xy: 0, yx: 0, yy: 0.25 }, 1, 1),
    { min: 0.25, max: 4, area: 1, orientation: 1 });

  const shear = measurePixelDemand({ xx: 1, xy: 2, yx: 0, yy: 1 }, 1, 1);
  assert.ok(shear);
  near(shear.min, Math.SQRT2 - 1);
  near(shear.max, Math.SQRT2 + 1);
  assert.equal(shear.area, 1);
  assert.equal(shear.orientation, 1);

  assert.deepEqual(measurePixelDemand({ xx: 1, xy: 1, yx: 1, yy: 1 }, 1, 1),
    { min: 0, max: 2, area: 0, orientation: 0 });
  assert.deepEqual(measurePixelDemand({ xx: 0, xy: 0, yx: 0, yy: 0 }, 2, 1),
    { min: 0, max: 0, area: 0, orientation: 0 });
});

test("les échelles extrêmes peuvent se compenser avant conversion en nombre", () => {
  const cases = [
    { diagonal: Number.MIN_VALUE, source: Number.MIN_VALUE, target: 1 },
    { diagonal: Number.MAX_VALUE, source: Number.MAX_VALUE, target: 1 },
    { diagonal: 2 ** -1000, source: 2 ** -1000, target: 2 ** 300 },
    { diagonal: 2 ** 1023, source: 2 ** 1023, target: 2 ** -200 },
  ];
  for (const { diagonal, source, target } of cases) {
    const demand = measurePixelDemand({ xx: diagonal, xy: 0, yx: 0, yy: diagonal }, source, target);
    assert.ok(demand);
    near(demand.min, target);
    near(demand.max, target);
    near(demand.area, target * target);
    assert.equal(demand.orientation, 1);
  }
});

test("la plus petite valeur singulière survit à une anisotropie extrême", () => {
  const demand = measurePixelDemand({ xx: 1e308, xy: 0, yx: 0, yy: 1e-308 }, 1, 1);
  assert.ok(demand);
  near(demand.min, 1e-308);
  near(demand.max, 1e308);
  near(demand.area, 1);
  assert.equal(demand.orientation, 1);

  const subnormal = measurePixelDemand({ xx: 2e200, xy: 0, yx: 0, yy: Number.MIN_VALUE }, 1, 1);
  assert.ok(subnormal);
  assert.equal(subnormal.min, Number.MIN_VALUE);
  near(subnormal.area, 2e200 * Number.MIN_VALUE);
});

test("le déterminant conserve son signe quand les produits arrondis s’annuleraient", () => {
  const epsilon = Number.EPSILON;
  const demand = measurePixelDemand({ xx: 1 + epsilon, xy: 1, yx: 1, yy: 1 - epsilon }, 1, 1);
  assert.ok(demand);
  near(demand.min, epsilon * epsilon / 2);
  near(demand.max, 2);
  assert.equal(demand.area, epsilon * epsilon);
  assert.equal(demand.orientation, -1);
});

test("les entrées invalides et les valeurs hors plage donnent null", () => {
  for (const scale of [0, -1, Infinity, NaN]) {
    assert.equal(measurePixelDemand(identity, scale, 1), null);
    assert.equal(measurePixelDemand(identity, 1, scale), null);
  }
  assert.equal(measurePixelDemand({ ...identity, xy: Infinity }, 1, 1), null);
  assert.equal(measurePixelDemand({ xx: 1e200, xy: 0, yx: 0, yy: 1e200 }, 1, 1), null);
  assert.equal(measurePixelDemand({ xx: 1e300, xy: 0, yx: 0, yy: Number.MIN_VALUE }, 4, 1), null);
  assert.equal(measurePixelDemand({ xx: Number.MIN_VALUE, xy: 0, yx: 0, yy: 0 }, 2, 1), null);
  assert.equal(measurePixelDemand({ xx: Number.MAX_VALUE, xy: Number.MAX_VALUE, yx: 0, yy: 0 }, 1, 1), null);
});
