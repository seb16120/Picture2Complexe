import assert from "node:assert/strict";
import { test } from "node:test";
import { compileComposition, compositionPresets } from "../src/expression/composition.ts";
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
