export class ExpressionSyntaxError extends SyntaxError {
  readonly offset: number;

  constructor(message: string, offset: number) {
    super(`${message} (position ${offset + 1})`);
    this.name = "ExpressionSyntaxError";
    this.offset = offset;
  }
}

type Symbol = "+" | "-" | "*" | "/" | "^" | "(" | ")" | ",";
export type Token =
  | { kind: "number"; value: number; offset: number }
  | { kind: "name"; value: string; offset: number }
  | { kind: Symbol | "end"; offset: number };

const MAX_LENGTH = 2048;
const MAX_TOKENS = 256;
const symbols: ReadonlySet<string> = new Set(["+", "-", "*", "/", "^", "(", ")", ","]);

export function tokenize(source: string): Token[] {
  if (source.length > MAX_LENGTH) {
    throw new ExpressionSyntaxError("Expression trop longue", MAX_LENGTH);
  }

  const spaces = /\s+/y;
  const number = /(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?/y;
  const identifier = /[A-Za-z_][A-Za-z_0-9]*/y;
  const tokens: Token[] = [];
  let offset = 0;
  while (offset < source.length) {
    spaces.lastIndex = offset;
    if (spaces.test(source)) {
      offset = spaces.lastIndex;
      continue;
    }
    if (tokens.length === MAX_TOKENS) {
      throw new ExpressionSyntaxError("Trop d’éléments dans l’expression", offset);
    }

    number.lastIndex = offset;
    const numericMatch = number.exec(source);
    if (numericMatch !== null) {
      const value = Number(numericMatch[0]);
      if (!Number.isFinite(value)) {
        throw new ExpressionSyntaxError("Nombre hors plage", offset);
      }
      tokens.push({ kind: "number", value, offset });
      offset = number.lastIndex;
      continue;
    }

    identifier.lastIndex = offset;
    const name = identifier.exec(source);
    if (name !== null) {
      tokens.push({ kind: "name", value: name[0], offset });
      offset = identifier.lastIndex;
      continue;
    }

    const symbol = source.charAt(offset);
    if (!symbols.has(symbol)) throw new ExpressionSyntaxError("Caractère inattendu", offset);
    tokens.push({ kind: symbol as Symbol, offset });
    offset += 1;
  }

  tokens.push({ kind: "end", offset });
  return tokens;
}
