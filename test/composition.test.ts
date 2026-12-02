import assert from "node:assert/strict";
import { test } from "node:test";
import {
  compileAssembly, compileComposition, compileCompositionSteps, compositionPresets, defaultMobiusCoefficients,
  deserializeAssembly, serializeAssembly,
  deserializeComposition, serializeComposition,
} from "../src/expression/composition.ts";
import { compileExpression } from "../src/expression/index.ts";
import { complex } from "../src/math/complex.ts";
import { renderDirect } from "../src/render/direct.ts";

test("le catalogue expose quinze fonctions distinctes qui compilent individuellement", () => {
  const ids = compositionPresets.map(({ id }) => id);
  assert.equal(ids.length, 15);
  assert.equal(new Set(ids).size, ids.length);
  for (const id of ids) {
    assert.notEqual(compileComposition([id]).evaluate(complex(0.5)), null);
  }
});

test("la sauvegarde locale conserve les occurrences et leurs paramètres sans les clés de l’interface", () => {
  const steps = [
    { key: "11", presetId: "shrink", factor: "2,5" },
    { key: "12", presetId: "mobius", coefficients: { ...defaultMobiusCoefficients, b: "i" } },
    { key: "21", presetId: "shrink", factor: "4" },
  ];
  const restored = deserializeComposition(serializeComposition(steps));
  assert.equal(restored.mode, "compose");
  assert.deepEqual(restored.steps, steps.map(({ key, ...step }) => step));
  assert.equal(compileCompositionSteps(restored.steps, restored.mode).formula, compileCompositionSteps(steps).formula);
});

test("une sauvegarde corrompue ou incompatible est refusée", () => {
  for (const snapshot of [
    "{", "null", '{"version":2,"steps":[{"presetId":"sin"}]}',
    '{"version":1,"steps":[]}',
    '{"version":1,"steps":[{"presetId":"enlarge","factor":2}]}',
    '{"version":1,"steps":[{"presetId":"enlarge","factor":"0"}]}',
    '{"version":1,"steps":[{"presetId":"inconnu"}]}',
    '{"version":1,"steps":[{"presetId":"mobius","coefficients":{"a":"1"}}]}',
  ]) assert.throws(() => deserializeComposition(snapshot));
});

test("les groupes modifient la portée de la division et de l’exposant", () => {
  const groups = [
    [{ presetId: "exp" }, { presetId: "sqrt", operator: "divide" }, { presetId: "log", operator: "add", openAt: 1 }],
    [{ presetId: "square" }, { presetId: "log", operator: "power" }, { presetId: "sin", operator: "add", openAt: 1 }],
  ] as const;
  const formulas = ["exp(z)/(sqrt(z)+log(z))", "(z^2)^(log(z)+sin(z))"];
  for (const [index, steps] of groups.entries()) {
    const built = compileAssembly(steps);
    const expected = compileExpression(formulas[index]);
    const point = complex(2, 0.3);
    assert.deepEqual(built.evaluate(point), expected.evaluate(point));
    assert.deepEqual(built.program, expected.program);
    assert.deepEqual(deserializeAssembly(serializeAssembly(steps)), steps);
  }
});

test("les groupes imbriqués s’évaluent avant la composition et les groupes croisés sont refusés", () => {
  const steps = [
    { presetId: "exp" },
    { presetId: "sin", operator: "compose" },
    { presetId: "cos", operator: "add", openAt: 2 },
    { presetId: "square", operator: "multiply", openAt: 1 },
  ] as const;
  const expected = compileExpression("(sin(exp(z))+cos(exp(z)))*(exp(z)^2)");
  assert.deepEqual(compileAssembly(steps).evaluate(complex(0.1)), expected.evaluate(complex(0.1)));
  assert.throws(() => compileAssembly([
    { presetId: "sin" }, { presetId: "cos" }, { presetId: "log", openAt: 0 }, { presetId: "exp", openAt: 1 },
  ]), /se croisent/);
});

test("le nouvel assembleur conserve le résultat des compositions et modes anciens", () => {
  const steps = [
    { presetId: "square", parameters: { a: "2", b: "3", p: "4" } },
    { presetId: "cos" },
    { presetId: "log", operator: "add" },
  ] as const;
  const point = complex(0.52, 0.27);
  for (const mode of ["compose", "divide"] as const) {
    const migrated = deserializeAssembly(serializeComposition(steps, mode));
    assert.deepEqual(compileAssembly(migrated).evaluate(point), compileCompositionSteps(steps, mode).evaluate(point));
  }
});

test("la composition vide représente l’identité", () => {
  const composition = compileComposition([]);
  assert.equal(composition.formula, "z");
  assert.deepEqual(composition.evaluate(complex(-2, 3)), complex(-2, 3));
  assert.equal(composition.evaluate(complex(Infinity, 1)), null);
});

test("la composition évalue les fonctions de la première à la dernière sélection", () => {
  const expThenSquare = compileComposition(["exp", "square"]);
  const squareThenExp = compileComposition(["square", "exp"]);
  assert.equal(expThenSquare.formula, "(exp(z))^2");
  assert.equal(squareThenExp.formula, "exp(z^2)");

  const start = complex(1);
  assert.deepEqual(expThenSquare.evaluate(start), compileExpression(expThenSquare.formula).evaluate(start));
  assert.deepEqual(squareThenExp.evaluate(start), compileExpression(squareThenExp.formula).evaluate(start));
  assert.notDeepEqual(expThenSquare.evaluate(start), squareThenExp.evaluate(start));
});

test("la formule emboîte exponentielle, tangente, Möbius et sinus", () => {
  const composition = compileComposition(["exp", "tan", "mobius", "sin"]);
  assert.equal(composition.formula, "sin(mobius(tan(exp(z)), 1, 0, 0, 1))");
  const formula = compileExpression(composition.formula);
  for (const point of [complex(-0.5), complex(0.2, 0.4)]) {
    const expected = formula.evaluate(point);
    assert.notEqual(expected, null);
    assert.deepEqual(composition.evaluate(point), expected);
  }
});

test("un pôle à la première étape reste invalide pour toute la composition", () => {
  assert.equal(compileComposition(["inverse", "exp"]).evaluate(complex(0)), null);
  assert.deepEqual(compileComposition(["exp", "inverse"]).evaluate(complex(0)), complex(1));
});

test("la V0.1.5 refuse une fonction inconnue ou sélectionnée deux fois", () => {
  assert.throws(() => compileComposition(["square", "sin", "square"]), /déjà présente/);
  assert.throws(() => compileComposition(["unknown"]), /inconnue/);
});

test("le rendu reçoit la composition des coordonnées et ne perd pas de pixels à l’étape intermédiaire", () => {
  const source = {
    width: 3,
    height: 1,
    data: Uint8ClampedArray.of(10, 20, 30, 255, 40, 50, 60, 255, 70, 80, 90, 255),
  };
  const composed = renderDirect(source, compileComposition(["exp", "log"]));
  const intermediate = renderDirect(source, compileComposition(["exp"]));
  const twoRenders = renderDirect(intermediate, compileComposition(["log"]));
  assert.deepEqual(composed.data, source.data);
  assert.notDeepEqual(twoRenders.data, source.data);
});

test("la nouvelle API permet de répéter explicitement le même préréglage", () => {
  const composition = compileCompositionSteps([{ presetId: "square" }, { presetId: "square" }]);
  assert.equal(composition.formula, "(z^2)^2");
  assert.deepEqual(composition.evaluate(complex(2)), complex(16));
  assert.throws(() => compileComposition(["square", "square"]), /déjà présente/);
});

test("les occurrences de Möbius gardent des coefficients complexes indépendants", () => {
  const plusI = { ...defaultMobiusCoefficients, b: "i" };
  const double = { ...defaultMobiusCoefficients, a: "sqrt(4)" };

  const composition = compileCompositionSteps([
    { presetId: "mobius", coefficients: plusI },
    { presetId: "mobius", coefficients: double },
  ]);
  assert.equal(composition.formula, "mobius(mobius(z, 1, i, 0, 1), sqrt(4), 0, 0, 1)");
  assert.deepEqual(composition.evaluate(complex(3)), complex(6, 2));
  assert.deepEqual(compileExpression(composition.formula).evaluate(complex(3)), complex(6, 2));

  const reversed = compileCompositionSteps([
    { presetId: "mobius", coefficients: double },
    { presetId: "mobius", coefficients: plusI },
  ]);
  assert.deepEqual(reversed.evaluate(complex(3)), complex(6, 1));
});

test("les occurrences d’échelle prennent chacune leur facteur et normalisent la virgule", () => {
  assert.equal(compileComposition(["shrink"]).formula, "z/2");
  assert.equal(compileComposition(["enlarge"]).formula, "2*z");
  const composition = compileCompositionSteps([
    { presetId: "shrink", factor: "2,5" },
    { presetId: "shrink", factor: "4" },
    { presetId: "enlarge", factor: "5" },
  ]);
  assert.equal(composition.formula, "5*((z/2.5)/4)");
  assert.deepEqual(composition.evaluate(complex(8, 4)), complex(4, 2));
  assert.deepEqual(compileExpression(composition.formula).evaluate(complex(8, 4)), complex(4, 2));
});

test("la rotation réduit les angles réels modulo 360 et les conserve dans les sauvegardes", () => {
  const z = complex(2, 1);
  for (const [angle, expected] of [["360", z], ["+450", complex(-1, 2)], ["-450", complex(1, -2)], ["540", complex(-2, -1)]] as const) {
    assert.deepEqual(compileAssembly([{ presetId: "rotate", angle }]).evaluate(z), expected);
  }
  const steps = [{ presetId: "square" }, { presetId: "rotate", angle: "-382,5", operator: "compose" as const }];
  const expression = compileExpression("exp(-i*pi/8)*z^2");
  const actual = compileAssembly(steps).evaluate(z)!;
  const expected = expression.evaluate(z)!;
  assert.ok(Math.hypot(actual.re - expected.re, actual.im - expected.im) < 1e-12);
  assert.deepEqual(deserializeAssembly(serializeAssembly(steps)), steps);
  const saved = deserializeComposition(serializeComposition([{ presetId: "rotate", angle: "22,5" }]));
  assert.equal(saved.steps[0].angle, "22,5");
  for (const angle of ["", "Infinity", "z", "1+i", "0x45"]) {
    assert.throws(() => compileAssembly([{ presetId: "rotate", angle }]), /angle/);
  }
});

test("les facteurs hors plage sont signalés sur l’étape correspondante", () => {
  for (const factor of ["", "0", "-2", "0.5", "1e999", "z", "2,3.4", "0x10"]) {
    assert.throws(
      () => compileCompositionSteps([{ presetId: "cos" }, { presetId: "enlarge", factor }]),
      /Étape 2, facteur x/,
    );
  }
  assert.equal(compileCompositionSteps([{ presetId: "enlarge", factor: "1" }]).formula, "1*z");
});

test("une matrice de Möbius sans paramètres explicites reste l’identité", () => {
  const step = compileCompositionSteps([{ presetId: "mobius" }]);
  assert.equal(step.formula, "mobius(z, 1, 0, 0, 1)");
  assert.deepEqual(step.evaluate(complex(-2, 3)), complex(-2, 3));
});

test("un pôle dans un Möbius paramétré rend le reste de la composition indéfini", () => {
  const reciprocal = { a: "0", b: "1", c: "1", d: "0" };
  const composition = compileCompositionSteps([{ presetId: "mobius", coefficients: reciprocal }, { presetId: "exp" }]);
  assert.equal(composition.evaluate(complex(0)), null);
  assert.deepEqual(composition.evaluate(complex(2)), complex(Math.exp(0.5)));
});

test("les coefficients invalides sont attribués à la bonne occurrence", () => {
  for (const [expression, reason] of [
    [" ", /position/], ["sin(z)", /constante sans z/], ["a", /Nom inconnu/],
    ["1/0", /valeur indéfinie/], ["exp(1000)", /non finie/],
  ] as const) {
    assert.throws(
      () => compileCompositionSteps([{ presetId: "sin" }, {
        presetId: "mobius",
        coefficients: { ...defaultMobiusCoefficients, d: expression },
      }]),
      (error) => error instanceof RangeError && /Étape 2, coefficient d/.test(error.message) && reason.test(error.message),
    );
  }
  assert.throws(() => compileCompositionSteps([{ presetId: "square", coefficients: defaultMobiusCoefficients }]), /Möbius/);
  assert.throws(() => compileCompositionSteps([{ presetId: "unknown" }]), /inconnue/);
});

test("la compilation vérifie le déterminant avec la normalisation de Möbius", () => {
  assert.throws(() => compileCompositionSteps([{ presetId: "mobius", coefficients: {
    a: "1", b: "i", c: "2", d: "2*i",
  } }]), /déterminant ad − bc/);
  assert.throws(() => compileCompositionSteps([{ presetId: "mobius", coefficients: {
    a: "1e308", b: "1e308", c: "1e308", d: "1e308",
  } }]), /déterminant ad − bc/);

  const composition = compileCompositionSteps([{ presetId: "mobius", coefficients: {
    a: "1e308", b: "1e308", c: "1e308", d: "9e307",
  } }]);
  assert.deepEqual(composition.evaluate(complex(1)), compileExpression(composition.formula).evaluate(complex(1)));
  assert.notEqual(composition.evaluate(complex(1)), null);
});

test("les modes arithmétiques évaluent chaque terme au même point et calculent de gauche à droite", () => {
  const steps = [{ presetId: "square" }, { presetId: "cube" }, { presetId: "inverse" }];
  for (const [mode, expected] of [["add", 12.5], ["multiply", 16], ["divide", 1]] as const) {
    const result = compileCompositionSteps(steps, mode);
    assert.deepEqual(result.evaluate(complex(2)), complex(expected));
    assert.deepEqual(result.program, compileExpression(result.formula).program);
    assert.deepEqual(result.evaluate(complex(2, 1)), compileExpression(result.formula).evaluate(complex(2, 1)));
    const empty = compileCompositionSteps([], mode);
    assert.equal(empty.formula, "z");
    assert.deepEqual(empty.evaluate(complex(2, 1)), complex(2, 1));
    assert.equal(compileCompositionSteps([{ presetId: "inverse" }], mode).formula, "1/z");
  }
  assert.equal(compileCompositionSteps([{ presetId: "square" }, { presetId: "inverse" }], "add").evaluate(complex(0)), null);
  const zero = { presetId: "sin", parameters: { a: "0", b: "1", p: "1" } };
  assert.equal(compileCompositionSteps([{ presetId: "exp" }, zero], "divide").evaluate(complex(1)), null);
});

test("les préréglages paramétrables conservent leurs formules historiques par défaut", () => {
  const expected = {
    inverse: "1/z", sin: "sin(z)", cos: "cos(z)", log: "log(z)", exp: "exp(z)",
    tan: "tan(z)", sqrt: "sqrt(z)", conj: "conj(z)", power: "z^2", square: "z^2", cube: "z^3",
  };
  assert.deepEqual(compositionPresets.filter(({ parameterized }) => parameterized).map(({ id }) => id).sort(),
    Object.keys(expected).sort());
  assert.deepEqual(compositionPresets.filter((preset) => Object.hasOwn(preset, "defaultPower"))
    .map(({ id, defaultPower }) => [id, defaultPower]), [["square", "2"], ["cube", "3"], ["power", "2"]]);
  for (const [presetId, formula] of Object.entries(expected)) {
    for (const mode of ["compose", "add", "multiply", "divide"] as const) {
      assert.equal(compileCompositionSteps([{ presetId }], mode).formula, formula);
    }
  }
});

test("les paramètres sont constants et la composition ignore la valeur mémorisée de p", () => {
  const step = { presetId: "inverse", parameters: { a: "1 + i", b: "2", p: "z" } };
  const sequential = compileCompositionSteps([step]);
  assert.equal(sequential.formula, "(1 + i)/(2*z)");
  assert.deepEqual(sequential.evaluate(complex(2)), complex(0.25, 0.25));
  assert.throws(() => compileCompositionSteps([step], "add"), (error) =>
    error instanceof RangeError && /Étape 1, paramètre p/.test(error.message));
  const power = { ...step, presetId: "power", parameters: { a: "2", b: "3", p: "z" } };
  assert.deepEqual(compileCompositionSteps([power], "compose").evaluate(complex(2)), complex(8));
  for (const key of ["a", "b"] as const) {
    const invalid = { ...step, parameters: { ...step.parameters, [key]: "log(0)" } };
    assert.throws(() => compileCompositionSteps([invalid], "compose"), (error) =>
      error instanceof RangeError && error.message.includes("paramètre " + key));
  }
  const tooDeep = { presetId: "sin", parameters: { a: "(".repeat(32) + "2" + ")".repeat(32), b: "1", p: "1" } };
  assert.throws(() => compileCompositionSteps([tooDeep]), (error) =>
    error instanceof RangeError && /Étape 1.*imbriquée/.test(error.message));
});

test("le carré et la puissance appliquent b à l’exposant en mode arithmétique", () => {
  const parameters = { a: "2", b: "3", p: "4" };
  for (const presetId of ["square", "power"]) {
    const result = compileCompositionSteps([{ presetId, parameters }], "add");
    assert.equal(result.formula, "2*(z^(4*3))");
    assert.deepEqual(result.evaluate(complex(2)), complex(8192));
    assert.equal(compileCompositionSteps([{ presetId, parameters }]).formula, "2*(z^2)");
  }
});

test("les liaisons par occurrence construisent une fraction à partir de termes paramétrés", () => {
  const steps = [
    { presetId: "power", parameters: { a: "2", b: "3", p: "2" } },
    { presetId: "log", operator: "add", parameters: { a: "4", b: "5", p: "2" } },
    { presetId: "sqrt", operator: "divide", parameters: { a: "2", b: "3", p: "2" } },
  ] as const;
  const result = compileCompositionSteps(steps, "multiply");
  assert.equal(result.formula, "((2*(z^(2*3))) + (4*log(5*(z^2)))) / (2*sqrt(3*(z^2)))");
  const reference = compileExpression("(2*z^(2*3) + 4*log(5*z^2))/(2*sqrt(3*z^2))");
  const expected = reference.evaluate(complex(2))!;
  const actual = result.evaluate(complex(2))!;
  assert.ok(Math.abs(actual.re - expected.re) < 1e-12);
  assert.ok(Math.abs(actual.im - expected.im) < 1e-12);
  assert.deepEqual(result.program, compileExpression(result.formula).program);

  const plain = steps.map(({ presetId, parameters }) => ({ presetId, parameters }));
  assert.equal(compileCompositionSteps(steps, "compose").formula, compileCompositionSteps(plain, "compose").formula);
  assert.equal(compileCompositionSteps([steps[1]], "divide").formula, "4*log(5*(z^2))");
  assert.deepEqual(deserializeComposition(serializeComposition(steps, "multiply")), { steps, mode: "multiply" });
});

test("les sauvegardes de version 1 reprennent le mode historique", () => {
  const snapshot = '{"version":1,"steps":[{"presetId":"sin"},{"presetId":"shrink","factor":"2,5"}]}';
  assert.deepEqual(deserializeComposition(snapshot), {
    steps: [{ presetId: "sin" }, { presetId: "shrink", factor: "2,5" }],
    mode: "compose",
  });
  assert.deepEqual(deserializeComposition(serializeComposition([], "divide")), { steps: [], mode: "divide" });
  const data = JSON.parse(serializeComposition([{ presetId: "power", parameters: { a: "2", b: "1", p: "3" } }], "add"));
  assert.deepEqual(data, {
    version: 2, mode: "add", steps: [{ presetId: "power", parameters: { a: "2", b: "1", p: "3" } }],
  });
  assert.throws(() => deserializeComposition('{"version":2,"mode":"addition","steps":[]}'), RangeError);
  assert.throws(() => deserializeComposition('{"version":2,"mode":"add","steps":[{"presetId":"exp","operator":"compose"}]}'), RangeError);
});
