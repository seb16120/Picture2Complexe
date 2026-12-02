import assert from "node:assert/strict";
import { test } from "node:test";
import { parseSvgPath } from "../src/render/svg-path.js";

test("un tracé combine des coordonnées compactes, des déplacements relatifs et des fermetures", () => {
  const [closed, open] = parseSvgPath("m10 10 5-2v3H2z m2 3l5 4");
  assert.equal(closed.closed, true);
  assert.deepEqual(closed.segments.map(({ end }) => end), [
    { x: 15, y: 8 }, { x: 15, y: 11 }, { x: 2, y: 11 }, { x: 10, y: 10 },
  ]);
  assert.equal(open.closed, false);
  assert.deepEqual(open.segments[0].start, { x: 12, y: 13 });
  assert.deepEqual(open.segments[0].end, { x: 17, y: 17 });
});

test("les commandes S et T reflètent le dernier contrôle de leur famille de courbes", () => {
  const [path] = parseSvgPath("M0 0C2 0 2 4 4 4s2 -3 4 -2q2 -2 4 0t4 0");
  assert.deepEqual(path.segments[1].pointAt(0.5), { x: 6, y: 2.625 });
  assert.deepEqual(path.segments[3].pointAt(0.5), { x: 14, y: 3 });
});

test("les arcs acceptent les indicateurs compacts et conservent les points exacts aux extrémités", () => {
  const [path] = parseSvgPath("M0 0A4 4 0 018 0");
  const [arc] = path.segments;
  assert.deepEqual(arc.pointAt(0), { x: 0, y: 0 });
  assert.deepEqual(arc.pointAt(1), { x: 8, y: 0 });
  assert.ok(Math.abs(arc.pointAt(0.5).x - 4) < 1e-12);
  assert.ok(Math.abs(arc.pointAt(0.5).y + 4) < 1e-12);
  for (const bad of ["L0 0", "M0 0A4 4 0 028 0", "M0 0L2", "M0 0R8 4"]) {
    assert.throws(() => parseSvgPath(bad));
  }
});
