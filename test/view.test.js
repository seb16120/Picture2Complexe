import assert from "node:assert/strict";
import { test } from "node:test";
import {
  constrainView, fitImage, imageOffset, initialView, moveView, vectorZoomLimit, visibleImage,
} from "../src/view/geometry.js";

function imagePoint(view, frame, anchor) {
  const offset = imageOffset(view, frame);
  return {
    x: (anchor.x - offset.x) / (frame.width * view.zoom),
    y: (anchor.y - offset.y) / (frame.height * view.zoom),
  };
}

function near(actual, expected) {
  assert.ok(Math.abs(actual.x - expected.x) < 1e-12, "ancrage horizontal");
  assert.ok(Math.abs(actual.y - expected.y) < 1e-12, "ancrage vertical");
}

test("l’ajustement initial centre le cadre entier et préserve le rapport d’aspect", () => {
  const frame = fitImage(400, 260, 640, 400);
  assert.deepEqual(frame, { width: 400, height: 250, viewportWidth: 400, viewportHeight: 260 });
  assert.deepEqual(imageOffset(initialView, frame), { x: 0, y: 5 });
  assert.deepEqual(constrainView({ ...initialView, x: 0, y: 1 }, [frame]), initialView);
});

test("le zoom simple préserve le point de l’image sous le pointeur", () => {
  const frame = fitImage(400, 260, 400, 260);
  const pointer = { x: 120, y: 95 };
  const view = constrainView(moveView(initialView, frame, pointer, pointer, 2), [frame]);
  assert.equal(view.zoom, 2);
  near(imagePoint(view, frame, pointer), imagePoint(initialView, frame, pointer));
});

test("un pincement conserve le point sous le milieu des doigts lorsque celui-ci se déplace", () => {
  const frame = fitImage(420, 240, 600, 400);
  const start = { zoom: 2, x: 0.5, y: 0.5 };
  const from = { x: 130, y: 90 };
  const to = { x: 150, y: 110 };
  const view = constrainView(moveView(start, frame, from, to, 1.5), [frame]);
  assert.equal(view.zoom, 3);
  near(imagePoint(view, frame, to), imagePoint(start, frame, from));
});

test("le glisser déplace l’image du même nombre de pixels à tout niveau de zoom", () => {
  const frame = fitImage(400, 260, 400, 260);
  const start = { zoom: 3, x: 0.5, y: 0.5 };
  const from = { x: 200, y: 130 };
  const to = { x: 240, y: 110 };
  const view = constrainView(moveView(start, frame, from, to), [frame]);
  near(imagePoint(view, frame, to), imagePoint(start, frame, from));
  assert.equal(view.zoom, start.zoom);
});

test("les limites du zoom sont appliquées avant de calculer le nouvel ancrage", () => {
  const frame = fitImage(400, 260, 400, 260);
  const pointer = { x: 145, y: 105 };
  const maximum = moveView(initialView, frame, pointer, pointer, 100);
  assert.equal(maximum.zoom, 8);
  near(imagePoint(maximum, frame, pointer), imagePoint(initialView, frame, pointer));
  const minimum = constrainView(moveView(maximum, frame, pointer, pointer, 0), [frame]);
  assert.deepEqual(minimum, { ...initialView, zoom: 0.01 });
});

test("un déplacement extrême est borné et l’axe qui tient dans le cadre reste centré", () => {
  const frame = fitImage(400, 280, 1200, 300);
  const view = constrainView({ zoom: 2, x: 5, y: -3 }, [frame]);
  assert.deepEqual(view, { zoom: 2, x: 0.75, y: 0.5 });
  assert.deepEqual(imageOffset(view, frame), { x: -400, y: 40 });
});

test("des cadres de tailles différentes partagent un centre relatif contenu dans les deux", () => {
  const narrow = fitImage(260, 380, 400, 200);
  const wide = fitImage(500, 140, 400, 200);
  const requested = { zoom: 2, x: 0.3, y: 0.2 };
  const shared = constrainView(requested, [narrow, wide]);
  assert.deepEqual(shared, { zoom: 2, x: 500 / 1120, y: 0.5 });
  assert.deepEqual(constrainView(shared, [narrow]), shared);
  assert.deepEqual(constrainView(shared, [wide]), shared);
  near(imagePoint(shared, narrow, { x: 130, y: 190 }), imagePoint(shared, wide, { x: 250, y: 70 }));
});

test("la zone vectorielle tient dans la fenêtre avec marges, au zoom et après déplacement", () => {
  const size = { width: 1024, height: 512 };
  const frame = fitImage(400, 300, size.width, size.height);
  assert.deepEqual(visibleImage(initialView, frame, size), {
    x: 0, y: 50, width: 400, height: 200, box: [0, 0, 1024, 512],
  });
  const view = { zoom: 4, x: 0.25, y: 0.75 };
  assert.deepEqual(visibleImage(view, frame, size), {
    x: 0, y: 0, width: 400, height: 300, box: [128, 288, 256, 192],
  });
  const center = { x: 200, y: 150 };
  const deep = moveView(initialView, frame, center, center, 1500, vectorZoomLimit);
  assert.equal(deep.zoom, 1000);
  const crop = visibleImage(deep, frame, size);
  assert.equal(crop.width, 400);
  assert.equal(crop.height, 300);
  assert.ok(Math.abs(crop.box[2] - 1.024) < 1e-10);
  assert.ok(Math.abs(crop.box[3] - 0.768) < 1e-10);
  const distant = { ...initialView, zoom: 0.5 };
  assert.deepEqual(visibleImage(distant, frame, size).box, [0, 0, 1024, 512]);
  assert.deepEqual(visibleImage(distant, frame, size, true), {
    x: 0, y: 0, width: 400, height: 300, box: [-512, -512, 2048, 1536],
  });
});

test("le contrôleur conserve le zoom aux limites quand les doigts bougent successivement", async (t) => {
  const { createNavigation } = await import("../src/view/navigation.js");
  const originalObserver = globalThis.ResizeObserver;
  globalThis.ResizeObserver = class { observe() {} };
  t.after(() => {
    if (originalObserver === undefined) delete globalThis.ResizeObserver;
    else globalThis.ResizeObserver = originalObserver;
  });

  function makePane() {
    const viewport = Object.assign(new EventTarget(), {
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 400, height: 260 }),
      setPointerCapture() {},
      classList: { toggle() {}, add() {}, remove() {} },
    });
    const canvas = { hidden: false, width: 400, height: 260, style: {} };
    const label = { textContent: "" };
    const zoomIn = Object.assign(new EventTarget(), { dataset: { viewAction: "in" } });
    const elements = { ".preview": viewport, canvas, ".view-zoom": label };
    const figure = { querySelector: (selector) => elements[selector], querySelectorAll: () => [zoomIn] };
    return { viewport, canvas, label, zoomIn, figure };
  }

  const source = makePane();
  const result = makePane();
  const sync = Object.assign(new EventTarget(), { checked: true });
  const previews = { querySelectorAll: () => [source.figure, result.figure] };
  createNavigation(previews, sync).measure();

  function touch(type, pointerId, clientX) {
    const event = Object.assign(new Event(type), {
      pointerId, pointerType: "touch", button: 0, clientX, clientY: 130,
    });
    source.viewport.dispatchEvent(event);
  }

  touch("pointerdown", 1, 160);
  touch("pointerdown", 2, 240);
  touch("pointermove", 1, 180);
  touch("pointermove", 2, 260);
  assert.equal(source.label.textContent, "×1");
  touch("pointerup", 1, 180);
  touch("pointerup", 2, 260);

  for (let index = 0; index < 12; index += 1) source.zoomIn.dispatchEvent(new Event("click"));
  touch("pointerdown", 1, 160);
  touch("pointerdown", 2, 240);
  touch("pointermove", 2, 260);
  touch("pointermove", 1, 180);
  assert.equal(source.label.textContent, "×8");
  assert.equal(result.label.textContent, "×8");

  const beforeRelease = source.canvas.style.transform;
  touch("pointercancel", 2, 260);
  assert.equal(source.canvas.style.transform, beforeRelease);
  touch("pointermove", 1, 195);
  assert.notEqual(source.canvas.style.transform, beforeRelease);
  assert.equal(source.canvas.style.transform, result.canvas.style.transform);
  assert.equal(source.label.textContent, "×8");
});
