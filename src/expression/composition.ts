import { isFiniteComplex } from "../math/complex.ts";
import { compileExpression } from "./index.ts";
import type { CompiledExpression } from "./index.ts";

type Preset = Readonly<{
  id: string;
  label: string;
  format(expression: string): string;
}>;

function group(expression: string): string {
  return expression === "z" ? expression : `(${expression})`;
}

const presets: readonly Preset[] = [
  { id: "square", label: "Carré", format: (expression) => `${group(expression)}^2` },
  { id: "cube", label: "Cube", format: (expression) => `${group(expression)}^3` },
  { id: "inverse", label: "Inverse", format: (expression) => `1/${group(expression)}` },
  { id: "exp", label: "Exponentielle", format: (expression) => `exp(${expression})` },
  { id: "log", label: "Logarithme", format: (expression) => `log(${expression})` },
  { id: "sin", label: "Sinus", format: (expression) => `sin(${expression})` },
  { id: "cos", label: "Cosinus", format: (expression) => `cos(${expression})` },
  { id: "tan", label: "Tangente", format: (expression) => `tan(${expression})` },
  { id: "sqrt", label: "Racine carrée", format: (expression) => `sqrt(${expression})` },
  { id: "conj", label: "Conjugué", format: (expression) => `conj(${expression})` },
  // The identity is the default Möbius transform until coefficients are editable.
  { id: "mobius", label: "Möbius", format: (expression) => `mobius(${expression}, 1, 0, 0, 1)` },
];

export const compositionPresets = Object.freeze(
  presets.map(({ id, label }) => Object.freeze({ id, label })),
);

const presetsById = new Map(presets.map((preset) => [preset.id, preset]));

export function compileComposition(ids: readonly string[]): CompiledExpression & Readonly<{ formula: string }> {
  const seen = new Set<string>();
  const stages: CompiledExpression[] = [];
  let formula = "z";

  for (const id of ids) {
    const preset = presetsById.get(id);
    if (!preset) throw new RangeError(`Fonction inconnue : ${id}.`);
    if (seen.has(id)) throw new RangeError(`Fonction déjà présente : ${preset.label}.`);

    seen.add(id);
    stages.push(compileExpression(preset.format("z")));
    formula = preset.format(formula);
  }

  return {
    formula,
    evaluate(z) {
      if (!isFiniteComplex(z)) return null;

      let value = z;
      for (const stage of stages) {
        const next = stage.evaluate(value);
        if (next === null) return null;
        value = next;
      }
      return value;
    },
  };
}
