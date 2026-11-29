import assert from "node:assert/strict";
import { test } from "node:test";
import { moveStep } from "../src/expression/composition-order.js";
import { compileComposition } from "../src/expression/composition.ts";

test("une étape glissée conserve son identité et change l’ordre de la formule", () => {
  const original = ["exp", "square", "log"];
  const next = moveStep(original, 2, 0);
  assert.deepEqual(next, ["log", "exp", "square"]);
  assert.deepEqual(original, ["exp", "square", "log"]);
  assert.equal(compileComposition(next).formula, "(exp(log(z)))^2");
  assert.deepEqual(moveStep(next, 0, 2), original);
});

test("une étape ne sort pas de la chaîne et une position inchangée est ignorée", () => {
  const original = ["exp", "square"];
  for (const [from, to] of [[0, 0], [0, -1], [1, 2], [0.5, 1]]) {
    assert.equal(moveStep(original, from, to), original);
  }
});
