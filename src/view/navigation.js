import { decodeSvgMarkup } from "../svg-import.js";
import {
  constrainView, fitImage, imageOffset, initialView, moveView,
  rasterZoomLimit, vectorZoomLimit, visibleImage, zoomStep,
} from "./geometry.js";

const zoomFormat = new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 2 });

function viewportCenter(frame) {
  return { x: frame.viewportWidth / 2, y: frame.viewportHeight / 2 };
}

function gesture(pointers, rect) {
  const [first, second] = pointers.values();
  if (!second) return { anchor: { x: first.clientX - rect.left, y: first.clientY - rect.top }, span: 1 };

  return {
    anchor: {
      x: (first.clientX + second.clientX) / 2 - rect.left,
      y: (first.clientY + second.clientY) / 2 - rect.top,
    },
    span: Math.max(8, Math.hypot(first.clientX - second.clientX, first.clientY - second.clientY)),
  };
}

function queueVectorPaint(pane, view, frame) {
  const vector = pane.vector;
  const showOutsideFrame = vector.allowOverflow && view.zoom < 1;
  const region = visibleImage(view, frame, vector, showOutsideFrame);
  const pixelRatio = window.devicePixelRatio || 1;
  const width = Math.max(1, Math.round(region.width * pixelRatio));
  const height = Math.max(1, Math.round(region.height * pixelRatio));
  const signature = [region.x, region.y, region.width, region.height, ...region.box, width, height].join(" ");
  if (pane.vectorSignature === signature) return;
  pane.vectorSignature = signature;
  pane.vectorRequest = { vector, region, width, height, showOutsideFrame };
  scheduleVectorPaint(pane);
}

function scheduleVectorPaint(pane) {
  if (pane.painting || !pane.vectorRequest) return;
  pane.painting = true;
  requestAnimationFrame(async () => {
    const request = pane.vectorRequest;
    pane.vectorRequest = null;
    try {
      if (!request) return;
      const { vector, region, width, height, showOutsideFrame } = request;
      const inner = showOutsideFrame ? vector.markup.replace("<svg ", '<svg overflow="visible" ') : vector.markup;
      const markup = '<svg xmlns="http://www.w3.org/2000/svg" width="' + width + '" height="' + height
        + '" viewBox="' + region.box.join(" ") + '" preserveAspectRatio="none">' + inner + "</svg>";
      const decoded = await decodeSvgMarkup(markup, width, height);
      try {
        const { canvas } = pane;
        if (pane.vector !== vector || canvas.hidden) return;
        if (canvas.width !== width) canvas.width = width;
        if (canvas.height !== height) canvas.height = height;
        const context = canvas.getContext("2d");
        context.clearRect(0, 0, width, height);
        context.drawImage(decoded.image, 0, 0, width, height);
        canvas.style.width = region.width + "px";
        canvas.style.height = region.height + "px";
        canvas.style.transform = "translate(" + region.x + "px, " + region.y + "px)";
        vector.onPaint?.(region.box);
      } finally {
        decoded.close();
      }
    } catch (error) {
      // Keep the last frame when a single viewport decode fails.
      if (request?.vector === pane.vector && !pane.canvas.hidden) pane.vector?.onPaint?.(null, error);
      if (!pane.vectorRequest) pane.vectorSignature = null;
    } finally {
      pane.painting = false;
      scheduleVectorPaint(pane);
    }
  });
}

export function createNavigation(previews, sync) {
  const panes = [...previews.querySelectorAll("figure")].map((figure) => ({
    viewport: figure.querySelector(".preview"),
    canvas: figure.querySelector("canvas"),
    zoomLabel: figure.querySelector(".view-zoom"),
    buttons: [...figure.querySelectorAll("[data-view-action]")],
    pointers: new Map(),
    pinch: null,
    view: initialView,
    frame: null,
    vector: null,
    rasterSize: null,
    vectorRequest: null,
    vectorSignature: null,
    painting: false,
  }));
  let lastPane = panes[0];
  let previousSourceView = null;
  let previousLastPane = null;

  function paintCanvas(pane, view, frame) {
    if (pane.vector) {
      queueVectorPaint(pane, view, frame);
      return;
    }
    const { x, y } = imageOffset(view, frame);
    pane.canvas.style.width = frame.width + "px";
    pane.canvas.style.height = frame.height + "px";
    pane.canvas.style.transform = "translate(" + x + "px, " + y + "px) scale(" + view.zoom + ")";
  }

  function paint(pane) {
    if (!pane.frame) return;

    paintCanvas(pane, pane.view, pane.frame);
    pane.zoomLabel.textContent = "×" + zoomFormat.format(pane.view.zoom);

    if (previousSourceView !== null && pane === panes[0]) {
      const result = panes[1];
      const size = result.vector ?? result.rasterSize ?? result.canvas;
      const frame = fitImage(pane.frame.viewportWidth, pane.frame.viewportHeight, size.width, size.height);
      paintCanvas(result, pane.view, frame);
    }
  }

  function maxZoom(pane) {
    const visible = sync.checked ? panes.filter((candidate) => candidate.frame) : [pane];
    return visible.every((candidate) => candidate.vector) ? vectorZoomLimit : rasterZoomLimit;
  }

  function move(pane, view, from, to, factor) {
    return moveView(view, pane.frame, from, to, factor, maxZoom(pane));
  }

  function rebasePinch(pane) {
    pane.pinch = pane.frame && pane.pointers.size === 2
      ? { ...gesture(pane.pointers, pane.viewport.getBoundingClientRect()), view: pane.view }
      : null;
  }

  function setShared(view, activePinch) {
    const frames = panes.flatMap((pane) => pane.frame ? [pane.frame] : []);
    const shared = constrainView(view, frames);
    for (const pane of panes) {
      pane.view = shared;
      paint(pane);
      if (pane !== activePinch) rebasePinch(pane);
    }
  }

  function update(pane, view, pinching = false) {
    lastPane = pane;
    if (sync.checked) {
      setShared(view, pinching ? pane : null);
    } else {
      pane.view = constrainView(view, [pane.frame]);
      paint(pane);
      if (!pinching) rebasePinch(pane);
    }
  }

  function measure() {
    for (const pane of panes) {
      const { width, height } = pane.viewport.getBoundingClientRect();
      const available = !pane.canvas.hidden && width > 0 && height > 0;
      const size = pane.vector ?? pane.rasterSize ?? pane.canvas;
      pane.frame = available ? fitImage(width, height, size.width, size.height) : null;
      pane.viewport.tabIndex = available ? 0 : -1;
      pane.viewport.classList.toggle("navigable", available);
      for (const button of pane.buttons) button.disabled = !available;

      if (!available) {
        pane.pointers.clear();
        pane.viewport.classList.remove("dragging");
        pane.zoomLabel.textContent = "";
      }
    }

    sync.disabled = !panes.some((pane) => pane.frame);
    if (sync.checked) {
      setShared(lastPane.view);
    } else {
      for (const pane of panes) {
        if (pane.frame) pane.view = constrainView(pane.view, [pane.frame]);
        paint(pane);
        rebasePinch(pane);
      }
    }
  }

  function zoomBy(pane, factor) {
    const center = viewportCenter(pane.frame);
    update(pane, move(pane, pane.view, center, center, factor));
  }

  for (const pane of panes) {
    const { viewport, pointers } = pane;

    viewport.addEventListener("wheel", (event) => {
      if (!pane.frame || event.deltaY === 0) return;
      event.preventDefault();
      const { left, top } = viewport.getBoundingClientRect();
      const anchor = { x: event.clientX - left, y: event.clientY - top };
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? pane.frame.viewportHeight : 1;
      const factor = Math.exp(-event.deltaY * unit / 400);
      update(pane, move(pane, pane.view, anchor, anchor, factor));
    }, { passive: false });

    viewport.addEventListener("pointerdown", (event) => {
      if (!pane.frame || event.button !== 0 || pointers.size === 2) return;
      if (pointers.size && (event.pointerType !== "touch" || pointers.values().next().value.pointerType !== "touch")) return;
      viewport.setPointerCapture(event.pointerId);
      pointers.set(event.pointerId, event);
      rebasePinch(pane);
      viewport.classList.add("dragging");
    });

    viewport.addEventListener("pointermove", (event) => {
      if (!pane.frame || !pointers.has(event.pointerId)) return;
      const rect = viewport.getBoundingClientRect();
      const start = pane.pinch ?? { ...gesture(pointers, rect), view: pane.view };
      pointers.set(event.pointerId, event);
      const end = gesture(pointers, rect);

      // Pointer events for the two fingers may arrive separately at a zoom limit.
      update(pane, move(pane, start.view, start.anchor, end.anchor, end.span / start.span), pane.pinch !== null);
    });

    function endGesture(event) {
      if (!pointers.delete(event.pointerId)) return;
      rebasePinch(pane);
      if (!pointers.size) viewport.classList.remove("dragging");
    }

    viewport.addEventListener("pointerup", endGesture);
    viewport.addEventListener("pointercancel", endGesture);
    viewport.addEventListener("lostpointercapture", endGesture);

    viewport.addEventListener("keydown", (event) => {
      if (!pane.frame || event.altKey || event.ctrlKey || event.metaKey) return;
      const offsets = {
        ArrowUp: { x: 0, y: -32 },
        ArrowDown: { x: 0, y: 32 },
        ArrowLeft: { x: -32, y: 0 },
        ArrowRight: { x: 32, y: 0 },
      };
      if (event.key === "+" || event.key === "=") zoomBy(pane, zoomStep);
      else if (event.key === "-") zoomBy(pane, 1 / zoomStep);
      else if (event.key === "0" || event.key === "Home") update(pane, initialView);
      else if (Object.hasOwn(offsets, event.key)) {
        update(pane, move(pane, pane.view, { x: 0, y: 0 }, offsets[event.key]));
      } else {
        return;
      }
      event.preventDefault();
    });

    for (const button of pane.buttons) {
      button.addEventListener("click", () => {
        if (!pane.frame) return;
        const action = button.dataset.viewAction;
        if (action === "reset") update(pane, initialView);
        else zoomBy(pane, action === "in" ? zoomStep : 1 / zoomStep);
      });
    }
  }

  sync.addEventListener("change", () => {
    if (sync.checked) setShared(lastPane.view);
  });

  const observer = new ResizeObserver(measure);
  for (const pane of panes) observer.observe(pane.viewport);

  return {
    measure,
    resetPreview(canvas, zoom = 1) {
      const pane = previousSourceView !== null ? panes[0] : panes.find((candidate) => candidate.canvas === canvas);
      if (!pane) return;
      pane.view = { ...initialView, zoom };
      lastPane = pane;
      measure();
    },
    setVectorPreview(canvas, vector) {
      const pane = panes.find((candidate) => candidate.canvas === canvas);
      pane.vector = vector;
      pane.rasterSize = null;
      pane.vectorRequest = null;
      pane.vectorSignature = null;
    },
    setRasterSize(canvas, size) {
      const pane = panes.find((candidate) => candidate.canvas === canvas);
      pane.rasterSize = size;
    },
    setComparison(active) {
      const source = panes[0];
      if (active) {
        previousSourceView = source.view;
        previousLastPane = lastPane;
        source.view = lastPane.view;
        lastPane = source;
      } else {
        if (!sync.checked) {
          source.view = previousSourceView;
          lastPane = previousLastPane;
        }
        previousSourceView = null;
        previousLastPane = null;
      }
      measure();
    },
    reset() {
      lastPane = panes[0];
      for (const pane of panes) pane.view = initialView;
      measure();
    },
  };
}
