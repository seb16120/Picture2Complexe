import type { CompiledExpression } from "../expression/index.ts";
import { isFiniteComplex } from "./complex.ts";
import type { Complex } from "./complex.ts";

/** Rows are output axes and columns are input axes, all in complex coordinates. */
export type Jacobian2 = Readonly<{ xx: number; xy: number; yx: number; yy: number }>;

type Axis = keyof Complex;

type AxisProbe = Readonly<{
  forward: Complex;
  backward: Complex;
  forwardStep: number;
  backwardStep: number;
}>;

const maxRefinements = 5;

function probe(transform: CompiledExpression, z: Complex, axis: Axis, step: number): AxisProbe | null {
  const forwardCoordinate = z[axis] + step;
  const backwardCoordinate = z[axis] - step;
  const forwardStep = forwardCoordinate - z[axis];
  const backwardStep = z[axis] - backwardCoordinate;
  // Keep real, near-symmetric probe spacing even when the requested step approaches an ulp.
  if (!Number.isFinite(forwardCoordinate) || !Number.isFinite(backwardCoordinate)
    || forwardStep <= 0 || backwardStep <= 0
    || Math.abs(forwardStep - step) > step * 0.01 || Math.abs(backwardStep - step) > step * 0.01) {
    return null;
  }

  const forward = transform.evaluate({ ...z, [axis]: forwardCoordinate });
  const backward = transform.evaluate({ ...z, [axis]: backwardCoordinate });
  if (forward === null || backward === null || !isFiniteComplex(forward) || !isFiniteComplex(backward)) return null;
  return { forward, backward, forwardStep, backwardStep };
}

function estimateComponent(value: Complex, coarse: AxisProbe, fine: AxisProbe, axis: Axis): number | null {
  const center = value[axis];
  const coarseForward = (coarse.forward[axis] - center) / coarse.forwardStep;
  const coarseBackward = (center - coarse.backward[axis]) / coarse.backwardStep;
  const fineForward = (fine.forward[axis] - center) / fine.forwardStep;
  const fineBackward = (center - fine.backward[axis]) / fine.backwardStep;
  const coarseWeight = coarse.backwardStep / (coarse.forwardStep + coarse.backwardStep);
  const fineWeight = fine.backwardStep / (fine.forwardStep + fine.backwardStep);
  const coarseCentered = coarseForward * coarseWeight + coarseBackward * (1 - coarseWeight);
  const fineCentered = fineForward * fineWeight + fineBackward * (1 - fineWeight);

  // The one-sided correction cancels the first-order curvature term on each side.
  const correctedForward = fineForward + (fineForward - coarseForward)
    * (fine.forwardStep / (coarse.forwardStep - fine.forwardStep));
  const correctedBackward = fineBackward + (fineBackward - coarseBackward)
    * (fine.backwardStep / (coarse.backwardStep - fine.backwardStep));
  const squaredStepRatio = (coarse.forwardStep / fine.forwardStep) * (coarse.backwardStep / fine.backwardStep);
  const estimate = fineCentered + (fineCentered - coarseCentered) / (squaredStepRatio - 1);
  if (!Number.isFinite(estimate) || !Number.isFinite(correctedForward) || !Number.isFinite(correctedBackward)) {
    return null;
  }

  const outputScale = Math.max(
    Math.abs(center), Math.abs(coarse.forward[axis]), Math.abs(coarse.backward[axis]),
    Math.abs(fine.forward[axis]), Math.abs(fine.backward[axis]),
  );
  const noise = (16 * Number.EPSILON * outputScale) / Math.min(fine.forwardStep, fine.backwardStep);
  const slopeScale = Math.max(
    Math.abs(coarseForward), Math.abs(coarseBackward), Math.abs(fineForward), Math.abs(fineBackward),
  );
  const convergence = Math.max(1e-6, 1e-3 * Math.max(Math.abs(fineCentered), Math.abs(estimate)));
  if (noise > 1e-6 * Math.max(1, slopeScale) || Math.abs(fineCentered - coarseCentered) > convergence + noise) {
    return null;
  }

  const correctedGap = Math.abs(correctedForward - correctedBackward);
  if (correctedGap > 0.005 * slopeScale + 4 * noise) {
    const coarseGap = Math.abs(coarseForward - coarseBackward);
    const fineGap = Math.abs(fineForward - fineBackward);
    // Smooth stationary points can have tiny opposite slopes. A genuine kink persists as the step shrinks.
    if (fineGap > 0.75 * coarseGap + 4 * noise || correctedGap > convergence + 4 * noise) return null;
  }

  return estimate;
}

function estimateColumn(
  transform: CompiledExpression, z: Complex, value: Complex, axis: Axis, firstStep: number,
): Complex | null {
  let step = firstStep;
  let coarse = probe(transform, z, axis, step);
  for (let refinement = 0; refinement < maxRefinements; refinement += 1) {
    step /= 2;
    const fine = probe(transform, z, axis, step);
    if (coarse !== null && fine !== null) {
      const re = estimateComponent(value, coarse, fine, "re");
      const im = estimateComponent(value, coarse, fine, "im");
      if (re !== null && im !== null) return { re, im };
    }
    coarse = fine;
  }
  return null;
}

/**
 * Estimates the real Jacobian from two finite-difference scales with steps below one source pixel.
 * Unstable, discontinuous or poorly resolved samples return null. The finite probes cannot
 * certify differentiability or detect every singularity.
 */
export function estimateJacobian(
  transform: CompiledExpression, z: Complex, sourcePixelsPerUnit: number,
): Jacobian2 | null {
  if (!(sourcePixelsPerUnit > 0) || !Number.isFinite(sourcePixelsPerUnit) || !isFiniteComplex(z)) return null;
  const value = transform.evaluate(z);
  if (value === null || !isFiniteComplex(value)) return null;

  const coordinateScale = Math.max(1, Math.abs(z.re), Math.abs(z.im));
  const firstStep = Math.min(0.25 / sourcePixelsPerUnit, 1e-4 * coordinateScale);
  const real = estimateColumn(transform, z, value, "re", firstStep);
  if (real === null) return null;
  const imaginary = estimateColumn(transform, z, value, "im", firstStep);
  if (imaginary === null) return null;

  return { xx: real.re, xy: imaginary.re, yx: real.im, yy: imaginary.im };
}
