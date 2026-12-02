import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { compileExpression } from "../src/expression/index.ts";
import { compileCompositionSteps } from "../src/expression/composition.ts";
import { renderDirect } from "../src/render/direct.ts";
import { getInversePreset, renderInverse } from "../src/render/inverse.ts";
import { createWasmRenderer } from "../src/render/wasm.js";
import { buildWarpMesh } from "../src/render/mesh-geometry.ts";
import { centerVisiblePixels, fitTransformBounds, meshBounds, meshForFrame } from "../src/export/framing.js";

const binary = new URL("../native/target/wasm32-unknown-unknown/release/picture2complexe_engine.wasm", import.meta.url);
const skip = existsSync(binary) ? false : "Construire le module avec npm run build:wasm";
const wasm = skip ? null : createWasmRenderer(new WebAssembly.Instance(new WebAssembly.Module(readFileSync(binary))).exports);

function image(width, height) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    data.set([i * 31 % 256, i * 73 % 256, i * 11 % 256, [0, 87, 177, 255][i % 4]], i * 4);
  }
  return { width, height, data };
}

test("le transport direct Rust reproduit les pixels, pôles, collisions et compteurs", { skip }, () => {
  assert.ok(wasm);
  const expressions = ["z", "i*z", "z^2", "z^3", "1/z", "1e308*z", "tan(pi/2)", "0^0", "z^(-2)",
    "conj(z)", "abs(z)", "exp(z)", "log(z)", "ln(z)", "sqrt(z)", "sin(z)", "cos(z)", "tan(z)",
    "sin(tan(exp(z)))", "mobius(z, i, 1, 1, 0)", "exp(i*pi/6)*z", "0", "z+.2-i/3"];
  for (const size of [[17, 17], [24, 13], [26, 20]]) {
    const source = image(...size);
    for (const expression of expressions) {
      const transform = compileExpression(expression);
      assert.deepEqual(wasm.direct(source, transform), renderDirect(source, transform), size + " · " + expression);
    }
  }
});

test("les compositions, y compris Möbius répété, suivent le même ordre en Rust et en TypeScript", { skip }, () => {
  assert.ok(wasm);
  const source = image(27, 19);
  const cases = [
    [],
    [{ presetId: "exp" }, { presetId: "log" }],
    [{ presetId: "cube" }, { presetId: "conj" }, { presetId: "inverse" }],
    [{ presetId: "enlarge", factor: "3" }, { presetId: "square" }, { presetId: "shrink", factor: "2,5" }],
    [
      { presetId: "exp" }, { presetId: "tan" },
      { presetId: "mobius", coefficients: { a: "i", b: "1", c: "1", d: "0" } },
      { presetId: "mobius", coefficients: { a: "1", b: "0", c: "0", d: "1+i" } },
      { presetId: "sin" },
    ],
  ];
  for (const steps of cases) {
    const composition = compileCompositionSteps(steps);
    assert.deepEqual(wasm.direct(source, composition), renderDirect(source, composition), composition.formula);
  }
});

test("les trois modes arithmétiques évaluent leurs termes sur z en Rust et TypeScript", { skip }, () => {
  const source = image(27, 19);
  const steps = [
    { presetId: "sin", parameters: { a: "2", b: "0.5", p: "2" } },
    { presetId: "cos", parameters: { a: "i", b: "2", p: "1" } },
    { presetId: "enlarge", factor: "2" },
  ];
  for (const mode of ["add", "divide", "multiply"]) {
    const transform = compileCompositionSteps(steps, mode);
    assert.ok(transform.program?.length);
    assert.deepEqual(wasm.direct(source, transform), renderDirect(source, transform), mode);
  }
  const mixed = compileCompositionSteps([
    { presetId: "power", parameters: { a: "2", b: "3", p: "2" } },
    { presetId: "log", parameters: { a: "4", b: "5", p: "3" } },
    { presetId: "sqrt", operator: "divide", parameters: { a: "6", b: "7", p: "2" } },
  ], "add");
  assert.deepEqual(wasm.direct(source, mixed), renderDirect(source, mixed));
});

test("les quatre filtres conservent le cadre, le préfiltrage et les pixels du rendu inverse", { skip }, () => {
  assert.ok(wasm);
  let maxColorDelta = 0;
  for (const size of [[7, 5], [16, 16], [23, 18], [45, 29]]) {
    const source = image(...size);
    for (const id of ["identity", "rotate90", "rotate30", "shrink50", "rotate180", "rotate270", "enlarge200"]) {
      const inverse = getInversePreset(id);
      for (const filter of ["nearest", "bilinear", "bicubic", "lanczos"]) {
        for (const footprint of new Set([1, inverse.footprint])) {
          const actual = wasm.inverse(source, id, filter, footprint);
          const expected = renderInverse(source, inverse, filter, footprint);
          assert.ok(actual);
          const { data, ...actualCounters } = actual;
          const { data: reference, ...expectedCounters } = expected;
          assert.deepEqual(actualCounters, expectedCounters, id + " " + filter);
          for (let offset = 0; offset < data.length; offset++) {
            const delta = Math.abs(data[offset] - reference[offset]);
            maxColorDelta = Math.max(maxColorDelta, delta);
            assert.ok(delta <= 1, [size, id, filter, offset, data[offset], reference[offset]].join(" · "));
          }
        }
      }
    }
  }
  assert.ok(maxColorDelta <= 1);
});

test("une expression sans programme compilé utilise le rendu de référence", { skip }, () => {
  assert.ok(wasm);
  assert.equal(wasm.direct(image(4, 3), { evaluate: (z) => z }), null);
  assert.equal(wasm.inverse(image(4, 3), "inconnu", "nearest", 1), null);
});

test("le maillage distingue un vrai trou alpha du domaine sans couverture", { skip }, () => {
  const width = 73;
  const height = 62;
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const hole = x >= 25 && x <= 35 && y >= 24 && y <= 34;
      data.set(hole ? [0, 0, 0, 0] : [41, 86, 151, 255], (y * width + x) * 4);
    }
  }
  const source = { width, height, data };
  const identity = buildWarpMesh(width, height, compileExpression("z"));
  const result = wasm.mesh(source, identity.triangles, { diagnostic: true });
  assert.ok(result);
  assert.deepEqual(result.data, data);
  assert.ok(result.coverage.every((value) => value === 1));
  assert.equal(result.covered - result.visible, 121);

  const shifted = buildWarpMesh(width, height, compileExpression("z+0.5"));
  const translated = wasm.mesh(source, shifted.triangles, { diagnostic: true });
  assert.ok(translated);
  assert.equal(translated.coverage[0], 0);
  assert.equal(translated.data[3], 0);
});

test("les tuiles reproduisent le parcours dense pour le maillage, qualités et collisions incluses", { skip }, () => {
  const source = image(193, 141);
  for (const formula of ["z", "z/2", "z^2-0.6", "1/z", "log(z)"]) {
    const geometry = buildWarpMesh(source.width, source.height, compileExpression(formula));
    const dense = wasm.mesh(source, geometry.triangles, { tiled: false, diagnostic: true });
    const tiled = wasm.mesh(source, geometry.triangles, { tiled: true, diagnostic: true });
    assert.ok(dense, formula);
    assert.ok(tiled, formula);
    for (const key of ["data", "coverage", "triangles", "covered", "overlaps", "visible"]) {
      assert.deepEqual(tiled[key], dense[key], formula + " · " + key);
    }
  }
});

test("l’export tuilé recentre le motif de la composition en dehors du cadre source", { skip }, () => {
  const width = 160;
  const height = 120;
  const data = new Uint8ClampedArray(width * height * 4).fill(255);
  const source = { width, height, data };
  for (const shift of ["", "+0.35"]) {
    const formula = compileExpression("sin(cos(z))" + shift);
    const mesh = buildWarpMesh(width, height, formula);
    const defaultFrame = wasm.mesh(source, mesh.triangles);
    const bounds = meshBounds(mesh.triangles);
    assert.equal(bounds.right > width - 0.5, Boolean(shift));
    const frame = fitTransformBounds({ width: 90, height: 160 }, bounds);
    const reframed = wasm.mesh(source, meshForFrame(mesh.triangles, source, frame), { ...frame, diagnostic: true });
    assert.ok(defaultFrame);
    assert.ok(reframed);
    assert.equal(reframed.width, 90);
    assert.equal(reframed.height, 160);
    assert.equal(reframed.coverage.length, 90 * 160);
    assert.equal(frame.scale, 1);
    if (shift) assert.ok(defaultFrame.visible < reframed.visible);
    const offset = centerVisiblePixels(reframed);
    assert.ok(Math.abs(offset.x) <= 1);
    assert.ok(Math.abs(offset.y) <= 1);
  }
});

test("le carré moins 0,6 couvre le domaine intérieur de ses deux antécédents", { skip }, () => {
  const width = 161;
  const height = 121;
  const geometry = buildWarpMesh(width, height, compileExpression("z^2-0.6"));
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    const color = y < (height - 1) / 2 ? [208, 30, 20, 255] : [25, 58, 202, 255];
    for (let x = 0; x < width; x++) data.set(color, (y * width + x) * 4);
  }
  const source = { width, height, data };
  const result = wasm.mesh(source, geometry.triangles, { diagnostic: true });
  const direct = wasm.direct(source, compileExpression("z^2-0.6"));
  assert.ok(result);
  let checked = 0;
  let directHoles = 0;
  for (let y = 0; y < height; y++) {
    const im = ((height - 1) / 2 - y) / (width / 2);
    for (let x = 0; x < width; x++) {
      const re = (x - (width - 1) / 2) / (width / 2) + 0.6;
      const magnitude = Math.hypot(re, im);
      const rootX = Math.sqrt((magnitude + re) / 2);
      const rootY = Math.sqrt((magnitude - re) / 2);
      // Leave a margin around the critical point, the color seam and domain boundaries.
      if (rootX > 0.93 || rootY > 0.67 || rootY < 0.12 || magnitude < 0.15) continue;
      const offset = (y * width + x) * 4;
      assert.equal(result.coverage[offset / 4], 1);
      assert.deepEqual([...result.data.subarray(offset, offset + 4)], [208, 30, 20, 255]);
      directHoles += Number(direct.data[offset + 3] === 0);
      checked++;
    }
  }
  assert.ok(checked > 500);
  assert.ok(directHoles > 0);
});
