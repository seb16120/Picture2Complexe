import assert from "node:assert/strict";
import { test } from "node:test";
import { compileExpression } from "../src/expression/index.ts";
import { buildWarpMesh } from "../src/render/mesh-geometry.ts";

function triangleArea(triangles: Float64Array, index: number): number {
  const ax = triangles[index + 4] - triangles[index];
  const ay = triangles[index + 5] - triangles[index + 1];
  const bx = triangles[index + 8] - triangles[index];
  const by = triangles[index + 9] - triangles[index + 1];
  return (ax * by - ay * bx) / 2;
}

function meshArea(triangles: Float64Array): number {
  let area = 0;
  for (let index = 0; index < triangles.length; index += 12) area += triangleArea(triangles, index);
  return area;
}

test("l’identité garde les indices de centres et couvre jusqu’aux demi-pixels extérieurs", () => {
  const { triangles, unknownCells, limited } = buildWarpMesh(25, 13, compileExpression("z"), { baseStep: 9 });
  assert.equal(unknownCells, 0);
  assert.equal(limited, false);
  assert.equal(meshArea(triangles), 25 * 13);
  assert.equal(triangles.length, 6 * 4 * 12);
  const x: number[] = [];
  const y: number[] = [];
  for (let index = 0; index < triangles.length; index += 4) {
    x.push(triangles[index]);
    y.push(triangles[index + 1]);
    assert.ok(Math.abs(triangles[index] - triangles[index + 2]) < 1e-12);
    assert.ok(Math.abs(triangles[index + 1] - triangles[index + 3]) < 1e-12);
  }
  assert.deepEqual([Math.min(...x), Math.max(...x), Math.min(...y), Math.max(...y)], [-0.5, 24.5, -0.5, 12.5]);
});

test("le quart de tour garde le centre du rectangle et laisse le recadrage au rasteriseur", () => {
  const { triangles, unknownArea } = buildWarpMesh(9, 4, compileExpression("i*z"), { baseStep: 3 });
  assert.equal(unknownArea, 0);
  assert.equal(meshArea(triangles), 36);
  let outside = false;
  for (let index = 0; index < triangles.length; index += 4) {
    const [sx, sy, dx, dy] = triangles.subarray(index, index + 4);
    assert.ok(Math.abs(dx - (sy + 2.5)) < 1e-12);
    assert.ok(Math.abs(dy - (5.5 - sx)) < 1e-12);
    if (dy < -0.5 || dy > 3.5) outside = true;
  }
  assert.ok(outside);
});

test("une variation locale donne des feuilles fines et grossières sans jonctions ouvertes", () => {
  const width = 32;
  const height = 16;
  const sampleCounts = new Map<string, number>();
  const result = buildWarpMesh(width, height, {
    evaluate(z) {
      const key = z.re + "," + z.im;
      sampleCounts.set(key, (sampleCounts.get(key) ?? 0) + 1);
      return { re: z.re + Math.min(z.re, 0) ** 2, im: z.im };
    },
  }, { baseStep: 16, minStep: 2, tolerance: 0.1 });
  assert.equal(result.limited, false);
  assert.equal(result.unknownArea, 0);
  assert.equal(meshArea(result.triangles), width * height);
  assert.equal(result.probes, sampleCounts.size);
  assert.ok([...sampleCounts.values()].every((count) => count === 1));

  const seam = 15.5;
  const seamEdges = new Map<string, number>();
  let fineTriangles = 0;
  let coarseTriangles = 0;
  for (let offset = 0; offset < result.triangles.length; offset += 12) {
    const t = result.triangles.subarray(offset, offset + 12);
    if (t[0] < seam) fineTriangles += 1;
    else coarseTriangles += 1;
    for (let vertex = 0; vertex < 12; vertex += 4) {
      const other = (vertex + 4) % 12;
      if (t[vertex] !== seam || t[other] !== seam) continue;
      const low = t[vertex + 1] < t[other + 1] ? vertex : other;
      const high = low === vertex ? other : vertex;
      const edge = [...t.subarray(low, low + 4), ...t.subarray(high, high + 4)].join(",");
      seamEdges.set(edge, (seamEdges.get(edge) ?? 0) + 1);
    }
  }
  assert.ok(fineTriangles > coarseTriangles && coarseTriangles > 4);
  assert.ok(seamEdges.size > 1);
  assert.ok([...seamEdges.values()].every((count) => count === 2));
});

test("les cellules contenant un pôle sondé restent sans triangles", () => {
  const { triangles, unknownCells, unknownArea } = buildWarpMesh(32, 32, compileExpression("1/z"), {
    baseStep: 16, minStep: 1, tolerance: 0.75,
  });
  assert.ok(triangles.length > 0 && unknownCells > 0 && unknownArea > 0);
  assert.equal(meshArea(triangles) + unknownArea, 32 * 32);
  for (let index = 0; index < triangles.length; index += 4) {
    assert.ok(triangles[index] !== 15.5 || triangles[index + 1] !== 15.5);
  }
});

test("aucune cellule ne franchit la coupure détectée du logarithme", () => {
  const { triangles, unknownArea } = buildWarpMesh(64, 32, compileExpression("log(z)"), {
    baseStep: 16, minStep: 1, tolerance: 0.5,
  });
  assert.ok(triangles.length > 0 && unknownArea > 0);
  assert.equal(meshArea(triangles) + unknownArea, 64 * 32);
  for (let index = 0; index < triangles.length; index += 12) {
    const t = triangles.subarray(index, index + 12);
    const crossesNegativeAxis = Math.max(t[0], t[4], t[8]) < 31.5
      && Math.min(t[1], t[5], t[9]) <= 15.5 && Math.max(t[1], t[5], t[9]) > 15.5;
    assert.equal(crossesNegativeAxis, false);
  }
});

test("les budgets limitent le travail sans sacrifier un fond affine disponible", () => {
  const transform = compileExpression("z");
  const result = buildWarpMesh(86, 55, transform, { baseStep: 2, maxCells: 16, maxProbes: 80, maxTriangles: 48 });
  assert.equal(result.limited, true);
  assert.equal(result.unknownCells, 0);
  assert.equal(result.unknownArea, 0);
  assert.equal(meshArea(result.triangles), 86 * 55);
  assert.ok(result.cells <= 16 && result.probes <= 80 && result.triangles.length / 12 <= 48);

  const expired = buildWarpMesh(86, 55, transform, { deadline: performance.now() - 1 });
  assert.equal(expired.limited, true);
  assert.equal(expired.probes, 0);
  assert.equal(expired.triangles.length, 0);
  assert.equal(expired.unknownArea, 86 * 55);
});

test("une transformation partout invalide expose toute l’aire source comme inconnue", () => {
  const result = buildWarpMesh(7, 5, compileExpression("1/0"), { baseStep: 3 });
  assert.equal(result.triangles.length, 0);
  assert.equal(result.unknownCells, 6);
  assert.equal(result.unknownArea, 35);
});

test("le terme mixte affine les diagonales même si les bords et le centre sont exacts", () => {
  const { triangles, unknownArea } = buildWarpMesh(32, 32, {
    evaluate(z) { return { re: z.re, im: z.im + z.re * z.im }; },
  }, { baseStep: 32, tolerance: 0.75 });
  assert.ok(triangles.length > 4 * 12);
  assert.equal(unknownArea, 0);
  assert.equal(meshArea(triangles), 32 * 32);
});

test("à budget serré le maillage affine une cellule récupérable avant une zone sans intérieur valide", () => {
  const { triangles, limited, cells, unknownArea } = buildWarpMesh(32, 16, {
    evaluate(z) { return z.re > 0 ? null : { re: 12 * z.re ** 2, im: z.im }; },
  }, { baseStep: 16, minStep: 2, tolerance: 0.75, maxCells: 6 });
  assert.equal(limited, true);
  assert.equal(cells, 6);
  assert.equal(unknownArea, 16 * 16);
  assert.equal(meshArea(triangles), 16 * 16);
  for (let index = 0; index < triangles.length; index += 4) {
    assert.ok(triangles[index] <= 15.5);
  }
});
