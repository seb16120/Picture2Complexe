import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { compileExpression } from "../src/expression/index.ts";
import { compileCompositionSteps } from "../src/expression/composition.ts";
import { renderDirect } from "../src/render/direct.ts";
import { getInversePreset, renderInverse } from "../src/render/inverse.ts";
import { createWasmRenderer } from "../src/render/wasm.js";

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

test("les quatre filtres conservent le cadre, le préfiltrage et les pixels du rendu inverse", { skip }, () => {
  assert.ok(wasm);
  let maxColorDelta = 0;
  for (const size of [[7, 5], [16, 16], [23, 18], [45, 29]]) {
    const source = image(...size);
    for (const id of ["identity", "rotate90", "rotate30", "shrink50"]) {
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
