import { compileComposition, compositionPresets } from "./composition.ts";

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
  let compiled = compileComposition(selected);

  function updateChain() {
    compiled = compileComposition(selected);
    formula.textContent = compiled.formula;
    empty.hidden = selected.length > 0;
    chain.replaceChildren(...selected.map((id) => {
      const step = document.createElement("li");
      step.textContent = labels.get(id);
      return step;
    }));

    for (const [id, button] of buttons) {
      const index = selected.indexOf(id);
      button.setAttribute("aria-pressed", String(index !== -1));
      button.textContent = index === -1 ? labels.get(id) : labels.get(id) + " · " + (index + 1);
    }
  }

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
