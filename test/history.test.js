import assert from "node:assert/strict";
import { test } from "node:test";
import { createHistory, recordHistory, redoHistory, undoHistory } from "../src/expression/history.js";

function parameters(expression) {
  return { mode: "manual", expression, occurrences: [] };
}

test("l’historique annule et rétablit les instantanés dans l’ordre", () => {
  const initial = createHistory(parameters("z"));
  const first = recordHistory(initial, parameters("z+1"));
  const second = recordHistory(first, parameters("z^2"));
  assert.equal(undoHistory(initial), initial);
  assert.equal(redoHistory(second), second);

  const reversedOnce = undoHistory(second);
  const reversedTwice = undoHistory(reversedOnce);
  assert.equal(reversedOnce.present, first.present);
  assert.equal(reversedTwice.present, initial.present);
  assert.equal(undoHistory(reversedTwice), reversedTwice);
  assert.equal(redoHistory(reversedTwice).present, first.present);
  assert.deepEqual(redoHistory(redoHistory(reversedTwice)), second);
});

test("une édition identique préserve le redo, une nouvelle édition l’invalide", () => {
  const previous = parameters("z");
  const history = undoHistory(recordHistory(createHistory(previous), parameters("z+1")));
  assert.equal(recordHistory(history, { occurrences: [], expression: "z", mode: "manual" }), history);
  assert.deepEqual(redoHistory(history).present, parameters("z+1"));

  const replacement = recordHistory(history, parameters("z^2"));
  assert.deepEqual(replacement.future, []);
  assert.equal(redoHistory(replacement), replacement);
  assert.deepEqual(undoHistory(replacement).present, previous);
});

test("les plus anciens instantanés sortent seuls de la limite", () => {
  const first = createHistory(parameters("z"), 3);
  const second = recordHistory(first, parameters("z+1"));
  const third = recordHistory(second, parameters("z+2"));
  const fourth = recordHistory(third, parameters("z+3"));
  assert.equal(fourth.limit, 3);
  assert.deepEqual(fourth.past.map(({ expression }) => expression), ["z+1", "z+2"]);
  const oldest = undoHistory(undoHistory(fourth));
  assert.equal(oldest.present.expression, "z+1");
  assert.equal(undoHistory(oldest), oldest);
  assert.equal(oldest.past.length + oldest.future.length + 1, fourth.limit);
  assert.deepEqual(third.past.map(({ expression }) => expression), ["z", "z+1"]);

  const single = recordHistory(createHistory(parameters("z"), 1), parameters("z+3"));
  assert.deepEqual(single.past, []);
  assert.equal(single.present.expression, "z+3");
});

test("les paramètres d’occurrence sont copiés et gelés à chaque profondeur", () => {
  const initial = { mode: "composition", occurrences: [{ id: "op-1", kind: "mobius", coefficients: { a: "1", b: "i", c: "0", d: "1" } }] };
  const history = createHistory(initial);
  initial.occurrences[0].coefficients.a = "2";
  const edited = recordHistory(history, initial);
  initial.occurrences[0].coefficients.a = "3";
  initial.occurrences.push({ id: "op-2", kind: "sin" });

  const originalOccurrence = history.present.occurrences[0];
  const modifiedOccurrence = edited.present.occurrences[0];
  assert.equal(originalOccurrence.coefficients.a, "1");
  assert.equal(modifiedOccurrence.coefficients.a, "2");
  assert.equal(edited.present.occurrences.length, 1);
  for (const value of [edited, edited.past, edited.future, edited.present, edited.present.occurrences, modifiedOccurrence, modifiedOccurrence.coefficients]) {
    assert.equal(Object.isFrozen(value), true);
  }
  assert.throws(() => { modifiedOccurrence.coefficients.a = "5"; }, TypeError);
  assert.deepEqual(JSON.parse(JSON.stringify(edited.present)), edited.present);
});

test("les limites et valeurs incompatibles avec JSON sont rejetées", () => {
  const cyclic = {};
  cyclic.self = cyclic;
  for (const value of [undefined, NaN, Infinity, 1n, new Date(), new Uint8Array(8), cyclic, { coefficient: undefined }, Array(1)]) {
    assert.throws(() => createHistory(value), TypeError);
  }
  for (const limit of [0, -1, 1.5, Infinity, "3"]) {
    assert.throws(() => createHistory(null, limit), RangeError);
  }
});
