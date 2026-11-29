import assert from "node:assert/strict";
import { test } from "node:test";
import { compileExpression } from "../src/expression/index.ts";
import { renderDirect } from "../src/render/direct.ts";
import type { PixelImage } from "../src/render/direct.ts";

type Marker = readonly [x: number, y: number, rgba: readonly [number, number, number, number]];

function syntheticImage(width: number, height: number, markers: readonly Marker[]): PixelImage {
  const data = new Uint8ClampedArray(width * height * 4);
  for (const [x, y, rgba] of markers) data.set(rgba, (y * width + x) * 4);
  return { width, height, data };
}

const upper = [220, 25, 80, 255] as const;
const onCut = [35, 150, 65, 128] as const;
const lower = [85, 45, 235, 255] as const;

test("sqrt dépose les bords de la coupure de côtés distincts et retient le bord supérieur sur l’axe", () => {
  const source = syntheticImage(9, 9, [
    [2, 3, upper],
    [2, 4, onCut],
    [2, 5, lower],
  ]);
  const result = renderDirect(source, compileExpression("sqrt(z)"));
  const expected = syntheticImage(9, 9, [
    [5, 1, upper],
    [4, 1, onCut],
    [5, 7, lower],
  ]);
  assert.deepEqual(result, { ...expected, invalid: 0, outside: 0, collisions: 0 });
});

test("log dépose les deux côtés de la coupure et choisit l’argument +π sur l’axe réel négatif", () => {
  const source = syntheticImage(9, 9, [
    [1, 3, upper],
    [1, 4, onCut],
    [1, 5, lower],
  ]);
  const result = renderDirect(source, compileExpression("log(z)/4"));
  const expected = syntheticImage(9, 9, [
    [4, 1, upper],
    [4, 0, onCut],
    [4, 7, lower],
  ]);
  assert.deepEqual(result, { ...expected, invalid: 0, outside: 0, collisions: 0 });
});

test("z² superpose des points opposés en conservant le premier RGBA visible", () => {
  const source = syntheticImage(5, 5, [
    [0, 2, onCut],
    [4, 2, upper],
    [2, 0, [255, 210, 15, 0]],
    [2, 4, lower],
  ]);
  const result = renderDirect(source, compileExpression("z^2"));
  const expected = syntheticImage(5, 5, [
    [4, 2, onCut],
    [0, 2, lower],
  ]);
  assert.deepEqual(result, { ...expected, invalid: 0, outside: 0, collisions: 1 });
});

test("sqrt(1/z) propage le pôle et conserve les branches et l’alpha des pixels déposés", () => {
  const source = syntheticImage(7, 7, [
    [0, 0, upper],
    [6, 0, onCut],
    [0, 6, lower],
    [3, 3, [255, 210, 15, 255]],
  ]);
  const result = renderDirect(source, compileExpression("sqrt(1/z)"));
  const expected = syntheticImage(7, 7, [
    [4, 6, upper],
    [6, 4, onCut],
    [4, 0, lower],
  ]);
  assert.deepEqual(result, { ...expected, invalid: 1, outside: 0, collisions: 0 });
});
