import { compileComposition, compositionPresets } from "./composition.ts";
import { moveStep } from "./composition-order.js";

export function createCompositionControls(form, expression) {
  const enabled = form.querySelector("#composition-enabled");
  const builder = form.querySelector("#composition-builder");
  const formula = form.querySelector("#composed-formula");
  const palette = form.querySelector("#composition-palette");
  const chain = form.querySelector("#composition-chain");
  const empty = form.querySelector("#composition-empty");
  const manualPresets = form.querySelector("#manual-presets");
  const manualLabel = form.querySelector("#manual-expression-label");
  const composedLabel = form.querySelector("#composed-expression-label");
  const labels = new Map(compositionPresets.map(({ id, label }) => [id, label]));
  const buttons = new Map();
  let selected = [];
  let dragged = null;
  let dropTarget = null;
  let compiled = compileComposition(selected);

  function updateChain() {
    compiled = compileComposition(selected);
    formula.textContent = compiled.formula;
    empty.hidden = selected.length > 0;
    chain.replaceChildren(...selected.map((id, index) => {
      const step = document.createElement("li");
      const row = document.createElement("div");
      const controls = document.createElement("div");
      row.className = "composition-step";
      row.draggable = selected.length > 1;
      row.dataset.compositionStep = id;
      row.append(labels.get(id));
      controls.className = "composition-order";

      for (const [action, title, offset] of [["up", "Monter", -1], ["down", "Descendre", 1]]) {
        const button = document.createElement("button");
        button.type = "button";
        button.dataset.direction = action;
        button.textContent = title;
        button.setAttribute("aria-label", title + " " + labels.get(id));
        button.disabled = index + offset < 0 || index + offset >= selected.length;
        button.addEventListener("click", () => reorder(index, index + offset, id, action));
        controls.append(button);
      }

      row.append(controls);
      step.append(row);
      return step;
    }));

    for (const [id, button] of buttons) {
      const index = selected.indexOf(id);
      button.setAttribute("aria-pressed", String(index !== -1));
      button.textContent = index === -1 ? labels.get(id) : labels.get(id) + " · " + (index + 1);
    }
  }

  function reorder(from, to, id, action) {
    const next = moveStep(selected, from, to);
    if (next === selected) return;
    selected = next;
    updateChain();
    if (action) {
      const buttons = [...chain.querySelectorAll('[data-composition-step="' + id + '"] button:not(:disabled)')];
      (buttons.find((button) => button.dataset.direction === action) ?? buttons[0])?.focus();
    }
  }

  function targetRow(event) {
    return event.target.closest("[data-composition-step]");
  }

  function clearDrag() {
    dropTarget?.classList.remove("drop-target");
    dropTarget = null;
    dragged = null;
  }

  chain.addEventListener("dragstart", (event) => {
    const row = targetRow(event);
    if (!row || !row.draggable) return;
    dragged = row.dataset.compositionStep;
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", dragged);
  });

  chain.addEventListener("dragover", (event) => {
    const row = targetRow(event);
    if (!dragged || !row) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    if (dropTarget !== row) {
      dropTarget?.classList.remove("drop-target");
      dropTarget = row;
      row.classList.add("drop-target");
    }
  });

  chain.addEventListener("drop", (event) => {
    const row = targetRow(event);
    if (!dragged || !row) return;
    event.preventDefault();
    const from = selected.indexOf(dragged);
    const to = selected.indexOf(row.dataset.compositionStep);
    clearDrag();
    reorder(from, to);
  });

  chain.addEventListener("dragend", clearDrag);

  for (const { id, label } of compositionPresets) {
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.compositionPreset = id;
    button.textContent = label;
    button.addEventListener("click", () => {
      selected = selected.includes(id) ? selected.filter((item) => item !== id) : [...selected, id];
      updateChain();
    });
    buttons.set(id, button);
    palette.append(button);
  }

  function updateMode() {
    const active = enabled.checked;
    expression.hidden = active;
    expression.disabled = active;
    manualLabel.hidden = active;
    manualPresets.hidden = active;
    composedLabel.hidden = !active;
    builder.hidden = !active;
    formula.hidden = !active;
  }

  enabled.addEventListener("change", updateMode);
  updateChain();
  updateMode();

  return {
    get active() { return enabled.checked; },
    get compiled() { return compiled; },
  };
}
