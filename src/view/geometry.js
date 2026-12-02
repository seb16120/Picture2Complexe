export const initialView = Object.freeze({ zoom: 1, x: 0.5, y: 0.5 });
export const zoomStep = 1.25;
export const minZoom = 0.01;
export const rasterZoomLimit = 8;
export const vectorZoomLimit = 1000;

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

export function fitImage(viewportWidth, viewportHeight, imageWidth, imageHeight) {
  const scale = Math.min(viewportWidth / imageWidth, viewportHeight / imageHeight);
  return { width: imageWidth * scale, height: imageHeight * scale, viewportWidth, viewportHeight };
}

export function constrainView(view, frames) {
  let minX = 0;
  let minY = 0;
  for (const frame of frames) {
    minX = Math.max(minX, Math.min(0.5, frame.viewportWidth / (2 * frame.width * view.zoom)));
    minY = Math.max(minY, Math.min(0.5, frame.viewportHeight / (2 * frame.height * view.zoom)));
  }
  return { zoom: view.zoom, x: clamp(view.x, minX, 1 - minX), y: clamp(view.y, minY, 1 - minY) };
}

export function moveView(view, frame, from, to, factor = 1, maxZoom = rasterZoomLimit) {
  const zoom = clamp(view.zoom * factor, minZoom, maxZoom);

  // Keep the image coordinates under the starting point at the ending point.
  return {
    zoom,
    x: view.x + (from.x - frame.viewportWidth / 2) / (frame.width * view.zoom)
      - (to.x - frame.viewportWidth / 2) / (frame.width * zoom),
    y: view.y + (from.y - frame.viewportHeight / 2) / (frame.height * view.zoom)
      - (to.y - frame.viewportHeight / 2) / (frame.height * zoom),
  };
}

export function visibleImage(view, frame, size, showOutsideFrame = false) {
  const offset = imageOffset(view, frame);
  const scaleX = size.width / (frame.width * view.zoom);
  const scaleY = size.height / (frame.height * view.zoom);
  const x = showOutsideFrame ? 0 : Math.max(0, offset.x);
  const y = showOutsideFrame ? 0 : Math.max(0, offset.y);
  const width = showOutsideFrame ? frame.viewportWidth : Math.min(frame.viewportWidth - x, frame.width * view.zoom + offset.x - x);
  const height = showOutsideFrame ? frame.viewportHeight : Math.min(frame.viewportHeight - y, frame.height * view.zoom + offset.y - y);
  return {
    x, y, width, height,
    box: [(x - offset.x) * scaleX, (y - offset.y) * scaleY, width * scaleX, height * scaleY],
  };
}

export function imageOffset(view, frame) {
  return {
    x: frame.viewportWidth / 2 - view.x * frame.width * view.zoom,
    y: frame.viewportHeight / 2 - view.y * frame.height * view.zoom,
  };
}
