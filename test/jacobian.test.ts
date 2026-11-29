import assert from "node:assert/strict";
import { test } from "node:test";
import { compileCompositionSteps } from "../src/expression/composition.ts";
import { compileExpression } from "../src/expression/index.ts";
import { complex } from "../src/math/complex.ts";
import { estimateJacobian } from "../src/math/jacobian.ts";
import type { Jacobian2 } from "../src/math/jacobian.ts";

const pixelsPerUnit = 800;

function assertJacobian(actual: Jacobian2 | null, expected: Jacobian2): void {
  assert.ok(actual);
  for (const entry of ["xx", "xy", "yx", "yy"] as const) {
    assert.ok(Math.abs(actual[entry] - expected[entry]) < 1e-7, entry + ": " + actual[entry] + " ≠ " + expected[entry]);
  }
}

test("le jacobien de l’identité ne dépend pas de l’échelle source", () => {
  const identity = compileExpression("z");
  for (const scale of [0.5, pixelsPerUnit, 1e6]) {
    assertJacobian(estimateJacobian(identity, complex(-0.3, 0.7), scale), { xx: 1, xy: 0, yx: 0, yy: 1 });
  }
});

test("le carré et le cube ont un jacobien nul en leur point critique", () => {
  const square = compileExpression("z^2");
  assertJacobian(estimateJacobian(square, complex(0.3, 0.4), pixelsPerUnit), { xx: 0.6, xy: -0.8, yx: 0.8, yy: 0.6 });
  for (const expression of [square, compileExpression("z^3"), compileExpression("abs(z)^4")]) {
    assertJacobian(estimateJacobian(expression, complex(0), pixelsPerUnit), { xx: 0, xy: 0, yx: 0, yy: 0 });
  }
});

test("le jacobien de l’exponentielle suit sa dérivée complexe", () => {
  const point = complex(-0.4, 0.7);
  const re = Math.exp(point.re) * Math.cos(point.im);
  const im = Math.exp(point.re) * Math.sin(point.im);
  assertJacobian(estimateJacobian(compileExpression("exp(z)"), point, pixelsPerUnit), { xx: re, xy: -im, yx: im, yy: re });
});

test("rotation et conjugaison orientent correctement les axes réels et imaginaires", () => {
  const point = complex(-0.7, 0.1);
  assertJacobian(estimateJacobian(compileExpression("i*z"), point, pixelsPerUnit), { xx: 0, xy: -1, yx: 1, yy: 0 });
  assertJacobian(estimateJacobian(compileExpression("conj(z)"), point, pixelsPerUnit), { xx: 1, xy: 0, yx: 0, yy: -1 });
});

test("le module est différentiable hors de l’origine et sa cuspide est détectée même à faible amplitude", () => {
  const modulus = compileExpression("abs(z)");
  assertJacobian(estimateJacobian(modulus, complex(0.3, 0.4), pixelsPerUnit), { xx: 0.6, xy: 0.8, yx: 0, yy: 0 });
  assert.equal(estimateJacobian(modulus, complex(0), pixelsPerUnit), null);
  assert.equal(estimateJacobian(compileExpression("1e-12 * abs(z)"), complex(0), pixelsPerUnit), null);
});

test("les coupures de log et sqrt et les singularités à l’origine sont écartées", () => {
  for (const expression of ["log(z)", "sqrt(z)"]) {
    const transform = compileExpression(expression);
    for (const point of [complex(-0.5), complex(-0.5, -0), complex(0)]) {
      assert.equal(estimateJacobian(transform, point, pixelsPerUnit), null, expression);
    }
  }
  assert.equal(estimateJacobian(compileExpression("1/z"), complex(0), pixelsPerUnit), null);
});

test("les sondes peuvent se rapprocher pour éviter la coupure voisine", () => {
  const point = complex(-0.5, 0.00002);
  const norm = point.re * point.re + point.im * point.im;
  const re = point.re / norm;
  const im = -point.im / norm;
  assertJacobian(estimateJacobian(compileExpression("log(z)"), point, pixelsPerUnit), { xx: re, xy: -im, yx: im, yy: re });
});

test("le jacobien de la composition suit l’ordre des transformations", () => {
  const transform = compileCompositionSteps([{ presetId: "square" }, { presetId: "conj" }]);
  assertJacobian(estimateJacobian(transform, complex(0.3, 0.4), pixelsPerUnit), { xx: 0.6, xy: -0.8, yx: -0.8, yy: -0.6 });
});

test("une entrée invalide ou une variation masquée par l’arrondi ne produit pas de faux jacobien", () => {
  const identity = compileExpression("z");
  for (const scale of [0, -1, NaN, Infinity]) assert.equal(estimateJacobian(identity, complex(0), scale), null);
  assert.equal(estimateJacobian(identity, complex(Infinity), pixelsPerUnit), null);
  assert.equal(estimateJacobian(compileExpression("1e16+z"), complex(0), pixelsPerUnit), null);
});

test("le nombre de sondes reste borné lorsque le voisinage est invalide", () => {
  let calls = 0;
  const transform = {
    evaluate(point: Readonly<{ re: number; im: number }>) {
      calls += 1;
      return point.re === 0 && point.im === 0 ? complex(0) : null;
    },
  };
  assert.equal(estimateJacobian(transform, complex(0), pixelsPerUnit), null);
  assert.ok(calls > 1 && calls <= 13);
});
