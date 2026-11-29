import assert from "node:assert/strict";
import { test } from "node:test";
import { compileExpression } from "../src/expression/index.ts";
import { compileCompositionSteps } from "../src/expression/composition.ts";
import { measureDemandAt } from "../src/math/resolution.ts";

test("la demande convertit le jacobien de la fonction en rapport de pixels", () => {
  const measured = measureDemandAt(compileExpression("z^2"), { re: 0.4, im: 0.3 }, 320, 400);
  assert.ok(measured);
  assert.ok(Math.abs(measured.min - 1.25) < 1e-6);
  assert.ok(Math.abs(measured.max - 1.25) < 1e-6);
  assert.ok(Math.abs(measured.area - 1.5625) < 1e-6);
  assert.equal(measured.orientation, 1);
});

test("la demande suit la composition réelle de la chaîne", () => {
  const transform = compileCompositionSteps([{ presetId: "square" }, { presetId: "conj" }]);
  const measured = measureDemandAt(transform, { re: 0.4, im: 0.3 }, 320, 320);
  assert.ok(measured);
  assert.ok(Math.abs(measured.min - 1) < 1e-6);
  assert.ok(Math.abs(measured.max - 1) < 1e-6);
  assert.equal(measured.orientation, -1);
});

test("une singularité ou une échelle invalide ne donne aucune demande exploitable", () => {
  const inverse = compileExpression("1/z");
  assert.equal(measureDemandAt(inverse, { re: 0, im: 0 }, 320, 320), null);
  assert.equal(measureDemandAt(inverse, { re: 1, im: 1 }, 320, 0), null);
  assert.equal(measureDemandAt(inverse, { re: 1, im: 1 }, 0, 320), null);
});
