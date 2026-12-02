const maxDimension = 8192;
const maxPixels = maxDimension * 4320;
const ratios = new Map([
  ["square", [1, 1]],
  ["wide", [16, 9]],
  ["portrait", [9, 16]],
]);

export function exportSize(source, format, customWidth, customHeight) {
  if (format === "original") return { width: source.width, height: source.height };

  let width = customWidth;
  let height = customHeight;
  if (format !== "custom") {
    const ratio = ratios.get(format);
    if (!ratio) return null;
    const [horizontal, vertical] = ratio;
    const longSide = Math.max(horizontal, vertical);
    const units = Math.max(1, Math.min(
      Math.round(Math.max(source.width, source.height) / longSide),
      Math.floor(maxDimension / longSide),
      Math.floor(Math.sqrt(maxPixels / (horizontal * vertical))),
    ));
    width = horizontal * units;
    height = vertical * units;
  }
  if (!Number.isSafeInteger(width) || width < 1 || width > maxDimension
    || !Number.isSafeInteger(height) || height < 1 || height > maxDimension
    || width * height > maxPixels) return null;

  return { width, height };
}

export function fitTransformBounds(size, bounds) {
  if (!bounds) return null;
  const { left, top, right, bottom } = bounds;
  const spanX = right - left;
  const spanY = bottom - top;
  if (!Number.isFinite(spanX) || !Number.isFinite(spanY) || spanX < 0 || spanY < 0) return null;

  const scale = Math.min(1, size.width / spanX, size.height / spanY);
  const offsetX = (size.width - 1) / 2 - (left + spanX / 2) * scale;
  const offsetY = (size.height - 1) / 2 - (top + spanY / 2) * scale;
  if (!(scale > 0) || !Number.isFinite(offsetX) || !Number.isFinite(offsetY)) return null;
  return { ...size, scale, offsetX, offsetY };
}

export function meshBounds(triangles) {
  if (!triangles.length) return null;
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (let index = 2; index < triangles.length; index += 4) {
    left = Math.min(left, triangles[index]);
    top = Math.min(top, triangles[index + 1]);
    right = Math.max(right, triangles[index]);
    bottom = Math.max(bottom, triangles[index + 1]);
  }
  return { left, top, right, bottom };
}

export function meshForFrame(triangles, source, frame) {
  const horizontal = source.width / frame.width;
  const vertical = source.height / frame.height;
  const output = triangles.slice();
  for (let index = 2; index < output.length; index += 4) {
    const x = output[index] * frame.scale + frame.offsetX;
    const y = output[index + 1] * frame.scale + frame.offsetY;
    // Rust converts full source-sized pixel coordinates to the chosen output dimensions.
    output[index] = (x + 0.5) * horizontal - 0.5;
    output[index + 1] = (y + 0.5) * vertical - 0.5;
  }
  return output;
}

export function centerVisiblePixels({ data, width, height }) {
  let left = width;
  let right = -1;
  let top = height;
  let bottom = -1;
  for (let y = 0; y < height; y++) {
    const row = 4 * y * width;
    for (let x = 0; x < width; x++) {
      if (!data[row + 4 * x + 3]) continue;
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = y;
    }
  }
  if (right < left) return null;
  return {
    x: Math.round((width - 1 - left - right) / 2),
    y: Math.round((height - 1 - top - bottom) / 2),
  };
}
