import assert from "node:assert/strict";
import { test } from "node:test";
import { createPixelSampler } from "../src/render/interpolation.ts";
import type { InterpolationMethod } from "../src/render/interpolation.ts";

const methods: InterpolationMethod[] = ["nearest", "bilinear", "bicubic", "lanczos"];
const clear = [0, 0, 0, 0];

test("les centres gardent les RGBA visibles et normalisent une transparence totale", () => {
  const pixels = [
    [17, 90, 201, 123], [31, 40, 120, 255],
    [203, 44, 66, 0], [1, 0, 255, 1],
  ];
  for (const method of methods) {
    const sample = createPixelSampler({ width: 2, height: 2, data: new Uint8ClampedArray(pixels.flat()) }, method);
    const target = new Uint8ClampedArray(8).fill(249);
    for (let index = 0; index < pixels.length; index++) {
      assert.equal(sample(index % 2, Math.floor(index / 2), target, 4), true, method);
      assert.deepEqual([...target.slice(4)], pixels[index][3] === 0 ? clear : pixels[index], method);
      assert.deepEqual([...target.slice(0, 4)], [249, 249, 249, 249]);
    }
  }
});

test("le milieu entre noir et blanc est interpolé en lumière linéaire", () => {
  const data = new Uint8ClampedArray(8 * 4).fill(255);
  for (let index = 0; index < 4; index++) {
    data.set([0, 0, 0, 255], index * 4);
  }
  for (const method of methods) {
    const target = new Uint8ClampedArray(4);
    const sample = createPixelSampler({ width: 8, height: 1, data }, method);
    assert.equal(sample(3.5, 0, target, 0), true);
    const grey = method === "nearest" ? 255 : 188;
    assert.deepEqual([...target], [grey, grey, grey, 255], method);
  }
});

test("les couleurs invisibles ne forment pas un halo sur un bord transparent", () => {
  const data = new Uint8ClampedArray([255, 0, 0, 255, 0, 0, 255, 0]);
  for (const method of methods.filter((entry) => entry !== "nearest")) {
    const target = new Uint8ClampedArray(4);
    const sample = createPixelSampler({ width: 2, height: 1, data }, method);
    assert.equal(sample(0.5, 0, target, 0), true);
    assert.deepEqual([...target.slice(0, 3)], [255, 0, 0], method);
    assert.ok(target[3] > 0 && target[3] < 255, method);
    if (method === "bilinear") assert.equal(target[3], 128);
  }
});

test("l’empreinte inclut gauche et haut et exclut droite, bas et les non-finis", () => {
  const pixel = [100, 130, 180, 255];
  const alphaAtBoundary = { nearest: 255, bilinear: 128, bicubic: 143, lanczos: 156 };
  for (const method of methods) {
    const data = new Uint8ClampedArray(pixel);
    const target = new Uint8ClampedArray(4);
    const sample = createPixelSampler({ width: 1, height: 1, data }, method);
    for (const [x, y] of [[-0.5, 0], [0, -0.5], [0.5 - Number.EPSILON / 4, 0]]) {
      assert.equal(sample(x, y, target, 0), true, method);
      assert.deepEqual([...target], [...pixel.slice(0, 3), alphaAtBoundary[method]], method);
    }
    for (const [x, y] of [[0.5, 0], [0, 0.5], [-0.5 - Number.EPSILON, 0], [0, -0.6], [NaN, 0], [0, Infinity], [-Infinity, 0]]) {
      target.fill(99);
      assert.equal(sample(x, y, target, 0), false, method);
      assert.deepEqual([...target], clear, method);
    }
  }
});

test("les lobes négatifs restent transparents et les surestimations ne modifient pas la couleur", () => {
  for (const method of ["bicubic", "lanczos"] as const) {
    const target = new Uint8ClampedArray(4);
    const data = new Uint8ClampedArray([0, 0, 0, 0, 90, 145, 175, 255]);
    const sample = createPixelSampler({ width: 2, height: 1, data }, method);
    assert.equal(sample(-0.25, 0, target, 0), true, method);
    assert.deepEqual([...target], clear, method);
    data.set([90, 145, 175, 255], 0);
    assert.equal(sample(0.5, 0, target, 0), true, method);
    assert.deepEqual([...target], [90, 145, 175, 255], method);
  }
});
