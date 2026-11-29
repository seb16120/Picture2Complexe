import assert from "node:assert/strict";
import { test } from "node:test";
import { compileExpression, ExpressionSyntaxError } from "../src/expression/index.ts";
import { complex } from "../src/math/complex.ts";
import type { Complex, ComplexValue } from "../src/math/complex.ts";

const origin = complex(0);

function calculate(source: string, z = origin): ComplexValue {
  return compileExpression(source).evaluate(z);
}

function assertComplex(actual: ComplexValue, expected: Complex): void {
  assert.notEqual(actual, null);
  if (actual === null) return;
  for (const part of ["re", "im"] as const) {
    const target = expected[part];
    const tolerance = 1e-12 * Math.max(1, Math.abs(target));
    assert.ok(Math.abs(actual[part] - target) <= tolerance, `${part}: ${actual[part]} ≠ ${target}`);
  }
}

test("une expression se compile une fois et s’évalue sur plusieurs points", () => {
  const identity = compileExpression("z");
  for (const point of [origin, complex(2, -3), complex(-1, 4)]) {
    assert.deepEqual(identity.evaluate(point), point);
  }
});

test("translations, rotations et conjugaison", () => {
  const point = complex(2, -3);
  assertComplex(calculate("z + 2 - i", point), complex(4, -4));
  assertComplex(calculate("i*z", point), complex(3, 2));
  assertComplex(calculate("exp(i*pi/2)*z", point), complex(3, 2));
  assertComplex(calculate("conj(z)", point), complex(2, 3));
  assertComplex(calculate("abs(3 + 4*i)"), complex(5));
});

test("carré, cube, inverse et puissance négative", () => {
  const point = complex(1, 2);
  assertComplex(calculate("z^2", point), complex(-3, 4));
  assertComplex(calculate("z^3", point), complex(-11, -2));
  assertComplex(calculate("1/z", point), complex(0.2, -0.4));
  assertComplex(calculate("z^-1", point), complex(0.2, -0.4));
});

test("nombres, constantes, précédence et associativité", () => {
  assertComplex(calculate("2.5e-1 + .5 + 1."), complex(1.75));
  assertComplex(calculate("exp(1) + 2*z + 3*i", complex(1, 1)), complex(Math.E + 2, 5));
  assertComplex(calculate("2^3^2"), complex(512));
  assertComplex(calculate("-2^2"), complex(-4));
  assertComplex(calculate("(-2)^2"), complex(4));
  assertComplex(calculate("2^-2"), complex(0.25));
  assertComplex(calculate("12/3*2 - 2 - 1"), complex(5));
  assertComplex(calculate(" +z * -i ", complex(2, 3)), complex(3, -2));
});

test("fonctions imbriquées dans l’ordre donné par l’expression", () => {
  const point = complex(1, 1);
  assertComplex(calculate("exp(z^2)", point), complex(Math.cos(2), Math.sin(2)));
  assertComplex(calculate("exp(z)^2", point), complex(Math.exp(2) * Math.cos(2), Math.exp(2) * Math.sin(2)));
});

test("sinus, cosinus et tangente complexes", () => {
  assertComplex(calculate("sin(i)"), complex(0, Math.sinh(1)));
  assertComplex(calculate("cos(i)"), complex(Math.cosh(1)));
  assertComplex(calculate("tan(i)"), complex(0, Math.tanh(1)));
  assertComplex(calculate("tan(2 - 1000*i)"), complex(0, -1));
  assertComplex(calculate("tan(pi/2 + i)"), complex(0, 1 / Math.tanh(1)));
});

test("log et sqrt choisissent toujours le bord supérieur sur la coupure", () => {
  for (const imaginary of [0, -0]) {
    assertComplex(calculate("log(z)", complex(-2, imaginary)), complex(Math.log(2), Math.PI));
    assertComplex(calculate("sqrt(z)", complex(-4, imaginary)), complex(0, 2));
  }
  assertComplex(calculate("sqrt(-4)"), complex(0, 2));
  assert.deepEqual(calculate("sqrt(0)"), origin);
});

test("log, sqrt et puissance suivent le côté d’approche hors de la coupure", () => {
  const offset = 1e-10;
  for (const sign of [-1, 1]) {
    const point = complex(-4, sign * offset);
    assertComplex(calculate("sqrt(z)", point), complex(offset / 4, sign * 2));
    assertComplex(calculate("log(z)", point), complex(Math.log(4), sign * (Math.PI - offset / 4)));
  }
  assertComplex(calculate("(-4)^0.5"), complex(0, 2));
  assertComplex(calculate("i^i"), complex(Math.exp(-Math.PI / 2)));
  assertComplex(calculate("0^0.5"), origin);
});

test("Möbius avec coefficients complexes, déterminant non nul et pôle", () => {
  assertComplex(calculate("mobius(z, i, 1, 1, 0)", complex(1, 1)), complex(0.5, 0.5));
  assertComplex(calculate("mobius(z, 1, 2, 3, 4)", complex(2, 1)), complex(43 / 109, -2 / 109));
  assert.equal(calculate("mobius(z, 1, i, 2, 2*i)"), null);
  assert.equal(calculate("mobius(z, 1, 0, 1, -2)", complex(2)), null);
});

test("pôles, valeurs indéfinies et dépassements signalés par null", () => {
  for (const source of ["1/z", "log(0)", "tan(pi/2)", "tan(-pi/2)", "tan(3*pi/2)", "tan(11*pi/2)",
    "sqrt(1/z)", "0^0", "0^-1", "0^i", "exp(1000)", "1e308*10"]) {
    assert.equal(calculate(source), null, source);
  }
  for (const point of [complex(Infinity), complex(0, NaN)]) {
    assert.equal(calculate("z", point), null);
  }
  const nearPole = calculate("tan(pi/2 + 1e-12)");
  assert.ok(nearPole !== null && nearPole.re < -1e10);
});

test("certains calculs restent représentables aux extrêmes de la double précision", () => {
  for (const scale of [Number.MAX_VALUE, Number.MIN_VALUE]) {
    const point = complex(scale, scale);
    assertComplex(calculate("z/z", point), complex(1));
    const root = calculate("sqrt(z)", point);
    assert.ok(root !== null && root.re > 0 && root.im > 0);
    assertComplex(calculate("log(z)", point), complex(Math.log(scale) + Math.LN2 / 2, Math.PI / 4));
  }
  assertComplex(calculate("mobius(z, 1e308, 1e308, 1e308, 9e307)", complex(1)), complex(20 / 19));
});

test("les erreurs de syntaxe identifient la position de l’entrée invalide", () => {
  assert.throws(() => compileExpression("2z"), (error: unknown) =>
    error instanceof ExpressionSyntaxError && error.offset === 1,
  );
  for (const source of ["", "z+", "(z", "z)", "2i", "z(z)", "sin()", "sin(z, i)",
    "sin z", "mobius(z, 1, 2, 3)", "1e309", "3,14", "z.re", "[z]", "z = 1", "foo(z)"]) {
    assert.throws(() => compileExpression(source), ExpressionSyntaxError, source);
  }
});

test("longueur, nombre de jetons et imbrication plafonnés", () => {
  assert.throws(() => compileExpression(" ".repeat(2049)), /trop longue/);
  assert.throws(() => compileExpression(Array(129).fill("z").join("+")), /Trop d’éléments/);
  assert.throws(() => compileExpression("(".repeat(33) + "z" + ")".repeat(33)), /trop imbriquée/);
  assert.throws(() => compileExpression("1^".repeat(33) + "z"), /trop imbriquée/);
  assertComplex(calculate(Array(128).fill("1").join("+")), complex(128));
});

test("ln désigne le même logarithme naturel complexe que log", () => {
  assert.deepEqual(calculate("ln(z)", complex(-2, -0)), calculate("log(z)", complex(-2, -0)));
  assert.equal(calculate("ln(0)"), null);
});
