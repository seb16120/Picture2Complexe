import { add, compileMobius, complex, divide, isFiniteComplex, multiply, power } from "../math/complex.ts";
import type { Complex, ComplexValue } from "../math/complex.ts";
import { compileExpression, ExpressionSyntaxError } from "./index.ts";
import type { CompiledExpression } from "./index.ts";
import { tokenize } from "./lexer.ts";
import { emit, instruction } from "./program.ts";

export type MobiusCoefficients = Readonly<{ a: string; b: string; c: string; d: string }>;

export type CompositionOperator = "add" | "divide" | "multiply";
export type CompositionMode = "compose" | CompositionOperator;
export type CompositionParameters = Readonly<{ a: string; b: string; p: string }>;

export const defaultCompositionParameters: CompositionParameters = Object.freeze({
  a: "1",
  b: "1",
  p: "1",
});

type StepParameters = Readonly<{
  coefficients?: MobiusCoefficients;
  factor?: string;
  angle?: string;
  parameters?: CompositionParameters;
}>;

export type CompositionStep = StepParameters & Readonly<{ presetId: string; operator?: CompositionOperator }>;
export type AssemblyOperator = CompositionMode | "power";
export type AssemblyStep = Omit<CompositionStep, "operator"> & Readonly<{
  operator?: AssemblyOperator;
  openAt?: number;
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
  defaultFactor?: string;
  defaultAngle?: string;
  defaultPower?: string;
  parameterized?: boolean;
  format(expression: string, parameters: StepParameters): string;
}>;

type CompiledComposition = CompiledExpression & Readonly<{ formula: string }>;

function group(expression: string): string {
  return expression === "z" ? expression : `(${expression})`;
}

function constantOperand(expression: string): string {
  return /^[0-9A-Za-z_.]+$/.test(expression) ? expression : `(${expression})`;
}

function parameterizedPreset(id: string, label: string, defaultPower?: string): Preset {
  return {
    id,
    label,
    parameterized: true,
    defaultPower,
    format(expression, { parameters = { ...defaultCompositionParameters, p: defaultPower ?? "1" } }) {
      const { a, b, p } = parameters;
      const multiplier = constantOperand(a);
      if (defaultPower !== undefined) {
        const exponent = b === "1" ? constantOperand(p) : `(${constantOperand(p)}*${constantOperand(b)})`;
        const power = exponent === "1" ? expression : `${group(expression)}^${exponent}`;
        return a === "1" ? power : `${multiplier}*${group(power)}`;
      }
      const powered = p === "1" ? expression : `${group(expression)}^${constantOperand(p)}`;
      const argument = b === "1" ? powered : `${constantOperand(b)}*${group(powered)}`;
      if (id === "inverse") return `${multiplier}/${group(argument)}`;
      const value = `${id}(${argument})`;
      return a === "1" ? value : `${multiplier}*${value}`;
    },
  };
}

const presets: readonly Preset[] = [
  parameterizedPreset("square", "Carré", "2"),
  parameterizedPreset("cube", "Cube", "3"),
  parameterizedPreset("power", "Puissance", "2"),
  parameterizedPreset("inverse", "Inverse"),
  parameterizedPreset("exp", "Exponentielle"),
  parameterizedPreset("log", "Logarithme"),
  parameterizedPreset("sin", "Sinus"),
  parameterizedPreset("cos", "Cosinus"),
  parameterizedPreset("tan", "Tangente"),
  parameterizedPreset("sqrt", "Racine carrée"),
  parameterizedPreset("conj", "Conjugué"),
  {
    id: "mobius",
    label: "Möbius",
    format(expression, { coefficients = defaultMobiusCoefficients }) {
      const { a, b, c, d } = coefficients;
      return `mobius(${expression}, ${a.trim()}, ${b.trim()}, ${c.trim()}, ${d.trim()})`;
    },
  },
  {
    id: "rotate",
    label: "Rotation",
    defaultAngle: "90",
    format(expression, { angle = "90" }) {
      const input = group(expression);
      if (angle === "0") return expression;
      if (angle === "90") return "i*" + input;
      if (angle === "-90") return "-i*" + input;
      if (angle === "180" || angle === "-180") return "-" + input;
      return "exp(i*pi*" + constantOperand(angle) + "/180)*" + input;
    },
  },
  {
    id: "shrink",
    label: "Réduction ÷ x",
    defaultFactor: "2",
    format: (expression, { factor }) => `${group(expression)}/${factor}`,
  },
  {
    id: "enlarge",
    label: "Agrandissement × x",
    defaultFactor: "2",
    format: (expression, { factor }) => `${factor}*${group(expression)}`,
  },
];

export const compositionPresets = Object.freeze(
  presets.map(({ id, label, defaultFactor, defaultAngle, defaultPower, parameterized = false }) => Object.freeze({
    id, label, defaultFactor, defaultAngle, parameterized, ...(defaultPower === undefined ? {} : { defaultPower }),
  })),
);

const presetsById = new Map(presets.map((preset) => [preset.id, preset]));
const origin = complex(0);

function evaluateCoefficient(
  source: string, name: keyof MobiusCoefficients | keyof CompositionParameters, position: number, kind = "coefficient",
): Complex {
  const label = `Étape ${position}, ${kind} ${name}`;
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

function scaleFactor(source: string, position: number): string {
  const value = source.trim().replace(",", ".");
  const factor = Number(value);
  if (!/^(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(value) || !Number.isFinite(factor) || factor < 1) {
    throw new RangeError(`Étape ${position}, facteur x : saisis un nombre fini supérieur ou égal à 1.`);
  }
  return String(factor);
}

function rotationAngle(source: string, position: number): string {
  const value = source.trim().replace(",", ".");
  const angle = Number(value);
  if (!/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(value) || !Number.isFinite(angle)) {
    throw new RangeError("Étape " + position + ", angle : saisis un nombre réel fini en degrés.");
  }
  const remainder = angle % 360;
  if (remainder > 180) return String(remainder - 360);
  if (remainder < -180) return String(remainder + 360);
  return String(remainder === -180 ? 180 : remainder);
}

const arithmetic = {
  add: { symbol: "+", apply: add, opcode: instruction.add },
  divide: { symbol: "/", apply: divide, opcode: instruction.divide },
  multiply: { symbol: "*", apply: multiply, opcode: instruction.multiply },
};

function isCompositionOperator(value: unknown): value is CompositionOperator {
  return value === "add" || value === "divide" || value === "multiply";
}

function isCompositionMode(value: unknown): value is CompositionMode {
  return value === "compose" || isCompositionOperator(value);
}

function prepareParameters(
  parameters: CompositionParameters | undefined, mode: CompositionMode, position: number, defaultPower?: string,
): CompositionParameters {
  const basePower = defaultPower ?? "1";
  if (parameters === undefined) return { ...defaultCompositionParameters, p: basePower };
  if (!parameters || typeof parameters !== "object") {
    throw new RangeError(`Étape ${position} : paramètres a, b et p invalides.`);
  }
  const { a } = parameters;
  const b = mode === "compose" && defaultPower !== undefined ? "1" : parameters.b;
  const p = mode === "compose" ? basePower : parameters.p;
  evaluateCoefficient(a, "a", position, "paramètre");
  evaluateCoefficient(b, "b", position, "paramètre");
  if (mode !== "compose") evaluateCoefficient(p, "p", position, "paramètre");
  return { a: a.trim(), b: b.trim(), p: p.trim() };
}

function compileStage(source: string, position: number): CompiledExpression {
  try {
    return compileExpression(source);
  } catch (error) {
    if (!(error instanceof ExpressionSyntaxError)) throw error;
    throw new RangeError(`Étape ${position} : ${error.message}.`, { cause: error });
  }
}

function compileRow(step: AssemblyStep, position: number, mode: CompositionMode) {
  const { presetId, coefficients, factor, angle, parameters } = step;
  const preset = presetsById.get(presetId);
  if (!preset) throw new RangeError(`Fonction inconnue : ${presetId}.`);
  if (factor !== undefined && preset.defaultFactor === undefined) {
    throw new RangeError(`Étape ${position} : seuls la réduction et l’agrandissement acceptent un facteur x.`);
  }
  if (angle !== undefined && preset.defaultAngle === undefined) {
    throw new RangeError("Étape " + position + " : seule la rotation accepte un angle.");
  }
  if (parameters !== undefined && !preset.parameterized) {
    throw new RangeError(`Étape ${position}, ${preset.label} : les paramètres a, b et p ne sont pas disponibles.`);
  }
  if (coefficients !== undefined && presetId !== "mobius") {
    throw new RangeError(`Étape ${position} : seuls les préréglages Möbius acceptent des coefficients.`);
  }
  const formatted = {
    coefficients,
    factor: preset.defaultFactor === undefined ? undefined : scaleFactor(factor ?? preset.defaultFactor, position),
    angle: preset.defaultAngle === undefined ? undefined : rotationAngle(angle ?? preset.defaultAngle, position),
    parameters: preset.parameterized ? prepareParameters(parameters, mode, position, preset.defaultPower) : undefined,
  };

  const format = (input: string) => preset.format(input, formatted);
  const term = format("z");
  const expression = presetId === "mobius"
    ? compileMobiusStep(coefficients ?? defaultMobiusCoefficients, position)
    : compileStage(term, position);
  return { label: preset.label, expression, term, format };
}

function compileChain(
  steps: readonly CompositionStep[], allowRepetition: boolean, mode: CompositionMode,
): CompiledComposition {
  if (!isCompositionMode(mode)) throw new RangeError("Mode de composition inconnu.");
  const sequential = mode === "compose";
  const seen = new Set<string>();
  const stages: { expression: CompiledExpression; operator: typeof arithmetic[CompositionOperator] | null }[] = [];
  let formula = "z";

  for (const [index, step] of steps.entries()) {
    const position = index + 1;
    const { presetId, operator: link } = step;
    const row = compileRow(step, position, mode);
    if (!allowRepetition && seen.has(presetId)) throw new RangeError(`Fonction déjà présente : ${row.label}.`);
    seen.add(presetId);

    const operation = sequential || index === 0 ? null : link ?? mode;
    if (operation !== null && !isCompositionOperator(operation)) {
      throw new RangeError(`Étape ${position} : opérateur de liaison inconnu.`);
    }
    const operator = operation === null ? null : arithmetic[operation];
    stages.push({ expression: row.expression, operator });

    if (sequential) formula = row.format(formula);
    else formula = operator ? `${group(formula)} ${operator.symbol} ${group(row.term)}` : row.term;
  }

  let cachedProgram: readonly number[] | undefined;
  return {
    formula,
    get program() {
      if (cachedProgram) return cachedProgram;
      const words: number[] = [];
      for (const [index, { expression, operator }] of stages.entries()) {
        const stageProgram = expression.program;
        if (!stageProgram) return undefined;
        if (sequential && index > 0) emit(words, instruction.stage);
        for (const word of stageProgram) words.push(word);
        if (operator) emit(words, operator.opcode);
      }
      if (words.length === 0) emit(words, instruction.variable);
      cachedProgram = Object.freeze(words);
      return cachedProgram;
    },
    evaluate(z) {
      if (!isFiniteComplex(z)) return null;

      let value = z;
      for (const { expression, operator } of stages) {
        const next = expression.evaluate(sequential ? value : z);
        if (next === null) return null;
        const combined = operator ? operator.apply(value, next) : next;
        if (combined === null) return null;
        value = combined;
      }
      return value;
    },
  };
}

export function compileComposition(ids: readonly string[]): CompiledComposition {
  return compileChain(ids.map((presetId) => ({ presetId })), false, "compose");
}

export function compileCompositionSteps(
  steps: readonly CompositionStep[], mode: CompositionMode = "compose",
): CompiledComposition {
  return compileChain(steps, true, mode);
}

type AssemblyFragment = {
  format(input: string): string;
  evaluate(input: Complex): ComplexValue;
};

function belongsToAssembly(value: unknown): value is AssemblyOperator {
  return value === "power" || isCompositionMode(value);
}

function joinFragments(
  previous: AssemblyFragment | undefined, next: AssemblyFragment, operator: AssemblyOperator,
): AssemblyFragment {
  if (!previous) return next;
  if (operator === "compose") {
    return {
      format: (input) => next.format(previous.format(input)),
      evaluate(input) {
        const preceding = previous.evaluate(input);
        return preceding === null ? null : next.evaluate(preceding);
      },
    };
  }
  const binary = operator === "power" ? { symbol: "^", apply: power } : arithmetic[operator];
  return {
    format(input) {
      const left = group(previous.format(input));
      const right = group(next.format(input));
      if (left.length + right.length > 32768) throw new RangeError("La formule assemblée est trop longue.");
      return left + " " + binary.symbol + " " + right;
    },
    evaluate(input) {
      const left = previous.evaluate(input);
      if (left === null) return null;
      const right = next.evaluate(input);
      return right === null ? null : binary.apply(left, right);
    },
  };
}

export function compileAssembly(steps: readonly AssemblyStep[]): CompiledComposition {
  const openings = new Map<number, number[]>();
  for (const [end, { openAt, operator }] of steps.entries()) {
    if (operator !== undefined && !belongsToAssembly(operator)) throw new RangeError("Opérateur de ligne invalide.");
    if (openAt === undefined) continue;
    if (!Number.isInteger(openAt) || openAt < 0 || openAt > end) {
      throw new RangeError("La parenthèse gauche doit s’ouvrir sur cette ligne ou sur une ligne précédente.");
    }
    const list = openings.get(openAt) ?? [];
    list.unshift(end);
    openings.set(openAt, list);
  }
  type Frame = { end: number; operator: AssemblyOperator; value?: AssemblyFragment };
  const stack: Frame[] = [{ end: steps.length, operator: "compose" }];
  for (const [index, step] of steps.entries()) {
    const operator = step.operator ?? "compose";
    for (const end of openings.get(index) ?? []) {
      if (end > stack.at(-1)!.end) throw new RangeError("Les groupes de parenthèses se croisent.");
      stack.push({ end, operator });
    }
    const frame = stack.at(-1)!;
    const row = compileRow(step, index + 1, "add");
    frame.value = joinFragments(frame.value, { format: row.format, evaluate: row.expression.evaluate }, operator);
    if (frame.end === index) {
      const value = frame.value;
      stack.pop();
      const parent = stack.at(-1)!;
      const grouped = {
        format: (input: string) => "(" + value.format(input) + ")",
        evaluate: value.evaluate,
      };
      parent.value = joinFragments(parent.value, grouped, frame.operator);
    }
  }
  const value = stack[0].value;
  const formula = value?.format("z") ?? "z";
  let program: readonly number[] | undefined;
  // Long assemblies can still be evaluated row by row if they exceed the text parser’s budget.
  try {
    program = compileExpression(formula).program;
  } catch (error) {
    if (!(error instanceof ExpressionSyntaxError)) throw error;
  }
  return {
    formula, program,
    evaluate(input) {
      if (!isFiniteComplex(input)) return null;
      return value ? value.evaluate(input) : input;
    },
  };
}

export function serializeAssembly(steps: readonly AssemblyStep[]): string {
  return JSON.stringify({
    version: 3,
    steps: steps.map(({ presetId, factor, angle, coefficients, parameters, operator, openAt }) => ({
      presetId, factor, angle, coefficients, parameters, operator, openAt,
    })),
  });
}

export function serializeComposition(steps: readonly CompositionStep[], mode: CompositionMode = "compose"): string {
  if (!isCompositionMode(mode)) throw new RangeError("Mode de composition inconnu.");
  return JSON.stringify({
    version: 2,
    mode,
    steps: steps.map(({ presetId, factor, angle, coefficients, parameters, operator }) => ({
      presetId, factor, angle, coefficients, parameters, operator,
    })),
  });
}

function readComposition(snapshot: string): { steps: AssemblyStep[]; mode: CompositionMode; assembly: boolean } {
  const invalid = () => new RangeError("Composition enregistrée invalide.");
  let saved: unknown;
  try {
    saved = JSON.parse(snapshot);
  } catch {
    throw invalid();
  }
  if (!saved || typeof saved !== "object" || !("version" in saved)
    || (saved.version !== 1 && saved.version !== 2 && saved.version !== 3)
    || !("steps" in saved) || !Array.isArray(saved.steps) || (saved.version === 1 && saved.steps.length === 0)) {
    throw invalid();
  }
  const assembly = saved.version === 3;
  const mode = saved.version === 1 || assembly ? "compose" : "mode" in saved ? saved.mode : undefined;
  if (!isCompositionMode(mode)) throw invalid();

  const steps = saved.steps.map((entry: unknown): AssemblyStep => {
    if (!entry || typeof entry !== "object" || !("presetId" in entry) || typeof entry.presetId !== "string") {
      throw invalid();
    }
    const step: {
      presetId: string;
      factor?: string;
      angle?: string;
      coefficients?: MobiusCoefficients;
      parameters?: CompositionParameters;
      operator?: AssemblyOperator;
      openAt?: number;
    } = { presetId: entry.presetId };
    if ("factor" in entry) {
      if (typeof entry.factor !== "string") throw invalid();
      step.factor = entry.factor;
    }
    if ("angle" in entry) {
      if (typeof entry.angle !== "string") throw invalid();
      step.angle = entry.angle;
    }
    if ("coefficients" in entry) {
      const coefficients = entry.coefficients;
      if (!coefficients || typeof coefficients !== "object"
        || !("a" in coefficients) || typeof coefficients.a !== "string"
        || !("b" in coefficients) || typeof coefficients.b !== "string"
        || !("c" in coefficients) || typeof coefficients.c !== "string"
        || !("d" in coefficients) || typeof coefficients.d !== "string") throw invalid();
      const { a, b, c, d } = coefficients;
      step.coefficients = { a, b, c, d };
    }
    if (saved.version !== 1 && "parameters" in entry) {
      const parameters = entry.parameters;
      if (!parameters || typeof parameters !== "object"
        || !("a" in parameters) || typeof parameters.a !== "string"
        || !("b" in parameters) || typeof parameters.b !== "string"
        || !("p" in parameters) || typeof parameters.p !== "string") throw invalid();
      const { a, b, p } = parameters;
      step.parameters = { a, b, p };
    }
    if (saved.version !== 1 && "operator" in entry) {
      if (assembly && belongsToAssembly(entry.operator)) step.operator = entry.operator;
      else if (!assembly && isCompositionOperator(entry.operator)) step.operator = entry.operator;
      else throw invalid();
    }
    if (assembly && "openAt" in entry) {
      if (typeof entry.openAt !== "number") throw invalid();
      step.openAt = entry.openAt;
    }
    return step;
  });
  return { steps, mode, assembly };
}

export function deserializeComposition(snapshot: string): { steps: CompositionStep[]; mode: CompositionMode } {
  const { steps, mode, assembly } = readComposition(snapshot);
  if (assembly) throw new RangeError("Utilise le lecteur du nouvel assembleur.");
  const legacy = steps.map(({ operator, ...step }): CompositionStep =>
    isCompositionOperator(operator) ? { ...step, operator } : step);
  compileCompositionSteps(legacy, mode);
  return { steps: legacy, mode };
}

export function deserializeAssembly(snapshot: string): AssemblyStep[] {
  const { steps, mode, assembly } = readComposition(snapshot);
  const migrated = assembly ? steps : steps.map((step, index): AssemblyStep => {
    if (mode !== "compose") return index === 0 ? step : { ...step, operator: step.operator ?? mode };
    // Old sequential compositions ignored p and the exponent multiplier of power presets.
    const preset = presetsById.get(step.presetId);
    const parameters = step.parameters && preset?.parameterized
      ? prepareParameters(step.parameters, "compose", index + 1, preset.defaultPower) : step.parameters;
    const { operator: _, ...rest } = step;
    return parameters ? { ...rest, parameters } : rest;
  });
  compileAssembly(migrated);
  return migrated;
}
