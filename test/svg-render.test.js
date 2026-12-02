import assert from "node:assert/strict";
import { test } from "node:test";
import { compileExpression } from "../src/expression/index.ts";
import { parseSvgPath } from "../src/render/svg-path.js";
import { renderVectorSvg, vectorSvgDocument, vectorSvgExpectsTransparency } from "../src/render/svg-render.js";

test("les fonctions analytiques entières conservent le recouvrement d’un contour simple", () => {
  const contour = "M256 384H768V640H256Z";
  const render = (data, formula) => {
    const paths = parseSvgPath(data);
    return renderVectorSvg({
      tree: { originalPaths: paths, paths, interior: [], fill: "black", fillRule: "evenodd",
        fillOpacity: 1, stroke: "none", strokeWidth: 1, strokeScale: 1 },
      viewport: { width: 1024, height: 1024 },
      gradients: new Map(),
    }, compileExpression(formula));
  };
  for (const formula of ["z^2", "z*z", "z^4", "z^6", "z^8", "z^10", "exp(z)", "cos(z)", "1.6*(sin(cos(z))-0.7)"]) {
    assert.match(render(contour, formula).body, /fill-rule="nonzero"/);
    assert.match(render(contour + "M320 460H420V560H320Z", formula).body, /fill-rule="evenodd"/);
    assert.match(render("M256 256L768 768H256L768 256Z", formula).body, /fill-rule="evenodd"/);
  }
  assert.match(render(contour, "conj(z)").body, /fill-rule="evenodd"/);
});

test("la racine remplit des deux côtés de la coupure sans relier leurs bords", () => {
  const paths = parseSvgPath("M256 384H768V640H256Z");
  const scene = renderVectorSvg({
    tree: { originalPaths: paths, paths, interior: [], fill: "black", fillRule: "evenodd",
      fillOpacity: 1, stroke: "none", strokeWidth: 1, strokeScale: 1 },
    viewport: { width: 1024, height: 1024 },
    gradients: new Map(),
  }, compileExpression("sqrt(z)"));
  assert.equal(scene.paths, 1);
  assert.equal(scene.breaks, 0);
  assert.equal(scene.skippedFills, 0);
  assert.equal(scene.truncated, false);
  const data = / d="([^"]+)"/.exec(scene.body)[1];
  const parts = data.match(/M[^M]+Z/g);
  assert.equal(parts.length, 2);
  assert.match(parts[0], /[ML]512 149[.\d]*/);
  assert.match(parts[1], /[ML]512 874[.\d]*/);
});

test("le logarithme ferme le contour autour de zéro à une limite finie", () => {
  const paths = parseSvgPath("M256 384H768V640H256Z");
  const scene = renderVectorSvg({
    tree: { originalPaths: paths, paths, interior: [{ x: 0.5, y: 0.5 }], fill: "black", fillRule: "evenodd",
      fillOpacity: 1, stroke: "none", strokeWidth: 1, strokeScale: 1 },
    viewport: { width: 1024, height: 1024 },
    gradients: new Map(),
  }, compileExpression("ln(z)"));
  assert.equal(scene.paths, 1);
  assert.equal(scene.breaks, 0);
  assert.equal(scene.skippedFills, 0);
  assert.equal(scene.truncated, false);
  assert.equal(scene.logMinimum, -12);
  assert.ok(Math.abs(scene.bounds.left - (512 - 12 * 512)) < 0.001);
  assert.ok(Math.abs(scene.bounds.top - (512 - Math.PI * 512)) < 0.001);
  assert.ok(Math.abs(scene.bounds.bottom - (512 + Math.PI * 512)) < 0.001);
});

test("l’inverse borne l’extérieur du contour quand le polygone contient son pôle", () => {
  const paths = parseSvgPath("M256 384H768V640H256Z");
  const scene = renderVectorSvg({
    tree: { originalPaths: paths, paths, interior: [{ x: 0.5, y: 0.5 }], fill: "black", fillRule: "nonzero",
      fillOpacity: 1, stroke: "none", strokeWidth: 1, strokeScale: 1 },
    viewport: { width: 1024, height: 1024 },
    gradients: new Map(),
  }, compileExpression("1/z"));
  assert.equal(scene.paths, 1);
  assert.equal(scene.skippedFills, 0);
  assert.equal(scene.inverseRadius, 32);
  assert.equal(scene.diagnostics.nonfiniteInteriors, 1);
  assert.match(scene.body, /A16384 16384/);
  assert.match(scene.body, /fill-rule="evenodd"/);
});

test("les puissances inverses composées conservent les aplats autour du pôle", () => {
  const paths = parseSvgPath("M32 256H992V768H32Z");
  const source = {
    tree: { originalPaths: paths, paths, interior: [{ x: 0.5, y: 0.5 }], fill: "black", fillRule: "evenodd",
      fillOpacity: 1, stroke: "none", strokeWidth: 1, strokeScale: 1 },
    viewport: { width: 1024, height: 1024 },
    gradients: new Map(),
  };
  const cases = [
    ["1/(((z^2)^3)^2)", 12], ["z^-12", 12], ["1/(z*z*z^10)", 12],
    ["exp(i*pi*66/180)*((1/(((z^2)^3)^2))^2)", 24], ["(2+i)*z^-12", 12], ["-i/z", 1],
  ];
  for (const [formula, order] of cases) {
    const scene = renderVectorSvg(source, compileExpression(formula));
    assert.equal(scene.inverseOrder, order);
    assert.equal(scene.inverseRadius, 32);
    assert.equal(scene.skippedFills, 0);
    assert.equal(scene.truncated, false);
    assert.match(scene.body, /fill-rule="nonzero"/);
  }
});

test("l’exponentielle d’une puissance inverse remplit la fenêtre si la source contient un voisinage de zéro", () => {
  const paths = parseSvgPath("M384 384H640V640H384Z");
  const transform = compileExpression("exp(i*((1/z)^2))");
  const tree = { originalPaths: paths, paths, interior: [{ x: 0.5, y: 0.5 }], fill: "black", fillRule: "evenodd",
    fillOpacity: 1, stroke: "none", strokeWidth: 1, strokeScale: 1 };
  const source = { tree, viewport: { width: 1024, height: 1024 }, gradients: new Map() };
  const scene = renderVectorSvg(source, transform);
  assert.equal(scene.paths, 1);
  assert.equal(scene.skippedFills, 0);
  assert.equal(scene.diagnostics.fullFrameFills, 1);
  assert.match(vectorSvgDocument(scene, { width: 1024, height: 1024 }), /d="M0 0h1024v1024h-1024Z"/);
  assert.match(vectorSvgDocument(scene, { width: 1024, height: 512 }), /d="M-512 0h2048v1024h-2048Z"/);
  const away = parseSvgPath("M700 700H950V950H700Z");
  const translated = renderVectorSvg({ ...source, tree: { ...tree, originalPaths: away, paths: away, interior: [] } }, transform);
  assert.equal(translated.diagnostics.fullFrameFills, 0);
  const regular = renderVectorSvg(source, compileExpression("exp(i*z^2)"));
  assert.equal(regular.diagnostics.fullFrameFills, 0);
});

test("le diagnostic exige une marge transparente prouvée dans le cadre PNG", () => {
  const size = { width: 1024, height: 1024 };
  const scene = { viewport: size, bounds: { left: 0, top: 0, right: 1024, bottom: 1024 },
    diagnostics: { hasStrokes: false, fullFrameFills: 0 } };
  assert.equal(vectorSvgExpectsTransparency(scene, size), false);
  assert.equal(vectorSvgExpectsTransparency(scene, { width: 2048, height: 1024 }), true);
  assert.equal(vectorSvgExpectsTransparency({ ...scene, bounds: { ...scene.bounds, right: 900 } }, size, true), true);
  assert.equal(vectorSvgExpectsTransparency({ ...scene, diagnostics: { hasStrokes: true } },
    { width: 2048, height: 1024 }), false);
  assert.equal(vectorSvgExpectsTransparency({ ...scene, diagnostics: { fullFrameFills: 1 } },
    { width: 2048, height: 1024 }), false);
});

class Matrix {
  constructor([a, b, c, d, e, f]) {
    Object.assign(this, { a, b, c, d, e, f });
  }

  multiply({ a, b, c, d, e, f }) {
    return new Matrix([
      this.a * a + this.c * b, this.b * a + this.d * b,
      this.a * c + this.c * d, this.b * c + this.d * d,
      this.a * e + this.c * f + this.e, this.b * e + this.d * f + this.f,
    ]);
  }
}

test("l’identité et les rotations conservent les courbes et la peinture SVG", () => {
  const data = "M64 64C128 192 256 192 320 64Q384 -64 448 64A64 32 0 0 1 576 64";
  const originalPaths = parseSvgPath(data);
  const tree = {
    data, originalPaths, paths: originalPaths, interior: [],
    transform: new Matrix([1, 0, 0, 1, 0, 0]),
    fill: "url(#gradient)", fillRule: "nonzero", fillOpacity: "1",
    stroke: "black", strokeWidth: 2, strokeScale: 1, strokeStyle: { "stroke-dasharray": [2, 3] },
  };
  const source = {
    viewport: { width: 1024, height: 1024 },
    tree, gradients: new Map([["gradient", '<linearGradient id="gradient"/>']]),
  };

  const savedMatrix = globalThis.DOMMatrix;
  globalThis.DOMMatrix = Matrix;
  try {
    for (const formula of ["z", "(i) * z", "exp(i*pi/6) * z", "-z", "-i*z"]) {
      const scene = renderVectorSvg(source, compileExpression(formula));
      assert.ok(scene.body.includes('d="' + data + '"'));
      assert.ok(scene.body.includes('fill="url(#gradient)"'));
      assert.ok(scene.body.includes('stroke-dasharray="2 3"'));
      assert.equal(scene.paths, 1);
      assert.equal(scene.truncated, false);
    }
    const identity = renderVectorSvg(source, compileExpression("z"));
    assert.deepEqual(identity.bounds, { left: 63, right: 577, top: -1, bottom: 161 });
    const rotation = renderVectorSvg(source, compileExpression("i*z"));
    assert.deepEqual(rotation.bounds, { left: -1, right: 161, top: 447, bottom: 961 });
    assert.ok(rotation.body.includes('transform="matrix(0 -1 1 0 0 1024)"'));
    const nonlinear = renderVectorSvg(source, compileExpression("z^2"));
    assert.ok(!nonlinear.body.includes('d="' + data + '"'));
    assert.ok(!nonlinear.body.includes('transform="matrix('));
  } finally {
    if (savedMatrix === undefined) delete globalThis.DOMMatrix;
    else globalThis.DOMMatrix = savedMatrix;
  }
});
