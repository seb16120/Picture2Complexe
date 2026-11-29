import assert from "node:assert/strict";
import { test } from "node:test";
import { createPngExport } from "../src/export/png.js";

function setup(t) {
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

  const exporter = createPngExport({ canvas, button, dimensions, status });
  return { encode, downloaded, released, links, next, button, dimensions, status, exporter };
}

function click(button) {
  button.dispatchEvent(new Event("click"));
}

test("l’export PNG attend un rendu, annonce ses dimensions et libère le lien de téléchargement", async (t) => {
  const { encode, downloaded, released, links, next, button, dimensions, exporter } = setup(t);
  click(button);
  assert.equal(button.disabled, true);
  assert.equal(encode.length, 0);

  exporter.ready("chaton.01.webp");
  assert.equal(dimensions.textContent, "7 × 3 px");
  assert.equal(button.disabled, false);
  click(button);
  click(button);
  assert.equal(button.disabled, true);
  assert.equal(encode.length, 1);
  assert.equal(encode[0].type, "image/png");
  encode[0].callback(new Blob(["test"], { type: "image/png" }));
  await Promise.resolve();

  assert.deepEqual(downloaded, [{ href: "blob:png", name: "chaton.01-transformee.png" }]);
  assert.equal(button.disabled, false);
  assert.equal(links.size, 0);
  assert.deepEqual(released, []);
  assert.equal(next.length, 1);
  next[0]();
  assert.deepEqual(released, ["blob:png"]);
});

test("un nouvel import ou rendu invalide l’export en cours et ignore ses notifications tardives", async (t) => {
  const { encode, downloaded, button, dimensions, status, exporter } = setup(t);
  exporter.ready("premier.png");
  click(button);
  exporter.clear();
  assert.equal(dimensions.textContent, "");
  assert.equal(button.disabled, true);
  exporter.ready("second");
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
