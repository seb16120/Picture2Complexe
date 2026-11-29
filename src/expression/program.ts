// Instructions du moteur WebAssembly. Synchroniser avec native/src/program.rs.
// Chaque instruction contient l’opcode, puis les composantes éventuelles.
export const instruction = Object.freeze({
  constant: 0, variable: 1, negate: 2, add: 3, subtract: 4, multiply: 5,
  divide: 6, power: 7, exp: 8, log: 9, sqrt: 10, sin: 11, cos: 12, tan: 13,
  conjugate: 14, abs: 15, mobius: 16, stage: 17,
});

export function emit(program: number[], opcode: number, re = 0, im = 0): void {
  program.push(opcode, re, im);
}
