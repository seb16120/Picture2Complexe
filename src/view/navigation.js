import { constrainView, fitImage, imageOffset, initialView, moveView, zoomStep } from "./geometry.js";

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
  }));
  let lastPane = panes[0];
  let previousSourceView = null;
  let previousLastPane = null;

  function paint(pane) {
    if (!pane.frame) return;

    const { x, y } = imageOffset(pane.view, pane.frame);
    pane.canvas.style.transform = "translate(" + x + "px, " + y + "px) scale(" + pane.view.zoom + ")";
    pane.zoomLabel.textContent = "×" + zoomFormat.format(pane.view.zoom);

    if (previousSourceView !== null && pane === panes[0]) {
      const resultStyle = panes[1].canvas.style;
      resultStyle.width = pane.canvas.style.width;
      resultStyle.height = pane.canvas.style.height;
      resultStyle.transform = pane.canvas.style.transform;
    }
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
      pane.frame = available ? fitImage(width, height, pane.canvas.width, pane.canvas.height) : null;
      pane.viewport.tabIndex = available ? 0 : -1;
      pane.viewport.classList.toggle("navigable", available);
      for (const button of pane.buttons) button.disabled = !available;

      if (available) {
        pane.canvas.style.width = pane.frame.width + "px";
        pane.canvas.style.height = pane.frame.height + "px";
      } else {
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
    update(pane, moveView(pane.view, pane.frame, center, center, factor));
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
      update(pane, moveView(pane.view, pane.frame, anchor, anchor, factor));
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
      update(pane, moveView(start.view, pane.frame, start.anchor, end.anchor, end.span / start.span), pane.pinch !== null);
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
        update(pane, moveView(pane.view, pane.frame, { x: 0, y: 0 }, offsets[event.key]));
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
