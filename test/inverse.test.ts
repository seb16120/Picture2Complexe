import assert from "node:assert/strict";
import { test } from "node:test";
import { compileExpression } from "../src/expression/index.ts";
import { renderDirect } from "../src/render/direct.ts";
import type { PixelImage } from "../src/render/direct.ts";
import { getInversePreset, renderInverse } from "../src/render/inverse.ts";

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

test("les inverses analytiques sont associés aux préréglages exacts", () => {
  const z = { re: 1, im: 0 };
  assert.deepEqual(getInversePreset("identity")?.evaluate(z), z);
  const quarterTurn = getInversePreset("rotate90")?.evaluate(z);
  assert.ok(quarterTurn && Math.abs(quarterTurn.re) === 0 && quarterTurn.im === -1);
  const sixthTurn = getInversePreset("rotate30")?.evaluate(z);
  assert.ok(sixthTurn);
  assert.ok(Math.abs(sixthTurn.re - Math.sqrt(3) / 2) < 1e-12);
  assert.ok(Math.abs(sixthTurn.im + 0.5) < 1e-12);
  for (const expression of ["z", "i*z", "exp(i*pi/6)*z", "z^2", "unknown"]) {
    assert.equal(getInversePreset(expression), undefined);
  }
});

test("l’identité conserve le cadre et l’alpha avec les quatre filtres", () => {
  const source = numberedImage(5, 3);
  source.data.set([113, 72, 201, 128], 4);
  source.data.set([0, 0, 0, 0], 8);
  const original = source.data.slice();
  for (const method of ["nearest", "bilinear", "bicubic", "lanczos"] as const) {
    const rendered = renderInverse(source, getInversePreset("identity")!, method);
    assert.equal(rendered.width, source.width);
    assert.equal(rendered.height, source.height);
    assert.deepEqual(rendered.data, original, method);
    assert.notEqual(rendered.data, source.data);
    assert.equal(rendered.invalid + rendered.outside + rendered.collisions, 0);
  }
  assert.deepEqual(source.data, original);
});

test("le quart de tour inverse échantillonne au même endroit que le transport sur un carré", () => {
  const source = numberedImage(4, 4);
  const rendered = renderInverse(source, getInversePreset("rotate90")!, "nearest");
  const direct = renderDirect(source, compileExpression("i*z"));
  assert.deepEqual(rendered.data, direct.data);
  assert.equal(rendered.invalid + rendered.outside + rendered.collisions, 0);
});

test("le quart de tour d’un rectangle garde son cadre et les bandes extérieures transparentes", () => {
  const rendered = renderInverse(numberedImage(4, 2), getInversePreset("rotate90")!, "nearest");
  assert.deepEqual(labels(rendered), [[0, 3, 7, 0], [0, 2, 6, 0]]);
  assert.deepEqual([...rendered.data.slice(0, 4)], [0, 0, 0, 0]);
  assert.equal(rendered.outside, 4);
  assert.equal(rendered.invalid + rendered.collisions, 0);
});

test("les demi-pixels exacts stabilisent les bords des rectangles de parité mixte", () => {
  const rendered = renderInverse(numberedImage(5, 2), getInversePreset("rotate90")!, "nearest");
  assert.deepEqual(labels(rendered), [[0, 4, 9, 0, 0], [0, 3, 8, 0, 0]]);
  assert.equal(rendered.outside, 6);

  const wide = renderInverse(numberedImage(25, 14), getInversePreset("rotate90")!, "nearest");
  assert.equal(wide.outside, (25 - 14) * 14);
  for (let y = 0; y < wide.height; y += 1) {
    const alpha = (x: number) => wide.data[(y * wide.width + x) * 4 + 3];
    assert.deepEqual([alpha(4), alpha(5), alpha(18), alpha(19)], [0, 255, 255, 0]);
  }
});

test("la rotation de 30° applique l’inverse dans le bon sens autour du centre", () => {
  const rendered = renderInverse(numberedImage(5, 5), getInversePreset("rotate30")!, "nearest");
  const pixels = labels(rendered);
  assert.equal(pixels[2][2], 13);
  assert.equal(pixels[2][3], 19);
  assert.equal(pixels[1][2], 9);
});

test("un échantillon bilinéaire mélange l’alpha sans importer les couleurs invisibles", () => {
  const source = { width: 2, height: 1, data: Uint8ClampedArray.of(255, 0, 0, 255, 0, 255, 0, 0) };
  const rendered = renderInverse(source, compileExpression("0"), "bilinear");
  assert.deepEqual([...rendered.data], [255, 0, 0, 128, 255, 0, 0, 128]);
  assert.equal(rendered.invalid + rendered.outside + rendered.collisions, 0);
});

test("les inverses invalides et hors empreinte sont décomptés sans collision", () => {
  const rendered = renderInverse(numberedImage(3, 2), {
    evaluate(z) {
      if (z.re < 0) return null;
      if (z.re === 0) return { re: NaN, im: 0 };
      return { re: 100, im: 0 };
    },
  }, "nearest");
  assert.equal(rendered.invalid, 4);
  assert.equal(rendered.outside, 2);
  assert.equal(rendered.collisions, 0);
  assert.deepEqual(rendered.data, new Uint8ClampedArray(24));
});

test("les dimensions incompatibles avec les pixels sont rejetées", () => {
  const identity = getInversePreset("identity")!;
  assert.throws(() => renderInverse({ ...numberedImage(1, 1), width: 2 }, identity, "nearest"), RangeError);
  assert.throws(() => renderInverse(numberedImage(0, 1), identity, "nearest"), RangeError);
});
