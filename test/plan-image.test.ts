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
