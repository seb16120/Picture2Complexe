import { compileMobius, complex, isFiniteComplex } from "../math/complex.ts";
import type { Complex, ComplexValue } from "../math/complex.ts";
import { compileExpression, ExpressionSyntaxError } from "./index.ts";
import type { CompiledExpression } from "./index.ts";
import { tokenize } from "./lexer.ts";
import { emit, instruction } from "./program.ts";

export type MobiusCoefficients = Readonly<{ a: string; b: string; c: string; d: string }>;

export type CompositionStep = Readonly<{
  presetId: string;
  coefficients?: MobiusCoefficients;
}>;

export const defaultMobiusCoefficients: MobiusCoefficients = Object.freeze({
  a: "1",
  b: "0",
  c: "0",
  d: "1",
});

type Preset = Readonly<{
  id: string;
  label: string;
  format(expression: string, coefficients?: MobiusCoefficients): string;
}>;

type CompiledComposition = CompiledExpression & Readonly<{ formula: string }>;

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
  {
    id: "mobius",
    label: "Möbius",
    format(expression, { a, b, c, d } = defaultMobiusCoefficients) {
      return `mobius(${expression}, ${a.trim()}, ${b.trim()}, ${c.trim()}, ${d.trim()})`;
    },
  },
];

export const compositionPresets = Object.freeze(
  presets.map(({ id, label }) => Object.freeze({ id, label })),
);

const presetsById = new Map(presets.map((preset) => [preset.id, preset]));
const origin = complex(0);

function evaluateCoefficient(source: string, name: keyof MobiusCoefficients, position: number): Complex {
  const label = `Étape ${position}, coefficient ${name}`;
  if (typeof source !== "string") throw new RangeError(`${label} manquant.`);

  let value: ComplexValue;
  try {
    if (tokenize(source).some((token) => token.kind === "name" && token.value === "z")) {
      throw new RangeError(`${label} : saisis une expression constante sans z.`);
    }
    value = compileExpression(source).evaluate(origin);
  } catch (error) {
    if (!(error instanceof ExpressionSyntaxError)) throw error;
    throw new RangeError(`${label} : ${error.message}.`, { cause: error });
  }

  if (value === null) throw new RangeError(`${label} : valeur indéfinie ou non finie.`);
  return value;
}

function compileMobiusStep({ a, b, c, d }: MobiusCoefficients, position: number): CompiledExpression {
  const coefficients = [
    evaluateCoefficient(a, "a", position),
    evaluateCoefficient(b, "b", position),
    evaluateCoefficient(c, "c", position),
    evaluateCoefficient(d, "d", position),
  ] as const;
  const evaluate = compileMobius(...coefficients);
  if (evaluate === null) throw new RangeError(`Étape ${position}, Möbius : le déterminant ad − bc doit être non nul.`);
  const program: number[] = [];
  emit(program, instruction.variable);
  for (const coefficient of coefficients) emit(program, instruction.constant, coefficient.re, coefficient.im);
  emit(program, instruction.mobius);
  return { evaluate, program: Object.freeze(program) };
}

function compileChain(steps: readonly CompositionStep[], allowRepetition: boolean): CompiledComposition {
  const seen = new Set<string>();
  const stages: CompiledExpression[] = [];
  let formula = "z";

  for (const [index, { presetId, coefficients }] of steps.entries()) {
    const preset = presetsById.get(presetId);
    if (!preset) throw new RangeError(`Fonction inconnue : ${presetId}.`);
    if (!allowRepetition && seen.has(presetId)) throw new RangeError(`Fonction déjà présente : ${preset.label}.`);

    seen.add(presetId);
    if (presetId === "mobius") {
      stages.push(compileMobiusStep(coefficients ?? defaultMobiusCoefficients, index + 1));
    } else {
      if (coefficients !== undefined) {
        throw new RangeError(`Étape ${index + 1} : seuls les préréglages Möbius acceptent des coefficients.`);
      }
      stages.push(compileExpression(preset.format("z")));
    }
    formula = preset.format(formula, coefficients);
  }

  let cachedProgram: readonly number[] | undefined;
  return {
    formula,
    get program() {
      if (cachedProgram) return cachedProgram;
      const words: number[] = [];
      for (const stage of stages) {
        if (!stage.program) return undefined;
        if (words.length) emit(words, instruction.stage);
        for (const word of stage.program) words.push(word);
      }
      if (words.length === 0) emit(words, instruction.variable);
      cachedProgram = Object.freeze(words);
      return cachedProgram;
    },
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

export function compileComposition(ids: readonly string[]): CompiledComposition {
  return compileChain(ids.map((presetId) => ({ presetId })), false);
}

export function compileCompositionSteps(steps: readonly CompositionStep[]): CompiledComposition {
  return compileChain(steps, true);
}
