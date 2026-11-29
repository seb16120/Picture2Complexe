function clampPercent(value) {
  return Math.min(100, Math.max(0, Math.round(value)));
}

export function dividerKeyValue(current, key) {
  switch (key) {
    case "ArrowLeft":
    case "ArrowDown":
      return clampPercent(current - 1);
    case "ArrowRight":
    case "ArrowUp":
      return clampPercent(current + 1);
    case "PageDown":
      return clampPercent(current - 10);
    case "PageUp":
      return clampPercent(current + 10);
    case "Home":
      return 0;
    case "End":
      return 100;
    default:
      return null;
  }
}

export function createComparison({ source, result, toggle, sync, navigation }) {
  const viewport = source.parentElement;
  const resultViewport = result.parentElement;
  const resultFigure = result.closest("figure");
  const sourceFigure = source.closest("figure");
  const layer = viewport.querySelector(".comparison-layer");
  const divider = viewport.querySelector(".comparison-divider");
  const handle = viewport.querySelector(".comparison-handle");
  const before = viewport.querySelector(".comparison-before");
  const after = viewport.querySelector(".comparison-after");
  const syncLabel = sync.closest("label");
  const title = sourceFigure.querySelector(".source-title");
  const comparisonTitle = sourceFigure.querySelector(".comparison-title");
  let active = false;
  let percent = 50;
  let pointer = null;

  function setPercent(value) {
    percent = clampPercent(value);
    viewport.style.setProperty("--comparison-split", percent + "%");
    handle.setAttribute("aria-valuenow", String(percent));
    handle.setAttribute("aria-valuetext", "Avant " + percent + " %, après " + (100 - percent) + " %");
    before.hidden = !active || percent === 0;
    after.hidden = !active || percent === 100;
  }

  function endDrag() {
    if (pointer === null) return;
    const { id } = pointer;
    pointer = null;
    if (handle.hasPointerCapture(id)) handle.releasePointerCapture(id);
  }

  function setActive(next) {
    if (active === next) return;
    endDrag();
    active = next;

    toggle.setAttribute("aria-pressed", String(next));
    resultFigure.hidden = next;
    sourceFigure.parentElement.classList.toggle("comparing", next);
    layer.hidden = !next;
    divider.hidden = !next;
    handle.hidden = !next;
    syncLabel.hidden = next;
    title.hidden = next;
    comparisonTitle.hidden = !next;

    (next ? layer : resultViewport).append(result);
    setPercent(percent);
    navigation.setComparison(next);
  }

  function refresh() {
    const available = !source.hidden && !result.hidden;
    if (!available) setActive(false);
    toggle.disabled = !available;
  }

  toggle.addEventListener("click", () => {
    if (!toggle.disabled) setActive(!active);
  });

  handle.addEventListener("keydown", (event) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const next = dividerKeyValue(percent, event.key);
    if (next === null) return;
    event.preventDefault();
    event.stopPropagation();
    setPercent(next);
  });

  handle.addEventListener("pointerdown", (event) => {
    if (event.button !== 0 || pointer !== null) return;
    event.stopPropagation();
    const { left, width } = viewport.getBoundingClientRect();
    pointer = { id: event.pointerId, offset: event.clientX - (left + width * percent / 100) };
    handle.setPointerCapture(event.pointerId);
  });

  handle.addEventListener("pointermove", (event) => {
    if (event.pointerId !== pointer?.id) return;
    const { left, width } = viewport.getBoundingClientRect();
    if (width > 0) setPercent((event.clientX - left - pointer.offset) / width * 100);
  });

  for (const eventName of ["pointerup", "pointercancel", "lostpointercapture"]) {
    handle.addEventListener(eventName, (event) => {
      if (event.pointerId === pointer?.id) endDrag();
    });
  }

  return {
    refresh,
    reset() {
      setActive(false);
      setPercent(50);
      refresh();
    },
  };
}
