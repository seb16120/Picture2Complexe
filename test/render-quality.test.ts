import assert from "node:assert/strict";
import { test } from "node:test";
import type { PixelImage } from "../src/render/direct.ts";
import type { InterpolationMethod } from "../src/render/interpolation.ts";
import { getInversePreset, renderInverse } from "../src/render/inverse.ts";

const methods: InterpolationMethod[] = ["nearest", "bilinear", "bicubic", "lanczos"];

function pixel(image: PixelImage, x: number, y: number): number[] {
  const offset = (y * image.width + x) * 4;
  return [...image.data.slice(offset, offset + 4)];
}

function linearIntensity(byte: number): number {
  const value = byte / 255;
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
}

function stripeMire(width: number, height: number): PixelImage {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let x = 0; x < width; x++) {
    const linear = 0.5 + 0.45 * Math.cos(2 * Math.PI * (3 / 8) * x + 0.3);
    const tone = (1.055 * linear ** (1 / 2.4) - 0.055) * 255;
    for (let y = 0; y < height; y++) data.set([tone, tone, tone, 255], (y * width + x) * 4);
  }
  return { width, height, data };
}

function stripeError(image: PixelImage): number {
  let squareError = 0;
  let count = 0;
  // Ten alias periods, away from the border even with the widened Lanczos kernel.
  for (let y = 16; y < 32; y++) {
    for (let x = 28; x < 68; x++) {
      const [red, , , alpha] = pixel(image, x, y);
      assert.equal(alpha, 255);
      squareError += (linearIntensity(red) - 0.5) ** 2;
      count++;
    }
  }
  return Math.sqrt(squareError / count);
}

test("la réduction par deux atténue le repliement d’une mire oscillante en lumière linéaire", () => {
  const shrink = getInversePreset("shrink50");
  assert.ok(shrink);
  const source = stripeMire(96, 48);

  // The source frequency is above the destination Nyquist limit, so the reference is its mean.
  for (const method of methods) {
    const without = stripeError(renderInverse(source, shrink, method, 1));
    const withPrefilter = stripeError(renderInverse(source, shrink, method, shrink.footprint));
    assert.ok(without > 0.08, method + " témoin sans préfiltre : " + without);
    assert.ok(withPrefilter < 0.55 * without, method + " RMS avant/après : " + without + " → " + withPrefilter);
  }
});

test("un rectangle impair garde des bords translucides sans importer une couleur invisible", () => {
  const shrink = getInversePreset("shrink50");
  assert.ok(shrink);
  const width = 7;
  const height = 5;
  const data = new Uint8ClampedArray(width * height * 4);
  for (let offset = 0; offset < data.length; offset += 4) data.set([255, 0, 255, 160], offset);
  data.set([0, 255, 0, 0], (2 * width + 3) * 4);

  const alphaBox = [
    [0, 0, 0, 0, 0, 0, 0],
    [0, 30, 120, 120, 120, 30, 0],
    [0, 40, 160, 120, 160, 40, 0],
    [0, 30, 120, 120, 120, 30, 0],
    [0, 0, 0, 0, 0, 0, 0],
  ];
  for (const method of methods) {
    const result = renderInverse({ width, height, data }, shrink, method, shrink.footprint);
    assert.equal(result.width, width);
    assert.equal(result.height, height);
    assert.equal(result.outside, 20);
    assert.equal(result.invalid, 0);

    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const expectedAlpha = alphaBox[y][x];
        const actual = pixel(result, x, y);
        const alpha = actual[3];
        if (expectedAlpha === 0) {
          assert.deepEqual(actual, [0, 0, 0, 0], method);
        } else {
          assert.deepEqual(actual.slice(0, 3), [255, 0, 255], method);
          assert.ok(alpha > 0, method);
        }
        if (method === "nearest") assert.equal(alpha, expectedAlpha, "boîte en " + x + "," + y);
      }
    }
    const cornerAlpha = pixel(result, 1, 1)[3];
    assert.ok(cornerAlpha > 0 && cornerAlpha < 160, method);
  }
});
