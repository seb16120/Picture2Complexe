import { compileCompositionSteps, compositionPresets, defaultMobiusCoefficients } from "./composition.ts";
import { moveStep } from "./composition-order.js";
import { createHistory, recordHistory, redoHistory, undoHistory } from "./history.js";

export function createCompositionControls(form, expression) {
  const enabled = form.querySelector("#composition-enabled");
  const builder = form.querySelector("#composition-builder");
  const formula = form.querySelector("#composed-formula");
  const palette = form.querySelector("#composition-palette");
  const chain = form.querySelector("#composition-chain");
  const empty = form.querySelector("#composition-empty");
  const errorOutput = form.querySelector("#composition-error");
  const undo = form.querySelector("#composition-undo");
  const redo = form.querySelector("#composition-redo");
  const manualPresets = form.querySelector("#manual-presets");
  const manualLabel = form.querySelector("#manual-expression-label");
  const composedLabel = form.querySelector("#composed-expression-label");
  const labels = new Map(compositionPresets.map(({ id, label }) => [id, label]));
  const buttons = new Map();
  let history = createHistory([]);
  let selected = history.present;
  let nextKey = 1;
  let compiled;
  let compileError;
  let dragged = null;
  let dropTarget = null;

  function updateFormula() {
    compileError = null;
    try {
      compiled = compileCompositionSteps(selected);
      formula.textContent = compiled.formula;
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
      compileError = error;
      formula.textContent = "—";
    }
    errorOutput.hidden = compileError === null;
    errorOutput.textContent = compileError?.message ?? "";
  }

  function updateHistoryControls() {
    undo.disabled = history.past.length === 0;
    redo.disabled = history.future.length === 0;
  }

  function recordSelected() {
    history = recordHistory(history, selected);
    updateHistoryControls();
  }

  function setSelected(next, redraw = true) {
    if (redraw) recordSelected();
    selected = next;
    if (redraw) {
      recordSelected();
      updateChain();
    } else {
      updateFormula();
    }
  }

  function restore(operation, button, other) {
    recordSelected();
    const next = operation(history);
    if (next === history) return;
    history = next;
    selected = history.present;
    updateChain();
    updateHistoryControls();
    if (button.disabled) other.focus();
  }

  undo.addEventListener("click", () => restore(undoHistory, undo, redo));
  redo.addEventListener("click", () => restore(redoHistory, redo, undo));
  form.addEventListener("submit", recordSelected);

  function newStep(presetId, coefficients = defaultMobiusCoefficients) {
    const step = { key: String(nextKey++), presetId };
    if (presetId === "mobius") step.coefficients = { ...coefficients };
    return step;
  }

  function actionButton(title, label, action, run) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = title;
    button.dataset.stepAction = action;
    button.setAttribute("aria-label", label);
    button.addEventListener("click", run);
    return button;
  }

  function coefficientFields(step, index) {
    const group = document.createElement("div");
    group.className = "composition-coefficients";
    for (const [coefficient, value] of Object.entries(step.coefficients)) {
      const field = document.createElement("label");
      const input = document.createElement("input");
      input.type = "text";
      input.value = value;
      input.maxLength = 2048;
      input.spellcheck = false;
      input.autocomplete = "off";
      input.dataset.coefficient = coefficient;
      input.setAttribute("aria-label", "Coefficient " + coefficient + " de Möbius, étape " + (index + 1));
      input.addEventListener("input", () => {
        setSelected(selected.map((item) => item.key === step.key
          ? { ...item, coefficients: { ...item.coefficients, [coefficient]: input.value } }
          : item), false);
      });
      input.addEventListener("change", recordSelected);
      field.append(coefficient, input);
      group.append(field);
    }
    return group;
  }

  function focusStep(key, action) {
    const actions = [...chain.querySelectorAll('[data-composition-step="' + key + '"] button:not(:disabled)')];
    (actions.find((button) => button.dataset.stepAction === action) ?? actions[0])?.focus();
  }

  function updateChain() {
    updateFormula();
    empty.hidden = selected.length > 0;
    chain.replaceChildren(...selected.map((step, index) => {
      const label = labels.get(step.presetId);
      const item = document.createElement("li");
      const row = document.createElement("div");
      const handle = document.createElement("span");
      const controls = document.createElement("div");
      row.className = "composition-step";
      row.dataset.compositionStep = step.key;
      handle.className = "composition-handle";
      handle.draggable = selected.length > 1;
      handle.textContent = label;
      controls.className = "composition-order";

      for (const [action, title, offset] of [["up", "Monter", -1], ["down", "Descendre", 1]]) {
        const button = actionButton(title, title + " " + label + ", étape " + (index + 1), action,
          () => reorder(index, index + offset, step.key, action));
        button.disabled = index + offset < 0 || index + offset >= selected.length;
        controls.append(button);
      }

      controls.append(
        actionButton("Répéter", "Répéter " + label + ", étape " + (index + 1), "repeat", () => {
          const current = selected[index];
          const copy = newStep(current.presetId, current.coefficients);
          setSelected([...selected.slice(0, index + 1), copy, ...selected.slice(index + 1)]);
          focusStep(copy.key, "repeat");
        }),
        actionButton("Retirer", "Retirer " + label + ", étape " + (index + 1), "remove", () => {
          setSelected(selected.filter((entry) => entry.key !== step.key));
          const neighbor = selected[Math.min(index, selected.length - 1)];
          if (neighbor) focusStep(neighbor.key, "remove");
          else buttons.get(step.presetId).focus();
        }),
      );
      row.append(handle, controls);
      if (step.coefficients) row.append(coefficientFields(step, index));
      item.append(row);
      return item;
    }));

    for (const [id, button] of buttons) {
      const positions = selected.flatMap((step, index) => step.presetId === id ? [index + 1] : []);
      const label = labels.get(id);
      button.setAttribute("aria-pressed", String(positions.length > 0));
      button.textContent = positions.length ? label + " · " + positions.join(", ") : label;
      button.title = positions.length ? "Retirer la dernière occurrence de " + label : "Ajouter " + label;
    }
  }

  function reorder(from, to, key, action) {
    const next = moveStep(selected, from, to);
    if (next === selected) return;
    setSelected(next);
    if (action) focusStep(key, action);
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
    if (!row || !event.target.matches(".composition-handle[draggable=true]")) return;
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
    const from = selected.findIndex((step) => step.key === dragged);
    const to = selected.findIndex((step) => step.key === row.dataset.compositionStep);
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
      const index = selected.findLastIndex((item) => item.presetId === id);
      setSelected(index === -1 ? [...selected, newStep(id)] : selected.filter((_, at) => at !== index));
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
    get error() { return compileError; },
    get compiled() {
      if (compileError) throw compileError;
      return compiled;
    },
  };
}
