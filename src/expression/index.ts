import * as math from "../math/complex.ts";
import type { Complex, ComplexValue } from "../math/complex.ts";
import { ExpressionSyntaxError, tokenize } from "./lexer.ts";
import { emit, instruction } from "./program.ts";
import type { Token } from "./lexer.ts";

export { ExpressionSyntaxError };

type BinaryOperation = {
  opcode: number;
  precedence: number;
  rightAssociative?: true;
  apply: (left: Complex, right: Complex) => ComplexValue;
};

type Builtin = {
  opcode: number;
  arity: number;
  apply: (args: Complex[]) => ComplexValue;
};

type Ast =
  | { kind: "number"; value: number }
  | { kind: "imaginaryUnit" }
  | { kind: "variable" }
  | { kind: "negative"; operand: Ast }
  | { kind: "binary"; operation: BinaryOperation; left: Ast; right: Ast }
  | { kind: "call"; builtin: Builtin; args: Ast[] };

const MAX_DEPTH = 32;
const MIN_PRECEDENCE = 1;
const UNARY_PRECEDENCE = 3;

const operators = new Map<Token["kind"], BinaryOperation>([
  ["+", { precedence: 1, opcode: instruction.add, apply: math.add }],
  ["-", { precedence: 1, opcode: instruction.subtract, apply: math.subtract }],
  ["*", { precedence: 2, opcode: instruction.multiply, apply: math.multiply }],
  ["/", { precedence: 2, opcode: instruction.divide, apply: math.divide }],
  ["^", { precedence: 4, rightAssociative: true, opcode: instruction.power, apply: math.power }],
]);

function unary(opcode: number, apply: (value: Complex) => ComplexValue): Builtin {
  return { opcode, arity: 1, apply: ([value]) => apply(value) };
}

const builtins = new Map<string, Builtin>([
  ["exp", unary(instruction.exp, math.exp)],
  ["log", unary(instruction.log, math.log)],
  ["ln", unary(instruction.log, math.log)],
  ["sqrt", unary(instruction.sqrt, math.sqrt)],
  ["sin", unary(instruction.sin, math.sin)],
  ["cos", unary(instruction.cos, math.cos)],
  ["tan", unary(instruction.tan, math.tan)],
  ["conj", unary(instruction.conjugate, math.conjugate)],
  ["abs", unary(instruction.abs, math.modulus)],
  ["mobius", { opcode: instruction.mobius, arity: 5, apply: ([z, a, b, c, d]) => math.mobius(z, a, b, c, d) }],
]);

function parse(source: string): Ast {
  const tokens = tokenize(source);
  let index = 0;

  function expect(kind: Token["kind"], message: string): void {
    const token = tokens[index];
    if (token.kind !== kind) throw new ExpressionSyntaxError(message, token.offset);
    index += 1;
  }

  function expression(minPrecedence: number, depth: number): Ast {
    if (depth > MAX_DEPTH) {
      throw new ExpressionSyntaxError("Expression trop imbriquée", tokens[index].offset);
    }

    let left = prefix(depth);
    while (true) {
      const operation = operators.get(tokens[index].kind);
      if (operation === undefined || operation.precedence < minPrecedence) return left;
      index += 1;
      const nextPrecedence = operation.precedence + (operation.rightAssociative ? 0 : 1);
      const right = expression(nextPrecedence, depth + 1);
      left = { kind: "binary", operation, left, right };
    }
  }

  function prefix(depth: number): Ast {
    const token = tokens[index];
    index += 1;
    switch (token.kind) {
      case "number":
        return { kind: "number", value: token.value };
      case "name":
        return identifier(token.value, token.offset, depth);
      case "(":
        const grouped = expression(MIN_PRECEDENCE, depth + 1);
        expect(")", "Parenthèse fermante attendue");
        return grouped;
      case "+":
        return expression(UNARY_PRECEDENCE, depth + 1);
      case "-":
        return { kind: "negative", operand: expression(UNARY_PRECEDENCE, depth + 1) };
      default:
        throw new ExpressionSyntaxError("Nombre, variable, fonction ou parenthèse attendue", token.offset);
    }
  }

  function identifier(name: string, offset: number, depth: number): Ast {
    switch (name) {
      case "z": return { kind: "variable" };
      case "i": return { kind: "imaginaryUnit" };
      case "pi": return { kind: "number", value: Math.PI };
      case "e": return { kind: "number", value: Math.E };
    }

    const builtin = builtins.get(name);
    if (builtin === undefined) throw new ExpressionSyntaxError("Nom inconnu", offset);

    expect("(", "Parenthèse ouvrante attendue après la fonction");
    const args: Ast[] = [];
    for (let position = 0; position < builtin.arity; position += 1) {
      if (position > 0) expect(",", "Virgule attendue entre les arguments");
      args.push(expression(MIN_PRECEDENCE, depth + 1));
    }
    expect(")", "Parenthèse fermante attendue après les arguments");
    return { kind: "call", builtin, args };
  }

  const ast = expression(MIN_PRECEDENCE, 0);
  expect("end", "Fin de l’expression ou opérateur explicite attendu");
  return ast;
}

function evaluate(ast: Ast, z: Complex): ComplexValue {
  switch (ast.kind) {
    case "number":
      return math.complex(ast.value);
    case "imaginaryUnit":
      return math.complex(0, 1);
    case "variable":
      return z;
    case "negative":
      const operand = evaluate(ast.operand, z);
      return operand === null ? null : math.negate(operand);
    case "binary":
      const left = evaluate(ast.left, z);
      if (left === null) return null;
      const right = evaluate(ast.right, z);
      return right === null ? null : ast.operation.apply(left, right);
    case "call":
      const args: Complex[] = [];
      for (const argument of ast.args) {
        const value = evaluate(argument, z);
        if (value === null) return null;
        args.push(value);
      }
      return ast.builtin.apply(args);
  }
}

function dependsOnZ(ast: Ast): boolean {
  switch (ast.kind) {
    case "variable": return true;
    case "negative": return dependsOnZ(ast.operand);
    case "binary": return dependsOnZ(ast.left) || dependsOnZ(ast.right);
    case "call": return ast.args.some(dependsOnZ);
    default: return false;
  }
}

function emitProgram(ast: Ast, program: number[]): void {
  if (!dependsOnZ(ast)) {
    const fixed = evaluate(ast, math.complex(0));
    if (fixed !== null) {
      emit(program, instruction.constant, fixed.re, fixed.im);
      return;
    }
  }

  switch (ast.kind) {
    case "number": emit(program, instruction.constant, ast.value); break;
    case "imaginaryUnit": emit(program, instruction.constant, 0, 1); break;
    case "variable": emit(program, instruction.variable); break;
    case "negative":
      emitProgram(ast.operand, program);
      emit(program, instruction.negate);
      break;
    case "binary":
      emitProgram(ast.left, program);
      emitProgram(ast.right, program);
      emit(program, ast.operation.opcode);
      break;
    case "call":
      for (const arg of ast.args) emitProgram(arg, program);
      emit(program, ast.builtin.opcode);
      break;
  }
}

export type CompiledExpression = Readonly<{
  program?: readonly number[];
  evaluate(z: Complex): ComplexValue;
}>;

export function compileExpression(source: string): CompiledExpression {
  const ast = parse(source);
  let program: readonly number[] | undefined;
  return {
    get program() {
      if (!program) {
        const words: number[] = [];
        emitProgram(ast, words);
        program = Object.freeze(words);
      }
      return program;
    },
    evaluate(z) {
      return math.isFiniteComplex(z) ? evaluate(ast, z) : null;
    },
  };
}
