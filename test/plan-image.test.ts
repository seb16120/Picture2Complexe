import assert from "node:assert/strict";
import { test } from "node:test";
import { compileExpression } from "../src/expression/index.ts";
import { planImageResolution } from "../src/render/plan-image.ts";

test("l’identité conserve le niveau ×1 à échelle égale", () => {
  const { tiles } = planImageResolution(compileExpression("z"), 55, 33, 27.5, {
    minTileSize: 8,
    maxTileSize: 24,
  });
  assert.ok(tiles.length > 1);
  for (const tile of tiles) {
    assert.equal(tile.scale, 1);
    assert.ok(tile.maxDemand !== null && Math.abs(tile.maxDemand - 1) < 1e-6);
  }
});

test("la demande de résolution tient compte de l’échelle de destination", () => {
  const { tiles } = planImageResolution(compileExpression("z"), 80, 40, 100);
  assert.ok(tiles.length > 0);
  for (const tile of tiles) {
    assert.equal(tile.scale, 4);
    assert.ok(tile.maxDemand !== null && Math.abs(tile.maxDemand - 2.5) < 1e-6);
  }
});

test("le carré augmente la demande en s’éloignant du centre de l’image", () => {
  const { tiles } = planImageResolution(compileExpression("z^2"), 129, 65, 64.5, {
    minTileSize: 8,
    maxTileSize: 32,
  });
  function find(x: number, y: number) {
    return tiles.find((tile) => x >= tile.x && x < tile.x + tile.width
      && y >= tile.y && y < tile.y + tile.height);
  }
  const center = find(64, 32)?.maxDemand;
  const edge = find(0, 32)?.maxDemand;
  assert.ok(typeof center === "number" && typeof edge === "number");
  assert.ok(edge > center + 1);
});

test("un point singulier reste sans niveau estimé", () => {
  const { tiles } = planImageResolution(compileExpression("1/z"), 1, 1);
  assert.equal(tiles.length, 1);
  assert.equal(tiles[0].scale, null);
  assert.equal(tiles[0].maxDemand, null);
});

test("le planificateur refuse une échelle de destination invalide", () => {
  assert.throws(() => planImageResolution(compileExpression("z"), 80, 40, 0), RangeError);
});

test("la grille 8K UHD couvre toute l’image en 2 040 tuiles d’au plus 128 pixels", () => {
  // Force la restitution immédiate de la géométrie, avant toute mesure coûteuse.
  const plan = planImageResolution(compileExpression("z^2"), 7680, 4320, 3840, { timeBudgetMs: 0 });
  assert.equal(plan.tiles.length, 2040);
  assert.equal(plan.timeLimitReached, true);
  assert.equal(plan.sampleCount, 0);
  assert.ok(plan.tiles.every((tile) => tile.width <= 128 && tile.height <= 128 && tile.limit === "time-budget"));
  const rows = new Map<number, typeof plan.tiles[number][]>();
  for (const tile of plan.tiles) {
    if (!rows.has(tile.y)) rows.set(tile.y, []);
    rows.get(tile.y)?.push(tile);
  }

  let y = 0;
  for (const [top, tiles] of rows) {
    assert.equal(top, y);
    assert.equal(tiles.length, 60);
    let x = 0;
    for (const tile of tiles) {
      assert.equal(tile.x, x);
      assert.equal(tile.height, tiles[0].height);
      x += tile.width;
    }
    assert.equal(x, 7680);
    y += tiles[0].height;
  }
  assert.equal(rows.size, 34);
  assert.equal(y, 4320);
});

test("la planification de l’image arrête ses sondes avant le plafond de 333 ms", (t) => {
  let elapsed = 0;
  t.mock.method(performance, "now", () => elapsed);
  const transform = {
    evaluate(z: { re: number; im: number }) {
      elapsed += 1;
      return z;
    },
  };
  const plan = planImageResolution(transform, 1920, 1080, 960, { timeBudgetMs: 700 });
  assert.equal(plan.timeLimitReached, true);
  assert.ok(elapsed >= 300 && elapsed <= 333);
  assert.ok(plan.tiles.some((tile) => tile.limit === "time-budget"));
});

test("les profils 1080p et 4K ont des plafonds de tuiles différents", (t) => {
  t.mock.method(performance, "now", () => 0);
  const transform = compileExpression("z^2");
  for (const [width, height, maxTiles] of [[1920, 1080, 2048], [3840, 2160, 1024]]) {
    const plan = planImageResolution(transform, width, height, width / 2, { relativeVariation: 0 });
    assert.equal(plan.tiles.length, maxTiles);
    assert.equal(plan.tileLimitReached, true);
  }
});

test("la 8K bénéficie d’un plafond de temps de 500 ms", (t) => {
  let elapsed = 0;
  t.mock.method(performance, "now", () => elapsed);
  const transform = {
    evaluate(z: { re: number; im: number }) {
      elapsed += 1;
      return z;
    },
  };
  const plan = planImageResolution(transform, 7680, 4320, 3840, { timeBudgetMs: 900 });
  assert.equal(plan.timeLimitReached, true);
  assert.ok(elapsed > 333 && elapsed <= 500);
  assert.equal(plan.tiles.length, 2040);
  assert.ok(plan.tiles.some((tile) => tile.limit === "time-budget"));
});
