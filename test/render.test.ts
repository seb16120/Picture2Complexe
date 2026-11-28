import assert from "node:assert/strict";
import { test } from "node:test";
import { compileExpression } from "../src/expression/index.ts";
import { renderDirect } from "../src/render/direct.ts";
import type { PixelImage } from "../src/render/direct.ts";

function numberedImage(width: number, height: number): PixelImage {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let index = 0; index < width * height; index += 1) {
    data.set([index + 1, 100, 200, 255], index * 4);
  }
  return { width, height, data };
}

function labels(image: PixelImage): number[][] {
  return Array.from({ length: image.height }, (_, y) =>
    Array.from({ length: image.width }, (_, x) => image.data[(y * image.width + x) * 4]),
  );
}

test("l’identité préserve les dimensions, les couleurs visibles et l’alpha", () => {
  const source = numberedImage(4, 2);
  source.data.set([0, 0, 0, 0], 0);
  source.data[7] = 128;
  const original = source.data.slice();
  const result = renderDirect(source, compileExpression("z"));
  assert.equal(result.width, 4);
  assert.equal(result.height, 2);
  assert.deepEqual(result.data, original);
  assert.deepEqual(source.data, original);
  assert.notEqual(result.data, source.data);
  assert.equal(result.invalid + result.outside + result.collisions, 0);
});

test("i*z tourne les pixels de 90° dans le sens antihoraire autour du centre pair", () => {
  const result = renderDirect(numberedImage(4, 4), compileExpression("i*z"));
  assert.deepEqual(labels(result), [
    [4, 8, 12, 16],
    [3, 7, 11, 15],
    [2, 6, 10, 14],
    [1, 5, 9, 13],
  ]);
  assert.equal(result.invalid + result.outside + result.collisions, 0);
});

test("la rotation d’un rectangle pair garde son cadre et laisse les bords vides transparents", () => {
  const result = renderDirect(numberedImage(4, 2), compileExpression("i*z"));
  assert.equal(result.width, 4);
  assert.equal(result.height, 2);
  assert.deepEqual(labels(result), [[0, 3, 7, 0], [0, 2, 6, 0]]);
  for (const index of [0, 3, 4, 7]) {
    assert.deepEqual([...result.data.slice(index * 4, index * 4 + 4)], [0, 0, 0, 0]);
  }
  assert.equal(result.outside, 4);
  assert.equal(result.collisions, 0);
});

test("la rotation d’un rectangle à parité mixte arrondit les demi-pixels vers la droite et le bas", () => {
  const result = renderDirect(numberedImage(5, 2), compileExpression("i*z"));
  assert.equal(result.width, 5);
  assert.equal(result.height, 2);
  assert.deepEqual(labels(result), [[0, 0, 4, 9, 0], [0, 0, 3, 8, 0]]);
  assert.equal(result.outside, 6);
  assert.equal(result.collisions, 0);
});

test("une collision conserve le premier pixel visible, avec son alpha", () => {
  const source = numberedImage(3, 3);
  source.data[3] = 0;
  source.data[7] = 128;
  const result = renderDirect(source, compileExpression("0"));
  assert.deepEqual(labels(result), [[0, 0, 0], [0, 2, 0], [0, 0, 0]]);
  assert.deepEqual([...result.data.slice(16, 20)], [2, 100, 200, 128]);
  assert.equal(result.collisions, 7);
  assert.equal(result.invalid + result.outside, 0);
});

test("le pôle de 1/z laisse le centre transparent, les points valides restent visibles", () => {
  const result = renderDirect(numberedImage(3, 3), compileExpression("1/z"));
  assert.deepEqual(labels(result), [[7, 0, 9], [0, 0, 0], [1, 0, 3]]);
  assert.deepEqual([...result.data.slice(16, 20)], [0, 0, 0, 0]);
  assert.equal(result.invalid, 1);
  assert.equal(result.outside, 4);
});

test("les résultats non finis ne déposent aucune couleur", () => {
  for (const re of [NaN, Infinity, -Infinity]) {
    const result = renderDirect(numberedImage(1, 1), { evaluate: () => ({ re, im: 0 }) });
    assert.deepEqual([...result.data], [0, 0, 0, 0]);
    assert.equal(result.invalid, 1);
  }
});

test("une image RGBA incohérente est refusée", () => {
  const transform = compileExpression("z");
  assert.throws(() => renderDirect({ ...numberedImage(1, 1), width: 2 }, transform), RangeError);
  assert.throws(() => renderDirect(numberedImage(0, 1), transform), RangeError);
});

test("un demi-pixel sur le bord supérieur reste dans le cadre malgré l’arrondi flottant", () => {
  const data = new Uint8ClampedArray(25 * 14 * 4);
  data.set([80, 120, 200, 255], 19 * 4);
  const result = renderDirect({ width: 25, height: 14, data }, compileExpression("i*z"));
  assert.deepEqual([...result.data.slice(6 * 4, 7 * 4)], [80, 120, 200, 255]);
  assert.equal(result.outside, 0);
});
