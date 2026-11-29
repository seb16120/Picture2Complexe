import assert from "node:assert/strict";
import { test } from "node:test";
import { compileComposition, compileCompositionSteps, compositionPresets, defaultMobiusCoefficients }
  from "../src/expression/composition.ts";
import { compileExpression } from "../src/expression/index.ts";
import { complex } from "../src/math/complex.ts";
import { renderDirect } from "../src/render/direct.ts";

test("le catalogue expose onze fonctions distinctes qui compilent individuellement", () => {
  const ids = compositionPresets.map(({ id }) => id);
  assert.equal(ids.length, 11);
  assert.equal(new Set(ids).size, ids.length);
  for (const id of ids) {
    assert.notEqual(compileComposition([id]).evaluate(complex(0.5)), null);
  }
});

test("la composition vide représente l’identité", () => {
  const composition = compileComposition([]);
  assert.equal(composition.formula, "z");
  assert.deepEqual(composition.evaluate(complex(-2, 3)), complex(-2, 3));
  assert.equal(composition.evaluate(complex(Infinity, 1)), null);
});

test("la composition évalue les fonctions de la première à la dernière sélection", () => {
  const expThenSquare = compileComposition(["exp", "square"]);
  const squareThenExp = compileComposition(["square", "exp"]);
  assert.equal(expThenSquare.formula, "(exp(z))^2");
  assert.equal(squareThenExp.formula, "exp(z^2)");

  const start = complex(1);
  assert.deepEqual(expThenSquare.evaluate(start), compileExpression(expThenSquare.formula).evaluate(start));
  assert.deepEqual(squareThenExp.evaluate(start), compileExpression(squareThenExp.formula).evaluate(start));
  assert.notDeepEqual(expThenSquare.evaluate(start), squareThenExp.evaluate(start));
});

test("la formule emboîte exponentielle, tangente, Möbius et sinus", () => {
  const composition = compileComposition(["exp", "tan", "mobius", "sin"]);
  assert.equal(composition.formula, "sin(mobius(tan(exp(z)), 1, 0, 0, 1))");
  const formula = compileExpression(composition.formula);
  for (const point of [complex(-0.5), complex(0.2, 0.4)]) {
    const expected = formula.evaluate(point);
    assert.notEqual(expected, null);
    assert.deepEqual(composition.evaluate(point), expected);
  }
});

test("un pôle à la première étape reste invalide pour toute la composition", () => {
  assert.equal(compileComposition(["inverse", "exp"]).evaluate(complex(0)), null);
  assert.deepEqual(compileComposition(["exp", "inverse"]).evaluate(complex(0)), complex(1));
});

test("la V0.1.5 refuse une fonction inconnue ou sélectionnée deux fois", () => {
  assert.throws(() => compileComposition(["square", "sin", "square"]), /déjà présente/);
  assert.throws(() => compileComposition(["unknown"]), /inconnue/);
});

test("le rendu reçoit la composition des coordonnées et ne perd pas de pixels à l’étape intermédiaire", () => {
  const source = {
    width: 3,
    height: 1,
    data: Uint8ClampedArray.of(10, 20, 30, 255, 40, 50, 60, 255, 70, 80, 90, 255),
  };
  const composed = renderDirect(source, compileComposition(["exp", "log"]));
  const intermediate = renderDirect(source, compileComposition(["exp"]));
  const twoRenders = renderDirect(intermediate, compileComposition(["log"]));
  assert.deepEqual(composed.data, source.data);
  assert.notDeepEqual(twoRenders.data, source.data);
});

test("la nouvelle API permet de répéter explicitement le même préréglage", () => {
  const composition = compileCompositionSteps([{ presetId: "square" }, { presetId: "square" }]);
  assert.equal(composition.formula, "(z^2)^2");
  assert.deepEqual(composition.evaluate(complex(2)), complex(16));
  assert.throws(() => compileComposition(["square", "square"]), /déjà présente/);
});

test("les occurrences de Möbius gardent des coefficients complexes indépendants", () => {
  const plusI = { ...defaultMobiusCoefficients, b: "i" };
  const double = { ...defaultMobiusCoefficients, a: "sqrt(4)" };

  const composition = compileCompositionSteps([
    { presetId: "mobius", coefficients: plusI },
    { presetId: "mobius", coefficients: double },
  ]);
  assert.equal(composition.formula, "mobius(mobius(z, 1, i, 0, 1), sqrt(4), 0, 0, 1)");
  assert.deepEqual(composition.evaluate(complex(3)), complex(6, 2));
  assert.deepEqual(compileExpression(composition.formula).evaluate(complex(3)), complex(6, 2));

  const reversed = compileCompositionSteps([
    { presetId: "mobius", coefficients: double },
    { presetId: "mobius", coefficients: plusI },
  ]);
  assert.deepEqual(reversed.evaluate(complex(3)), complex(6, 1));
});

test("une matrice de Möbius sans paramètres explicites reste l’identité", () => {
  const step = compileCompositionSteps([{ presetId: "mobius" }]);
  assert.equal(step.formula, "mobius(z, 1, 0, 0, 1)");
  assert.deepEqual(step.evaluate(complex(-2, 3)), complex(-2, 3));
});

test("un pôle dans un Möbius paramétré rend le reste de la composition indéfini", () => {
  const reciprocal = { a: "0", b: "1", c: "1", d: "0" };
  const composition = compileCompositionSteps([{ presetId: "mobius", coefficients: reciprocal }, { presetId: "exp" }]);
  assert.equal(composition.evaluate(complex(0)), null);
  assert.deepEqual(composition.evaluate(complex(2)), complex(Math.exp(0.5)));
});

test("les coefficients invalides sont attribués à la bonne occurrence", () => {
  for (const [expression, reason] of [
    [" ", /position/], ["sin(z)", /constante sans z/], ["a", /Nom inconnu/],
    ["1/0", /valeur indéfinie/], ["exp(1000)", /non finie/],
  ] as const) {
    assert.throws(
      () => compileCompositionSteps([{ presetId: "sin" }, {
        presetId: "mobius",
        coefficients: { ...defaultMobiusCoefficients, d: expression },
      }]),
      (error) => error instanceof RangeError && /Étape 2, coefficient d/.test(error.message) && reason.test(error.message),
    );
  }
  assert.throws(() => compileCompositionSteps([{ presetId: "square", coefficients: defaultMobiusCoefficients }]), /Möbius/);
  assert.throws(() => compileCompositionSteps([{ presetId: "unknown" }]), /inconnue/);
});

test("la compilation vérifie le déterminant avec la normalisation de Möbius", () => {
  assert.throws(() => compileCompositionSteps([{ presetId: "mobius", coefficients: {
    a: "1", b: "i", c: "2", d: "2*i",
  } }]), /déterminant ad − bc/);
  assert.throws(() => compileCompositionSteps([{ presetId: "mobius", coefficients: {
    a: "1e308", b: "1e308", c: "1e308", d: "1e308",
  } }]), /déterminant ad − bc/);

  const composition = compileCompositionSteps([{ presetId: "mobius", coefficients: {
    a: "1e308", b: "1e308", c: "1e308", d: "9e307",
  } }]);
  assert.deepEqual(composition.evaluate(complex(1)), compileExpression(composition.formula).evaluate(complex(1)));
  assert.notEqual(composition.evaluate(complex(1)), null);
});
