import assert from "node:assert/strict";
import { test } from "node:test";
import { dividerKeyValue } from "../src/view/comparison.js";

test("les touches fléchées déplacent le séparateur sans dépasser les bords", () => {
  assert.equal(dividerKeyValue(50, "ArrowLeft"), 49);
  assert.equal(dividerKeyValue(50, "ArrowRight"), 51);
  assert.equal(dividerKeyValue(0, "ArrowDown"), 0);
  assert.equal(dividerKeyValue(100, "ArrowUp"), 100);
});

test("le séparateur accepte un déplacement large et les deux extrémités", () => {
  assert.equal(dividerKeyValue(95, "PageUp"), 100);
  assert.equal(dividerKeyValue(5, "PageDown"), 0);
  assert.equal(dividerKeyValue(50, "Home"), 0);
  assert.equal(dividerKeyValue(50, "End"), 100);
  assert.equal(dividerKeyValue(50, "+"), null);
});
