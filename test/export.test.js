import assert from "node:assert/strict";
import { test } from "node:test";
import { createPngExport } from "../src/export/png.js";
import { centerVisiblePixels, exportSize, fitTransformBounds } from "../src/export/framing.js";
import { compileExpression } from "../src/expression/index.ts";
import { measureDirectBounds, renderDirect } from "../src/render/direct.ts";

test("les formats d’export sont exacts et les dimensions libres sont validées", () => {
  const portrait = { width: 1600, height: 1200 };
  assert.deepEqual(exportSize(portrait, "original"), portrait);
  assert.deepEqual(exportSize(portrait, "square"), { width: 1600, height: 1600 });
  assert.deepEqual(exportSize(portrait, "wide"), { width: 1600, height: 900 });
  assert.deepEqual(exportSize(portrait, "portrait"), { width: 900, height: 1600 });
  assert.deepEqual(exportSize(portrait, "custom", 234, 567), { width: 234, height: 567 });
  assert.equal(exportSize(portrait, "custom", NaN, 567), null);
  assert.equal(exportSize(portrait, "custom", 8192, 8192), null);
  const large = exportSize({ width: 7680, height: 4320 }, "square");
  assert.equal(large.width, large.height);
  assert.ok(large.width * large.height <= 8192 * 4320);
});

test("le centrage reprend les pixels hors cadre et respecte les marges transparentes", () => {
  const source = { width: 9, height: 7, data: new Uint8ClampedArray(9 * 7 * 4) };
  for (let y = 2; y < 5; y++) {
    for (let x = 6; x < 9; x++) source.data[(y * 9 + x) * 4 + 3] = 255;
  }
  const transform = compileExpression("z+2");
  assert.equal(renderDirect(source, transform).outside, 9);
  const bounds = measureDirectBounds(source, transform);
  const frame = fitTransformBounds({ width: 11, height: 9 }, bounds);
  const result = renderDirect(source, transform, frame);
  assert.equal(result.outside, 0);
  assert.equal(result.data[(4 * 11 + 5) * 4 + 3], 255);
  assert.deepEqual(centerVisiblePixels(result), { x: 0, y: 0 });
  assert.deepEqual(centerVisiblePixels(source), { x: -3, y: 0 });
});

function setup(t, config = {}) {
  const encode = [];
  const downloaded = [];
  const released = [];
  const links = new Set();
  const next = [];
  const canvas = {
    width: 7,
    height: 3,
    toBlob(callback, type) {
      encode.push({ callback, type });
    },
  };
  const button = new EventTarget();
  const dimensions = { textContent: "" };
  const status = { textContent: "" };

  Object.defineProperty(globalThis, "document", {
    configurable: true,
    value: {
      body: { append(link) { links.add(link); } },
      createElement(tag) {
        assert.equal(tag, "a");
        return {
          click() {
            assert.ok(links.has(this));
            downloaded.push({ href: this.href, name: this.download });
          },
          remove() {
            links.delete(this);
          },
        };
      },
    },
  });
  t.after(() => delete globalThis.document);
  t.mock.method(globalThis, "setTimeout", (callback) => next.push(callback));
  t.mock.method(URL, "createObjectURL", (blob) => {
    assert.equal(blob.type, "image/png");
    return "blob:png";
  });
  t.mock.method(URL, "revokeObjectURL", (url) => released.push(url));

  const exporter = createPngExport({ canvas, button, dimensions, status, ...config });
  return { encode, downloaded, released, links, next, button, dimensions, status, exporter };
}

test("l’aperçu suit les derniers réglages et ignore les demandes périmées", (t) => {
  const scheduled = [];
  const frames = [];
  const original = globalThis.requestAnimationFrame;
  globalThis.requestAnimationFrame = (callback) => scheduled.push(callback);
  t.after(() => {
    if (original === undefined) delete globalThis.requestAnimationFrame;
    else globalThis.requestAnimationFrame = original;
  });
  const options = {
    group: new EventTarget(), format: { value: "original" }, center: { checked: false },
    width: { valueAsNumber: 0 }, height: { valueAsNumber: 0 }, custom: {}, size: {},
  };
  const { exporter, button } = setup(t, { options, onPreview: (frame) => frames.push(frame) });
  exporter.ready("test.svg", "z", "vectoriel", undefined, {
    size: { width: 1024, height: 640 },
    frameMarkup: ({ width, height }, centered) => width + "x" + height + "/" + centered,
    expectsTransparency: ({ width, height }, centered) => height > width && centered,
  });
  options.format.value = "wide";
  options.group.dispatchEvent(new Event("input"));
  options.format.value = "portrait";
  options.center.checked = true;
  options.group.dispatchEvent(new Event("input"));
  for (const callback of scheduled.splice(0)) callback();
  assert.deepEqual(frames, [{ size: { width: 576, height: 1024 }, centered: true, markup: "576x1024/true", expectsTransparency: true }]);
  assert.equal(button.disabled, false);
  options.format.value = "custom";
  options.group.dispatchEvent(new Event("input"));
  assert.equal(button.disabled, true);
  assert.match(frames.at(-1).error, /dimensions PNG valides/);
  options.format.value = "square";
  options.group.dispatchEvent(new Event("input"));
  exporter.clear();
  for (const callback of scheduled.splice(0)) callback();
  assert.equal(frames.length, 2);
});

function click(button) {
  button.dispatchEvent(new Event("click"));
}

test("l’export PNG attend un rendu, annonce ses dimensions et libère le lien de téléchargement", async (t) => {
  const { encode, downloaded, released, links, next, button, dimensions, exporter } = setup(t);
  click(button);
  assert.equal(button.disabled, true);
  assert.equal(encode.length, 0);

  const timestamp = new Date(2026, 10, 29, 18, 15, 7, 58).getTime();
  t.mock.method(Date, "now", () => timestamp);
  exporter.ready("chaton.01.webp", "z^2", "direct");
  assert.equal(dimensions.textContent, "7 × 3 px");
  assert.equal(button.disabled, false);
  click(button);
  click(button);
  assert.equal(button.disabled, true);
  assert.equal(encode.length, 1);
  assert.equal(encode[0].type, "image/png");
  encode[0].callback(new Blob(["test"], { type: "image/png" }));
  await Promise.resolve();

  assert.deepEqual(downloaded, [{ href: "blob:png", name: "chaton.01_2026-11-29_18-15-07-058_z^2_direct.png" }]);
  assert.equal(button.disabled, false);
  assert.equal(links.size, 0);
  assert.deepEqual(released, []);
  assert.equal(next.length, 1);
  next[0]();
  assert.deepEqual(released, ["blob:png"]);
});

test("l’export PNG vectoriel garde sa définition lorsque le canvas de navigation change", async (t) => {
  const { encode, button, dimensions, exporter } = setup(t);
  let exportedSize;
  exporter.ready("courbe.svg", "z", "vectoriel", undefined, {
    size: { width: 4096, height: 2048 },
    async makeCanvas(size) {
      exportedSize = size;
      return { toBlob(callback) { encode.push({ callback }); } };
    },
  });
  assert.equal(dimensions.textContent, "4096 × 2048 px");
  click(button);
  await Promise.resolve();
  assert.deepEqual(exportedSize, { width: 4096, height: 2048 });
  encode[0].callback(new Blob(["test"], { type: "image/png" }));
  await Promise.resolve();
  assert.equal(button.disabled, false);
});

test("un nouvel import ou rendu invalide l’export en cours et ignore ses notifications tardives", async (t) => {
  const { encode, downloaded, button, dimensions, status, exporter } = setup(t);
  exporter.ready("premier.png", "i*z", "direct");
  click(button);
  exporter.clear();
  assert.equal(dimensions.textContent, "");
  assert.equal(button.disabled, true);
  exporter.ready("second", "sin(z)", "direct");
  click(button);

  encode[0].callback(new Blob(["périmé"], { type: "image/png" }));
  await Promise.resolve();
  assert.equal(button.disabled, true);
  assert.equal(downloaded.length, 0);
  assert.equal(status.textContent, "");

  encode[1].callback(null);
  await Promise.resolve();
  assert.equal(button.disabled, false);
  assert.match(status.textContent, /Impossible/);
  assert.equal(downloaded.length, 0);
});

test("le nom décrit le rendu, élimine les caractères interdits et borne les formules longues", async (t) => {
  const timestamp = new Date(2026, 10, 29, 18, 15, 7, 58).getTime();
  t.mock.method(Date, "now", () => timestamp);
  const { button, encode, downloaded, exporter } = setup(t);
  exporter.ready("Été 2026?.jpg", "sqrt(1/z)+i*z", "inverse-bilinear-prefiltre");
  click(button);
  encode[0].callback(new Blob(["test"], { type: "image/png" }));
  await Promise.resolve();
  click(button);
  encode[1].callback(new Blob(["test"], { type: "image/png" }));
  await Promise.resolve();

  assert.deepEqual(downloaded.map((entry) => entry.name), [
    "Ete2026_2026-11-29_18-15-07-058_sqrt(1-div-z)+i-fois-z_inverse-bilinear-prefiltre.png",
    "Ete2026_2026-11-29_18-15-07-058-2_sqrt(1-div-z)+i-fois-z_inverse-bilinear-prefiltre.png",
  ]);

  const long = "sin(".repeat(50) + "z" + ")".repeat(50);
  exporter.ready("mire.png", long, "direct");
  click(button);
  encode[2].callback(new Blob(["test"], { type: "image/png" }));
  await Promise.resolve();
  assert.match(downloaded[2].name, /^mire_2026-11-29_18-15-07-058-3_sin.*-[a-f0-9]{8}_direct\.png$/);
  assert.ok(downloaded[2].name.length < 150);
});
