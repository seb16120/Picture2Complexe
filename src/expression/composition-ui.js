import {
  compileAssembly, compositionPresets, defaultMobiusCoefficients, deserializeAssembly, serializeAssembly,
} from "./composition.ts";
import { moveStep } from "./composition-order.js";
import { createHistory, recordHistory, redoHistory, undoHistory } from "./history.js";

const storageKey = "picture2complexe.composition";
const operators = new Map([["add", "+"], ["divide", "÷"], ["multiply", "×"], ["power", "En exposant de"]]);

export function createCompositionControls(form, expression) {
  const enabled = form.querySelector("#composition-enabled");
  const unlock = form.querySelector("#composition-unlock");
  const unlockControl = form.querySelector("#composition-unlock-control");
  const editor = form.querySelector("#composition-editor");
  const builder = form.querySelector("#composition-builder");
  const formula = form.querySelector("#composed-formula");
  const palette = form.querySelector("#composition-palette");
  const chain = form.querySelector("#composition-chain");
  const empty = form.querySelector("#composition-empty");
  const errorOutput = form.querySelector("#composition-error");
  const undo = form.querySelector("#composition-undo");
  const redo = form.querySelector("#composition-redo");
  const clear = form.querySelector("#composition-clear");
  const save = form.querySelector("#composition-save");
  const load = form.querySelector("#composition-load");
  const storageStatus = form.querySelector("#composition-storage-status");
  const manualPresets = form.querySelector("#manual-presets");
  const manualExamples = form.querySelector("#manual-examples");
  const manualLabel = form.querySelector("#manual-expression-label");
  const composedLabel = form.querySelector("#composed-expression-label");
  const presets = new Map(compositionPresets.map((preset) => [preset.id, preset]));
  const buttons = new Map();
  let history = createHistory([]);
  let selected = history.present;
  let nextKey = 1;
  let compiled;
  let compileError;
  let dragged = null;
  let dropTarget = null;

  function assemblySteps() {
    const positions = new Map(selected.map((row, index) => [row.key, index]));
    return selected.map(({ groupStart, ...step }) => groupStart === undefined
      ? step : { ...step, openAt: positions.get(groupStart) });
  }

  function updateFormula() {
    compileError = null;
    try {
      compiled = compileAssembly(assemblySteps());
      formula.textContent = compiled.formula;
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
      compileError = error;
      formula.textContent = "—";
    }
    errorOutput.hidden = compileError === null;
    errorOutput.textContent = compileError?.message ?? "";
    clear.disabled = selected.length === 0;
    save.disabled = selected.length === 0 || compileError !== null;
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
    const positions = new Map(next.map((row, index) => [row.key, index]));
    selected = redraw ? next.map((row, index) => {
      if (row.groupStart === undefined || positions.get(row.groupStart) <= index) return row;
      const { groupStart, ...remaining } = row;
      return remaining;
    }) : next;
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

  function newStep(presetId, {
    coefficients = defaultMobiusCoefficients,
    factor = presets.get(presetId).defaultFactor,
    angle = presets.get(presetId).defaultAngle,
    parameters = { a: "1", b: "1", p: presets.get(presetId).defaultPower ?? "1" },
    operator,
  } = {}) {
    const step = { key: String(nextKey++), presetId };
    if (presetId === "mobius") step.coefficients = { ...coefficients };
    if (presets.get(presetId).parameterized) step.parameters = { ...parameters };
    if (factor !== undefined) step.factor = factor;
    if (angle !== undefined) step.angle = angle;
    if (operator !== undefined) step.operator = operator;
    return step;
  }

  function updateLoad() {
    try {
      load.disabled = localStorage.getItem(storageKey) === null;
    } catch {
      load.disabled = true;
    }
  }

  clear.addEventListener("click", () => {
    storageStatus.textContent = "";
    setSelected([]);
    undo.focus();
  });

  save.addEventListener("click", () => {
    if (save.disabled) return;
    try {
      localStorage.setItem(storageKey, serializeAssembly(assemblySteps()));
      storageStatus.textContent = "Composition enregistrée dans ce navigateur.";
    } catch {
      storageStatus.textContent = "Impossible d’enregistrer la composition dans ce navigateur.";
    }
    updateLoad();
  });

  load.addEventListener("click", () => {
    try {
      const snapshot = localStorage.getItem(storageKey);
      if (snapshot === null) {
        storageStatus.textContent = "Aucune composition enregistrée.";
      } else {
        const saved = deserializeAssembly(snapshot);
        if (serializeAssembly(saved) !== serializeAssembly(assemblySteps())) {
          const restored = saved.map((step) => newStep(step.presetId, step));
          for (const [index, step] of saved.entries()) {
            if (step.openAt !== undefined) restored[index].groupStart = restored[step.openAt].key;
          }
          setSelected(restored);
        }
        storageStatus.textContent = "Composition chargée.";
      }
    } catch {
      storageStatus.textContent = "Impossible de charger la composition enregistrée.";
    }
    updateLoad();
  });

  window.addEventListener("storage", (event) => {
    if (event.key === storageKey || event.key === null) updateLoad();
  });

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
    const property = step.parameters ? "parameters" : "coefficients";
    const fields = step.parameters
      ? [["a", "a · Devant la fonction"], ["b", "b · Dans la fonction"]]
      : [["a", "a"], ["b", "b"], ["c", "c"], ["d", "d"]];
    if (step.presetId === "inverse") {
      fields[0][1] = "a · Numérateur";
      fields[1][1] = "b · Dans le dénominateur";
    }
    const powerPreset = presets.get(step.presetId).defaultPower !== undefined;
    if (powerPreset) {
      fields[0][1] = "a · Devant la puissance";
      fields[1][1] = "b · Facteur de l’exposant";
    }
    if (step.parameters) {
      fields.push(["p", powerPreset ? "p · Exposant de base" : "p · Puissance de z"]);
    }
    group.className = step.parameters ? "composition-coefficients composition-parameters" : "composition-coefficients";
    for (const [coefficient, label] of fields) {
      const field = document.createElement("label");
      const input = document.createElement("input");
      input.type = "text";
      input.value = step[property][coefficient];
      input.maxLength = 2048;
      input.spellcheck = false;
      input.autocomplete = "off";
      input.dataset.coefficient = coefficient;
      input.setAttribute("aria-label", label + ", étape " + (index + 1));
      input.addEventListener("input", () => {
        setSelected(selected.map((item) => item.key === step.key
          ? { ...item, [property]: { ...item[property], [coefficient]: input.value } }
          : item), false);
      });
      input.addEventListener("change", recordSelected);
      field.append(label, input);
      group.append(field);
    }
    return group;
  }

  function numericField(step, index, property) {
    const rotation = property === "angle";
    const name = rotation ? "Angle (°)" : "Facteur";
    const label = document.createElement("label");
    const input = document.createElement("input");
    label.className = "composition-factor";
    input.type = "text";
    input.inputMode = "decimal";
    input.autocomplete = "off";
    input.spellcheck = false;
    input.value = step[property];
    if (rotation) input.dataset.rotationAngle = "";
    else input.dataset.compositionFactor = "";
    input.setAttribute("aria-label", (rotation ? name : "Facteur x") + ", étape " + (index + 1));
    input.addEventListener("input", () => {
      setSelected(selected.map((item) => item.key === step.key ? { ...item, [property]: input.value } : item), false);
    });
    input.addEventListener("change", recordSelected);
    label.append(name, input);
    return label;
  }

  function focusControl(key, selector) {
    chain.querySelector('[data-composition-step="' + key + '"] ' + selector)?.focus();
  }

  function setStepField(key, name, value) {
    setSelected(selected.map((item) => {
      if (item.key !== key) return item;
      const updated = { ...item };
      if (value === undefined) delete updated[name];
      else updated[name] = value;
      return updated;
    }));
  }

  function operatorField(step, index) {
    const select = document.createElement("select");
    select.className = "composition-operator";
    select.dataset.compositionOperator = "";
    select.setAttribute("aria-label", "Opération avant la ligne " + (index + 1));
    if (index === 0) {
      select.add(new Option("Composer", "compose"));
      select.disabled = true;
      return select;
    }
    const last = index === selected.length - 1;
    select.add(new Option(last ? "Suite" : "Composer", "compose"));
    for (const [value, label] of operators) select.add(new Option(label, value));
    select.value = step.operator ?? "compose";
    select.addEventListener("change", () => {
      setStepField(step.key, "operator", select.value === "compose" ? undefined : select.value);
      focusControl(step.key, "[data-composition-operator]");
    });
    return select;
  }

  function groupField(step, index) {
    const group = document.createElement("div");
    group.className = "composition-group";
    const label = document.createElement("label");
    const check = document.createElement("input");
    check.type = "checkbox";
    check.dataset.closeGroup = "";
    check.checked = step.groupStart !== undefined;
    check.setAttribute("aria-label", "Fermer une parenthèse à la ligne " + (index + 1));
    label.append(check, check.checked ? "Parenthèse )" : "Parenthèse");
    const start = document.createElement("select");
    start.dataset.groupStart = "";
    start.setAttribute("aria-label", "Ligne de la parenthèse gauche pour la ligne " + (index + 1));
    for (const [line, row] of selected.slice(0, index + 1).entries()) {
      start.add(new Option("Ligne " + (line + 1), row.key));
    }
    start.value = step.groupStart ?? step.key;
    start.disabled = !check.checked;
    check.addEventListener("change", () => {
      const first = selected[Math.max(0, index - 1)].key;
      setStepField(step.key, "groupStart", check.checked ? first : undefined);
      focusControl(step.key, check.checked ? "[data-group-start]" : "[data-close-group]");
    });
    start.addEventListener("change", () => {
      setStepField(step.key, "groupStart", start.value);
      focusControl(step.key, "[data-group-start]");
    });
    group.append(label, start);
    return group;
  }

  function focusStep(key, action) {
    const actions = [...chain.querySelectorAll('[data-composition-step="' + key + '"] button:not(:disabled)')];
    (actions.find((button) => button.dataset.stepAction === action) ?? actions[0])?.focus();
  }

  function updateChain() {
    const openCounts = new Map();
    for (const { groupStart } of selected) {
      if (groupStart !== undefined) openCounts.set(groupStart, (openCounts.get(groupStart) ?? 0) + 1);
    }
    updateFormula();
    empty.hidden = selected.length > 0;
    chain.replaceChildren(...selected.map((step, index) => {
      const { label } = presets.get(step.presetId);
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
          const copy = newStep(current.presetId, current);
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
      const stage = document.createElement("div");
      stage.className = "composition-scale";
      stage.append(operatorField(step, index));
      if (openCounts.has(step.key)) {
        const start = document.createElement("span");
        start.className = "composition-parentheses";
        start.textContent = "(".repeat(openCounts.get(step.key));
        stage.append(start);
      }
      stage.append(handle);
      if (step.factor !== undefined) stage.append(numericField(step, index, "factor"));
      if (step.angle !== undefined) stage.append(numericField(step, index, "angle"));
      stage.append(groupField(step, index));
      row.append(stage, controls);
      if (step.coefficients || step.parameters) row.append(coefficientFields(step, index));
      item.append(row);
      return item;
    }));

    for (const [id, button] of buttons) {
      const positions = selected.flatMap((step, index) => step.presetId === id ? [index + 1] : []);
      const { label } = presets.get(id);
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
    const editing = active && unlock.checked;
    unlockControl.hidden = !active;
    editor.hidden = !editing;
    editor.disabled = !editing;
    expression.hidden = active;
    expression.disabled = active;
    manualLabel.hidden = active;
    manualPresets.hidden = active;
    manualExamples.hidden = active;
    composedLabel.hidden = !active;
    builder.hidden = !active;
    formula.hidden = !active || editing;
  }

  enabled.addEventListener("change", updateMode);
  unlock.addEventListener("change", () => {
    if (unlock.checked) {
      editor.value = compileError ? "z" : compiled.formula;
      editor.removeAttribute("aria-invalid");
    }
    updateMode();
    if (unlock.checked) editor.focus();
  });
  updateChain();
  updateMode();
  updateLoad();

  return {
    get active() { return enabled.checked; },
    get error() { return compileError; },
    get editor() { return enabled.checked && unlock.checked ? editor : null; },
    get compiled() {
      if (compileError) throw compileError;
      return compiled;
    },
  };
}
