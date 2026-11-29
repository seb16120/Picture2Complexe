import type { Jacobian2 } from "./jacobian.ts";

export type PixelDemand = Readonly<{
  min: number;
  max: number;
  area: number;
  orientation: -1 | 0 | 1;
}>;

type BinaryParts = { integer: bigint; exponent: number };
type Magnitude = { mantissa: number; exponent: number };

const binary64 = new DataView(new ArrayBuffer(8));
const hiddenBit = 1n << 52n;
const fractionMask = hiddenBit - 1n;

function binaryParts(value: number): BinaryParts {
  binary64.setFloat64(0, value);
  const bits = binary64.getBigUint64(0);
  const biasedExponent = Number((bits >> 52n) & 2047n);
  const significand = (bits & fractionMask) | (biasedExponent === 0 ? 0n : hiddenBit);
  return {
    integer: bits >> 63n ? -significand : significand,
    exponent: biasedExponent === 0 ? -1074 : biasedExponent - 1075,
  };
}

function determinant(a: number, b: number, c: number, d: number): BinaryParts {
  const first = binaryParts(a);
  const second = binaryParts(b);
  const third = binaryParts(c);
  const fourth = binaryParts(d);
  const adExponent = first.exponent + fourth.exponent;
  const bcExponent = second.exponent + third.exponent;
  const exponent = Math.min(adExponent, bcExponent);
  // Subtract the exact binary products to preserve the sign near rank loss.
  const ad = (first.integer * fourth.integer) << BigInt(adExponent - exponent);
  const bc = (second.integer * third.integer) << BigInt(bcExponent - exponent);
  return { integer: ad - bc, exponent };
}

function magnitude({ integer, exponent }: BinaryParts): Magnitude {
  const absolute = integer < 0n ? -integer : integer;
  const length = absolute.toString(2).length;
  const shift = Math.max(0, length - 53);
  const divisor = 1n << BigInt(shift);
  let leading = absolute / divisor;
  const remainder = absolute % divisor;
  if (remainder * 2n > divisor || (remainder * 2n === divisor && (leading & 1n) !== 0n)) {
    leading++;
  }

  return {
    mantissa: Number(leading) / 2 ** (length - shift - 1),
    exponent: exponent + length - 1,
  };
}

function toPositiveNumber(mantissa: number, exponent: number): number {
  while (mantissa >= 2) {
    mantissa /= 2;
    exponent++;
  }
  while (mantissa < 1) {
    mantissa *= 2;
    exponent--;
  }

  if (exponent < -1075) return 0;
  // Apply the final exponent in two stages for subnormals.
  if (exponent < -1022) return (mantissa * 2 ** (exponent + 1022)) * 2 ** -1022;
  return mantissa * 2 ** exponent;
}

// Singular values measure target pixels per source pixel.
export function measurePixelDemand(
  matrix: Jacobian2,
  sourcePixelsPerUnit: number,
  targetPixelsPerUnit: number,
): PixelDemand | null {
  if (matrix == null || !Number.isFinite(sourcePixelsPerUnit) || sourcePixelsPerUnit <= 0
    || !Number.isFinite(targetPixelsPerUnit) || targetPixelsPerUnit <= 0) return null;

  const { xx, xy, yx, yy } = matrix;
  if (![xx, xy, yx, yy].every(Number.isFinite)) return null;
  const largest = Math.max(Math.abs(xx), Math.abs(xy), Math.abs(yx), Math.abs(yy));
  if (largest === 0) return { min: 0, max: 0, area: 0, orientation: 0 };

  const sourceScale = magnitude(binaryParts(sourcePixelsPerUnit));
  const targetScale = magnitude(binaryParts(targetPixelsPerUnit));
  const ratio = targetScale.mantissa / sourceScale.mantissa;
  const ratioExponent = targetScale.exponent - sourceScale.exponent;

  const a = xx / largest;
  const b = xy / largest;
  const c = yx / largest;
  const d = yy / largest;
  const largestMagnitude = magnitude(binaryParts(largest));
  const maxMantissa = largestMagnitude.mantissa *
    (Math.hypot(a + d, c - b) + Math.hypot(a - d, c + b)) / 2;
  const max = toPositiveNumber(maxMantissa * ratio, largestMagnitude.exponent + ratioExponent);
  if (!Number.isFinite(max) || max === 0) return null;

  const det = determinant(xx, xy, yx, yy);
  if (det.integer === 0n) return { min: 0, max, area: 0, orientation: 0 };
  const absoluteDet = magnitude(det);
  const min = toPositiveNumber(absoluteDet.mantissa / maxMantissa * ratio,
    absoluteDet.exponent - largestMagnitude.exponent + ratioExponent);
  const area = toPositiveNumber(absoluteDet.mantissa * ratio * ratio, absoluteDet.exponent + 2 * ratioExponent);
  if (!Number.isFinite(min) || min === 0 || !Number.isFinite(area) || area === 0) return null;

  return { min: Math.min(min, max), max, area, orientation: det.integer < 0n ? -1 : 1 };
}
