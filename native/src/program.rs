use crate::complex::{Complex, ZERO, mobius};

// One instruction occupies three f64 words: opcode, real, imaginary.
// Keep in sync with src/expression/program.ts.
pub const MAX_STACK: usize = 256;
const CONST: u8 = 0;
const VARIABLE: u8 = 1;
const NEG: u8 = 2;
const ADD: u8 = 3;
const SUB: u8 = 4;
const MUL: u8 = 5;
const DIV: u8 = 6;
const POW: u8 = 7;
const EXP: u8 = 8;
const LOG: u8 = 9;
const SQRT: u8 = 10;
const SIN: u8 = 11;
const COS: u8 = 12;
const TAN: u8 = 13;
const CONJ: u8 = 14;
const ABS: u8 = 15;
const MOBIUS: u8 = 16;
const STAGE: u8 = 17;

pub struct Program<'a>(&'a [f64]);

impl<'a> Program<'a> {
    pub fn checked(words: &'a [f64]) -> Option<Self> {
        if words.len() % 3 != 0 {
            return None;
        }
        let mut depth = 0;
        for code in words.chunks_exact(3) {
            let opcode = code[0] as u8;
            if f64::from(opcode) != code[0] {
                return None;
            }
            match opcode {
                CONST if !code[1].is_finite() || !code[2].is_finite() => return None,
                CONST | VARIABLE if depth < MAX_STACK => depth += 1,
                NEG | EXP..=ABS if depth >= 1 => {}
                ADD..=POW if depth >= 2 => depth -= 1,
                MOBIUS if depth >= 5 => depth -= 4,
                STAGE if depth == 1 => depth = 0,
                _ => return None,
            }
        }
        (depth == 1).then_some(Self(words))
    }

    pub fn evaluate(&self, mut z: Complex, stack: &mut [Complex; MAX_STACK]) -> Option<Complex> {
        let mut depth = 0;
        for code in self.0.chunks_exact(3) {
            let opcode = code[0] as u8;
            match opcode {
                CONST => {
                    stack[depth] = Complex::new(code[1], code[2]);
                    depth += 1;
                }
                VARIABLE => {
                    stack[depth] = z;
                    depth += 1;
                }
                STAGE => {
                    z = stack[0];
                    depth = 0;
                }
                ADD..=POW => {
                    let rhs = stack[depth - 1];
                    depth -= 1;
                    let lhs = &mut stack[depth - 1];
                    *lhs = match opcode {
                        ADD => lhs.add(rhs),
                        SUB => lhs.sub(rhs),
                        MUL => lhs.mul(rhs),
                        DIV => lhs.div(rhs),
                        _ => lhs.pow(rhs),
                    }?;
                }
                MOBIUS => {
                    depth -= 4;
                    let base = depth - 1;
                    stack[base] = mobius(stack[base], stack[base+1], stack[base+2], stack[base+3], stack[base+4])?;
                }
                _ => {
                    let value = &mut stack[depth - 1];
                    *value = match opcode {
                        NEG => Some(value.neg()),
                        EXP => value.exp(),
                        LOG => value.log(),
                        SQRT => value.sqrt(),
                        SIN => value.sin(),
                        COS => value.cos(),
                        TAN => value.tan(),
                        CONJ => Some(value.conj()),
                        ABS => value.abs(),
                        _ => return None,
                    }?;
                }
            }
        }
        Some(stack[0])
    }
}

pub fn scratch() -> [Complex; MAX_STACK] {
    [ZERO; MAX_STACK]
}
