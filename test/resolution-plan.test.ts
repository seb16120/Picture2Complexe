import assert from "node:assert/strict";
import { test } from "node:test";
import { planDemandTiles } from "../src/render/resolution-plan.ts";
import type { ResolutionPlan } from "../src/render/resolution-plan.ts";

function assertCoverage(plan: ResolutionPlan, width: number, height: number): void {
  const coverage = new Uint8Array(width * height);
  for (const tile of plan.tiles) {
    assert.ok(Number.isInteger(tile.x) && Number.isInteger(tile.y) && tile.x >= 0 && tile.y >= 0);
    assert.ok(Number.isInteger(tile.width) && Number.isInteger(tile.height) && tile.width > 0 && tile.height > 0);
    assert.ok(tile.x + tile.width <= width && tile.y + tile.height <= height);
    for (let y = tile.y; y < tile.y + tile.height; y += 1) {
      for (let x = tile.x; x < tile.x + tile.width; x += 1) {
        assert.equal(coverage[y * width + x], 0);
        coverage[y * width + x] = 1;
      }
    }
  }
  assert.ok(coverage.every((value) => value === 1));
  assert.ok(plan.sampleCount <= 9 * (2 * plan.tiles.length - 1));
}

test("une demande constante conserve une tuile et tolère les erreurs d’arrondi aux seuils", () => {
  for (const [demand, scale, demandCapped] of [
    [0, 1, false], [1 + 1e-8, 1, false], [2 + 1e-8, 2, false],
    [4 + 1e-8, 4, false], [5, 4, true],
  ] as const) {
    const plan = planDemandTiles(32, 32, () => demand);
    assert.deepEqual(plan.tiles, [{
      x: 0, y: 0, width: 32, height: 32,
      scale, maxDemand: demand, status: "known", demandCapped, limit: null,
    }]);
    assert.equal(plan.sampleCount, 9);
    assert.equal(plan.tileLimitReached, false);
  }
});

test("la variation locale sépare les niveaux de résolution", () => {
  const plan = planDemandTiles(64, 64, (x) => x < 32 ? 0.7 : 3);
  assertCoverage(plan, 64, 64);
  assert.equal(plan.tiles.length, 4);
  for (const tile of plan.tiles) {
    assert.equal(tile.width, 32);
    assert.equal(tile.height, 32);
    assert.equal(tile.scale, tile.x === 0 ? 1 : 4);
    assert.equal(tile.limit, null);
  }
});

test("les rectangles impairs sont entièrement couverts sans doublon de sondes", () => {
  const coordinates = new Set<string>();
  const plan = planDemandTiles(31, 19, (x, y) => {
    assert.ok(Number.isInteger(x) && Number.isInteger(y) && x >= 0 && x < 31 && y >= 0 && y < 19);
    const key = x + "," + y;
    assert.ok(!coordinates.has(key));
    coordinates.add(key);
    return 1.5;
  }, { minTileSize: 2, maxTileSize: 7 });
  assertCoverage(plan, 31, 19);
  assert.equal(plan.sampleCount, coordinates.size);
  assert.ok(plan.tiles.every(({ width, height, scale }) => width <= 7 && height <= 7 && scale === 2));
  assertCoverage(planDemandTiles(1, 7, () => 1, { minTileSize: 1, maxTileSize: 3 }), 1, 7);
});

test("une tuile entièrement inconnue reste sans niveau estimé", () => {
  const plan = planDemandTiles(8, 8, (x) => x === 0 ? NaN : x === 7 ? -1 : null);
  assertCoverage(plan, 8, 8);
  assert.equal(plan.tiles.length, 1);
  assert.equal(plan.tiles[0].status, "unknown");
  assert.equal(plan.tiles[0].maxDemand, null);
  assert.equal(plan.tiles[0].scale, null);
  assert.equal(plan.tiles[0].demandCapped, false);
});

test("une tuile partielle indique le maximum observé et signale sa limite géométrique", () => {
  const plan = planDemandTiles(8, 8, (x) => x === 0 ? null : 2, { minTileSize: 5 });
  assertCoverage(plan, 8, 8);
  assert.equal(plan.tiles.length, 1);
  assert.deepEqual(plan.tiles[0], {
    x: 0, y: 0, width: 8, height: 8,
    scale: 2, maxDemand: 2, status: "partial", demandCapped: false, limit: "minimum-size",
  });
  const refined = planDemandTiles(8, 8, (x) => x === 0 ? null : 2, { minTileSize: 2 });
  assertCoverage(refined, 8, 8);
  assert.ok(refined.tiles.length > 1);
  assert.ok(refined.tiles.some((tile) => tile.status === "known"));
});

test("le budget de tuiles borne la subdivision tout en gardant la couverture", () => {
  for (const maxTiles of [1, 2, 3, 4, 9]) {
    const plan = planDemandTiles(65, 35, (x) => x < 32 ? 1 : 3, {
      minTileSize: 2, maxTileSize: 8, maxTiles,
    });
    assertCoverage(plan, 65, 35);
    assert.ok(plan.tiles.length <= maxTiles);
    assert.equal(plan.tileLimitReached, true);
    assert.ok(plan.tiles.some((tile) => tile.limit === "tile-budget"));
  }
});

test("l’hystérésis stabilise les deux seuils pour une tuile inchangée", () => {
  const fixed = (value: number | null, previousTiles?: ResolutionPlan["tiles"]) =>
    planDemandTiles(32, 32, () => value, { hysteresis: 0.1, previousTiles }).tiles;
  const one = fixed(1);
  assert.equal(fixed(1.05, one)[0].scale, 1);
  assert.equal(fixed(1.05)[0].scale, 2);
  const two = fixed(1.2, one);
  assert.equal(two[0].scale, 2);
  assert.equal(fixed(0.95, two)[0].scale, 2);
  assert.equal(fixed(0.85, two)[0].scale, 1);
  assert.equal(fixed(2.05, two)[0].scale, 2);
  assert.equal(fixed(2.05)[0].scale, 4);
  const four = fixed(2.3, two);
  assert.equal(four[0].scale, 4);
  assert.equal(fixed(1.9, four)[0].scale, 4);
  assert.equal(fixed(1.75, four)[0].scale, 2);
  assert.equal(fixed(null, four)[0].scale, null);
  assert.equal(planDemandTiles(31, 32, () => 1.05, { previousTiles: one }).tiles[0].scale, 2);
});

test("le planificateur refuse dimensions et options incohérentes", () => {
  const demand = () => 1;
  assert.throws(() => planDemandTiles(0, 1, demand), RangeError);
  assert.throws(() => planDemandTiles(1, 1.5, demand), RangeError);
  assert.throws(() => planDemandTiles(4, 4, demand, { minTileSize: 4, maxTileSize: 3 }), RangeError);
  assert.throws(() => planDemandTiles(4, 4, demand, { maxTiles: 0 }), RangeError);
  assert.throws(() => planDemandTiles(4, 4, demand, { hysteresis: Infinity }), RangeError);
  assert.throws(() => planDemandTiles(4, 4, demand, { relativeVariation: NaN }), RangeError);
});

test("le budget de temps interrompt les sondes et garde la grille complète", (t) => {
  let elapsed = 0;
  t.mock.method(performance, "now", () => elapsed);
  const plan = planDemandTiles(30, 18, () => {
    elapsed += 2;
    return 1.5;
  }, { minTileSize: 2, maxTileSize: 10, maxTiles: 6, timeBudgetMs: 9 });
  assertCoverage(plan, 30, 18);
  assert.equal(plan.tiles.length, 6);
  assert.equal(plan.sampleCount, 5);
  assert.equal(plan.timeLimitReached, true);
  assert.equal(plan.tileLimitReached, false);
  assert.equal(plan.tiles[0].status, "partial");
  assert.equal(plan.tiles[0].maxDemand, 1.5);
  assert.ok(plan.tiles.slice(1).every((tile) => tile.status === "unknown" && tile.scale === null));
  assert.ok(plan.tiles.every((tile) => tile.limit === "time-budget"));
});

test("une échéance épuisée pendant l’affinage conserve les enfants déjà prévus", (t) => {
  let elapsed = 0;
  t.mock.method(performance, "now", () => elapsed);
  const plan = planDemandTiles(32, 32, (x) => {
    elapsed += 1;
    return x < 16 ? 1 : 4;
  }, { minTileSize: 4, timeBudgetMs: 12 });
  assertCoverage(plan, 32, 32);
  assert.equal(plan.tiles.length, 4);
  assert.equal(plan.timeLimitReached, true);
  assert.ok(plan.tiles.some((tile) => tile.limit === "time-budget"));
});

test("une durée négative ou non finie est invalide", () => {
  for (const timeBudgetMs of [-1, NaN, Infinity]) {
    assert.throws(() => planDemandTiles(8, 8, () => 1, { timeBudgetMs }), RangeError);
  }
});
