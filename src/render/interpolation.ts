import type { PixelImage } from "./direct.ts";

export type InterpolationMethod = "nearest" | "bilinear" | "bicubic" | "lanczos";

const linearChannel = new Float64Array(256);
for (let value = 0; value < linearChannel.length; value++) {
  const srgb = value / 255;
  linearChannel[value] = srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
}

function srgbByte(value: number): number {
  const linear = Math.max(0, Math.min(1, value));
  return 255 * (linear <= 0.0031308 ? 12.92 * linear : 1.055 * linear ** (1 / 2.4) - 0.055);
}

function triangle(distance: number): number {
  return Math.max(0, 1 - distance);
}

function catmullRom(distance: number): number {
  if (distance < 1) return ((1.5 * distance - 2.5) * distance) * distance + 1;
  if (distance < 2) return ((-0.5 * distance + 2.5) * distance - 4) * distance + 2;
  return 0;
}

function lanczos3(distance: number): number {
  if (distance === 0) return 1;
  if (distance >= 3 || Number.isInteger(distance)) return 0;
  const angle = Math.PI * distance;
  return (Math.sin(angle) / angle) * (Math.sin(angle / 3) / (angle / 3));
}

const areaKernel = {
  radius: 1.5,
  // Intersection d'un pixel source de largeur 1 et d'une boîte de largeur 2.
  weight: (distance: number) => Math.max(0, Math.min(1, 1.5 - distance)),
};

const kernels = {
  bilinear: { radius: 1, weight: triangle },
  bicubic: { radius: 2, weight: catmullRom },
  lanczos: { radius: 3, weight: lanczos3 },
};

function transparent(target: Uint8ClampedArray, offset: number): void {
  target[offset] = 0;
  target[offset + 1] = 0;
  target[offset + 2] = 0;
  target[offset + 3] = 0;
}

export function createPixelSampler(source: PixelImage, method: InterpolationMethod, footprint: 1 | 2 = 1):
  (x: number, y: number, target: Uint8ClampedArray, offset: number) => boolean {
  const { width, height, data } = source;
  const widened = footprint === 2;
  const kernel = method === "nearest" ? (widened ? areaKernel : null) : kernels[method];
  // En réduction ×2, intégrer une boîte ou élargir le noyau pour lisser les hautes fréquences.
  const kernelScale = method === "nearest" ? 1 : footprint;
  const radius = kernel ? Math.ceil(kernel.radius * kernelScale) : 0;
  const span = 2 * radius;
  const horizontal = new Float64Array(span);
  const vertical = new Float64Array(span);

  return (x, y, target, offset) => {
    const inside = widened
      ? x > -1.5 && x < width + 0.5 && y > -1.5 && y < height + 0.5
      : x >= -0.5 && x < width - 0.5 && y >= -0.5 && y < height - 0.5;
    if (!inside) {
      transparent(target, offset);
      return false;
    }

    if (kernel === null || (!widened && Number.isInteger(x) && Number.isInteger(y))) {
      const index = (Math.round(y) * width + Math.round(x)) * 4;
      if (data[index + 3] === 0) {
        transparent(target, offset);
      } else {
        target[offset] = data[index];
        target[offset + 1] = data[index + 1];
        target[offset + 2] = data[index + 2];
        target[offset + 3] = data[index + 3];
      }
      return true;
    }

    const startX = Math.floor(x) + 1 - radius;
    const startY = Math.floor(y) + 1 - radius;
    let sumX = 0;
    let sumY = 0;
    for (let tap = 0; tap < span; tap++) {
      horizontal[tap] = kernel.weight(Math.abs(x - (startX + tap)) / kernelScale);
      vertical[tap] = kernel.weight(Math.abs(y - (startY + tap)) / kernelScale);
      sumX += horizontal[tap];
      sumY += vertical[tap];
    }

    let alpha = 0;
    let red = 0;
    let green = 0;
    let blue = 0;
    // Taps outside the image count toward the kernel norm, with zero RGBA.
    for (let row = Math.max(0, -startY); row < Math.min(span, height - startY); row++) {
      if (vertical[row] === 0) continue;
      for (let column = Math.max(0, -startX); column < Math.min(span, width - startX); column++) {
        const index = ((startY + row) * width + startX + column) * 4;
        const coverage = data[index + 3] * horizontal[column] * vertical[row];
        if (coverage === 0) continue;
        alpha += coverage;
        red += linearChannel[data[index]] * coverage;
        green += linearChannel[data[index + 1]] * coverage;
        blue += linearChannel[data[index + 2]] * coverage;
      }
    }

    target[offset + 3] = alpha / (sumX * sumY);
    if (target[offset + 3] === 0) {
      transparent(target, offset);
    } else {
      // Unpremultiply before clipping, so an overshoot in coverage cannot tint the color.
      target[offset] = srgbByte(red / alpha);
      target[offset + 1] = srgbByte(green / alpha);
      target[offset + 2] = srgbByte(blue / alpha);
    }
    return true;
  };
}
