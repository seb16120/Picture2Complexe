export type Complex = Readonly<{ re: number; im: number }>;
export type ComplexValue = Complex | null;

export function complex(re: number, im = 0): Complex {
  return { re, im };
}

export function isFiniteComplex(value: Complex): boolean {
  return Number.isFinite(value.re) && Number.isFinite(value.im);
}

function finite(re: number, im = 0): ComplexValue {
  const value = complex(re, im);
  return isFiniteComplex(value) ? value : null;
}

function isZero(value: Complex): boolean {
  return value.re === 0 && value.im === 0;
}

export function negate(value: Complex): Complex {
  return complex(-value.re, -value.im);
}

export function conjugate(value: Complex): Complex {
  return complex(value.re, -value.im);
}

export function add(left: Complex, right: Complex): ComplexValue {
  return finite(left.re + right.re, left.im + right.im);
}

export function subtract(left: Complex, right: Complex): ComplexValue {
  return finite(left.re - right.re, left.im - right.im);
}

export function multiply(left: Complex, right: Complex): ComplexValue {
  return finite(
    left.re * right.re - left.im * right.im,
    left.re * right.im + left.im * right.re,
  );
}

export function divide(numerator: Complex, denominator: Complex): ComplexValue {
  const scale = Math.max(Math.abs(denominator.re), Math.abs(denominator.im));
  if (scale === 0) return null;

  // Scale the denominator before squaring so large and subnormal values work.
  const re = denominator.re / scale;
  const im = denominator.im / scale;
  const norm = re * re + im * im;
  const realWeight = re / norm;
  const imagWeight = im / norm;
  const scaledRe = numerator.re / scale;
  const scaledIm = numerator.im / scale;
  if (Number.isFinite(scaledRe) && Number.isFinite(scaledIm)) {
    return finite(
      scaledRe * realWeight + scaledIm * imagWeight,
      scaledIm * realWeight - scaledRe * imagWeight,
    );
  }

  return finite(
    (numerator.re * realWeight + numerator.im * imagWeight) / scale,
    (numerator.im * realWeight - numerator.re * imagWeight) / scale,
  );
}

export function inverse(value: Complex): ComplexValue {
  return divide(complex(1), value);
}

export function exp(value: Complex): ComplexValue {
  const radius = Math.exp(value.re);
  if (Number.isFinite(radius)) {
    return finite(radius * Math.cos(value.im), radius * Math.sin(value.im));
  }

  // A component may still be representable when the magnitude overflows.
  const cos = Math.cos(value.im);
  const sin = Math.sin(value.im);
  return finite(
    Math.sign(cos) * Math.exp(value.re + Math.log(Math.abs(cos))),
    Math.sign(sin) * Math.exp(value.re + Math.log(Math.abs(sin))),
  );
}

export function log(value: Complex): ComplexValue {
  const re = Math.abs(value.re);
  const im = Math.abs(value.im);
  const scale = Math.max(re, im);
  if (scale === 0) return null;

  const ratio = Math.min(re, im) / scale;
  const logRadius = Math.log(scale) + Math.log1p(ratio * ratio) / 2;
  const angle = value.im === 0 && value.re < 0
    ? Math.PI
    : Math.atan2(value.im, value.re);
  return finite(logRadius, angle);
}

export function sqrt(value: Complex): ComplexValue {
  const scale = Math.max(Math.abs(value.re), Math.abs(value.im));
  if (scale === 0) return complex(0);

  const re = value.re / scale;
  const im = value.im / scale;
  const component = Math.sqrt(scale) * Math.sqrt((Math.hypot(re, im) + Math.abs(re)) / 2);
  if (value.re >= 0) return finite(component, value.im / (2 * component));

  // Both signed zeroes select the upper boundary of the cut.
  return finite(Math.abs(value.im) / (2 * component), value.im < 0 ? -component : component);
}

export function sin(value: Complex): ComplexValue {
  return finite(
    Math.sin(value.re) * Math.cosh(value.im),
    Math.cos(value.re) * Math.sinh(value.im),
  );
}

export function cos(value: Complex): ComplexValue {
  return finite(
    Math.cos(value.re) * Math.cosh(value.im),
    -Math.sin(value.re) * Math.sinh(value.im),
  );
}

export function tan(value: Complex): ComplexValue {
  const imaginaryMagnitude = Math.abs(value.im);
  const realMagnitude = Math.abs(value.re);
  const halfTurns = Math.round(realMagnitude / (Math.PI / 2));
  const atPoleAngle = Number.isSafeInteger(halfTurns)
    && halfTurns % 2 === 1
    && realMagnitude === halfTurns * (Math.PI / 2);
  if (imaginaryMagnitude <= 1) {
    const sinReal = Math.sin(value.re);
    const cosReal = atPoleAngle ? 0 : Math.cos(value.re);
    const cosh = Math.cosh(value.im);
    const sinh = Math.sinh(value.im);
    return divide(complex(sinReal * cosh, cosReal * sinh), complex(cosReal * cosh, -sinReal * sinh));
  }

  // Use the scaled double-angle formula when sinh and cosh can overflow.
  const t = Math.exp(-2 * imaginaryMagnitude);
  const sinReal = Math.sin(value.re);
  const cosReal = atPoleAngle ? 0 : Math.cos(value.re);
  const denominator = 1 + 2 * t * (cosReal * cosReal - sinReal * sinReal) + t * t;
  return finite(4 * t * sinReal * cosReal / denominator, Math.sign(value.im) * (1 - t * t) / denominator);
}

function integerPower(base: Complex, exponent: number): ComplexValue {
  let factor = exponent < 0 ? inverse(base) : base;
  let remaining = Math.abs(exponent);
  let product = complex(1);
  while (remaining > 0 && factor !== null) {
    if (remaining % 2 === 1) {
      const result = multiply(product, factor);
      if (result === null) return null;
      product = result;
    }
    remaining = Math.floor(remaining / 2);
    if (remaining > 0) factor = multiply(factor, factor);
  }
  return factor === null ? null : product;
}

export function power(base: Complex, exponent: Complex): ComplexValue {
  if (isZero(base)) return exponent.im === 0 && exponent.re > 0 ? complex(0) : null;
  if (exponent.im === 0 && Number.isSafeInteger(exponent.re)) {
    return integerPower(base, exponent.re);
  }
  if (base.im === 0 && base.re > 0 && exponent.im === 0) {
    return finite(Math.pow(base.re, exponent.re));
  }

  const logarithm = log(base);
  const product = logarithm === null ? null : multiply(exponent, logarithm);
  return product === null ? null : exp(product);
}

export function modulus(value: Complex): ComplexValue {
  return finite(Math.hypot(value.re, value.im));
}

function componentScale(left: Complex, right: Complex): number {
  return Math.max(Math.abs(left.re), Math.abs(left.im), Math.abs(right.re), Math.abs(right.im));
}

function scaleDown(value: Complex, scale: number): Complex {
  return complex(value.re / scale, value.im / scale);
}

function linear(a: Complex, z: Complex, b: Complex): ComplexValue {
  const product = multiply(a, z);
  return product === null ? null : add(product, b);
}

function hasMobiusDeterminant(
  a: Complex, b: Complex, c: Complex, d: Complex, numeratorScale: number, denominatorScale: number,
): boolean {
  if (numeratorScale === 0 || denominatorScale === 0) return false;

  // Normalize each row before checking the determinant. The original rows
  // still determine the transform, including their relative scale.
  const ad = multiply(scaleDown(a, numeratorScale), scaleDown(d, denominatorScale));
  const bc = multiply(scaleDown(b, numeratorScale), scaleDown(c, denominatorScale));
  return ad !== null && bc !== null && (ad.re !== bc.re || ad.im !== bc.im);
}

export function compileMobius(a: Complex, b: Complex, c: Complex, d: Complex): ((z: Complex) => ComplexValue) | null {
  const numeratorScale = componentScale(a, b);
  const denominatorScale = componentScale(c, d);
  if (!hasMobiusDeterminant(a, b, c, d, numeratorScale, denominatorScale)) return null;
  return (z) => evaluateMobius(z, a, b, c, d, numeratorScale, denominatorScale);
}

export function mobius(z: Complex, a: Complex, b: Complex, c: Complex, d: Complex): ComplexValue {
  const numeratorScale = componentScale(a, b);
  const denominatorScale = componentScale(c, d);
  if (!hasMobiusDeterminant(a, b, c, d, numeratorScale, denominatorScale)) return null;
  return evaluateMobius(z, a, b, c, d, numeratorScale, denominatorScale);
}

function evaluateMobius(
  z: Complex, a: Complex, b: Complex, c: Complex, d: Complex, numeratorScale: number, denominatorScale: number,
): ComplexValue {

  const numerator = linear(a, z, b);
  const denominator = linear(c, z, d);
  if (numerator !== null && denominator !== null) return divide(numerator, denominator);

  // A common factor cancels in the quotient and can avoid overflowing a row.
  const coefficientScale = Math.max(numeratorScale, denominatorScale);
  const inputScale = Math.max(1, Math.abs(z.re), Math.abs(z.im));
  const scaledZ = scaleDown(z, inputScale);
  const scaledNumerator = linear(
    scaleDown(a, coefficientScale), scaledZ, scaleDown(scaleDown(b, coefficientScale), inputScale),
  );
  const scaledDenominator = linear(
    scaleDown(c, coefficientScale), scaledZ, scaleDown(scaleDown(d, coefficientScale), inputScale),
  );
  if (scaledNumerator === null || scaledDenominator === null) return null;
  return divide(scaledNumerator, scaledDenominator);
}
