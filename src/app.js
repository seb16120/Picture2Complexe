import { compileExpression, ExpressionSyntaxError } from "./expression/index.ts";
import { renderDirect } from "./render/direct.ts";
import { loadWasmRenderer } from "./render/wasm.js";
import { getInversePreset, renderInverse } from "./render/inverse.ts";
import { createCompositionControls } from "./expression/composition-ui.js";
import { createNavigation } from "./view/navigation.js";
import { createPngExport } from "./export/png.js";
import { createComparison } from "./view/comparison.js";

const fileInput = document.querySelector("#image-file");
const filename = document.querySelector("#filename");
const form = document.querySelector("#transform-form");
const expression = document.querySelector("#expression");
const renderButton = document.querySelector("#render");
const composition = createCompositionControls(form, expression);
const presets = [...form.querySelectorAll("#manual-presets [data-expression]")];
const sampling = form.querySelector("#sampling-method");
const samplingControl = form.querySelector("#sampling-control");
const samplingHelp = form.querySelector("#sampling-help");
const prefilter = form.querySelector("#prefilter");
const prefilterControl = form.querySelector("#prefilter-control");
const status = document.querySelector("#status");
const dimensions = document.querySelector("#dimensions");
const source = document.querySelector("#source");
const result = document.querySelector("#result");
const sourceEmpty = document.querySelector("#source-empty");
const resultEmpty = document.querySelector("#result-empty");
const sourceContext = source.getContext("2d", { willReadFrequently: true });
const resultContext = result.getContext("2d");
const countFormat = new Intl.NumberFormat("fr-FR");
const syncViews = document.querySelector("#sync-views");
const navigation = createNavigation(document.querySelector(".previews"), syncViews);
const comparison = createComparison({
  source, result, navigation, sync: syncViews, toggle: document.querySelector("#compare-views"),
});
const pngExport = createPngExport({
  canvas: result,
  button: document.querySelector("#export-png"),
  dimensions: document.querySelector("#result-dimensions"),
  status: document.querySelector("#export-status"),
});

const wasmRenderer = await loadWasmRenderer();
const engineLabel = document.querySelector("#render-engine");

let selectedPreset = null;
let preferredSampling = "direct";
let sourcePixels = null;
let importVersion = 0;

function showStatus(message, error = false) {
  status.textContent = message;
  status.classList.toggle("error", error);
}

function activeInverse() {
  if (composition.active || !selectedPreset || selectedPreset.dataset.expression !== expression.value) return undefined;
  return getInversePreset(selectedPreset.dataset.inversePreset);
}

function updateSamplingControls() {
  const inverse = activeInverse();
  const available = Boolean(inverse);
  samplingControl.hidden = composition.active;
  sampling.disabled = !available;
  sampling.value = available ? preferredSampling : "direct";
  samplingHelp.hidden = available;
  prefilterControl.hidden = inverse?.footprint !== 2 || preferredSampling === "direct";
  for (const preset of presets) {
    preset.setAttribute("aria-pressed", String(!composition.active && preset === selectedPreset && preset.dataset.expression === expression.value));
  }
}

function render() {
  if (!sourcePixels) return;

  pngExport.clear();
  expression.removeAttribute("aria-invalid");
  try {
    const inverse = preferredSampling !== "direct" ? activeInverse() : undefined;
    const composed = composition.active ? composition.compiled : null;
    const formula = composed?.formula ?? expression.value;
    const footprint = inverse && prefilter.checked ? inverse.footprint : 1;
    const exportMode = inverse ? "inverse-" + preferredSampling + (footprint === 2 ? "-prefiltre" : "") : "direct";
    let nativeImage;
    let image;
    if (inverse) {
      nativeImage = wasmRenderer?.inverse(sourcePixels, selectedPreset.dataset.inversePreset, preferredSampling, footprint);
      image = nativeImage ?? renderInverse(sourcePixels, inverse, preferredSampling, footprint);
    } else {
      const transform = composed ?? compileExpression(formula);
      nativeImage = wasmRenderer?.direct(sourcePixels, transform);
      image = nativeImage ?? renderDirect(sourcePixels, transform);
    }
    result.width = image.width;
    result.height = image.height;
    resultContext.putImageData(new ImageData(image.data, image.width, image.height), 0, 0);
    result.hidden = false;
    resultEmpty.hidden = true;
    engineLabel.textContent = nativeImage ? "Moteur Rust (WebAssembly)" : "Moteur TypeScript";
    engineLabel.hidden = false;
    comparison.refresh();
    navigation.measure();

    const skipped = [];
    if (image.invalid) {
      skipped.push(countFormat.format(image.invalid) + (image.invalid === 1 ? " invalide" : " invalides"));
    }
    if (image.outside) skipped.push(countFormat.format(image.outside) + " hors cadre");
    if (image.collisions) skipped.push(countFormat.format(image.collisions) + " en collision");
    const skippedTitle = inverse ? "Pixels de sortie transparents" : "Pixels ignorés";
    showStatus(skipped.length ? skippedTitle + " · " + skipped.join(" · ") : "");
    pngExport.ready(filename.textContent, formula, exportMode);
  } catch (error) {
    result.hidden = true;
    resultEmpty.hidden = false;
    comparison.refresh();
    navigation.measure();
    if (composition.active && error === composition.error) {
      showStatus(error.message, true);
    } else if (error instanceof ExpressionSyntaxError) {
      expression.setAttribute("aria-invalid", "true");
      showStatus(error.message, true);
    } else {
      showStatus("Cette image n’a pas pu être rendue.", true);
    }
  }
}

fileInput.addEventListener("change", async () => {
  const [file] = fileInput.files;
  if (!file) return;
  const version = ++importVersion;
  pngExport.clear();
  sourcePixels = null;
  renderButton.disabled = true;
  source.hidden = true;
  sourceEmpty.hidden = false;
  result.hidden = true;
  resultEmpty.hidden = false;
  dimensions.textContent = "";
  filename.textContent = file.name;
  showStatus("Ouverture de l’image…");
  comparison.reset();
  navigation.reset();

  let bitmap;
  try {
    bitmap = await createImageBitmap(file);
    if (version !== importVersion) return;
    source.width = bitmap.width;
    source.height = bitmap.height;
    sourceContext.drawImage(bitmap, 0, 0);
    sourcePixels = sourceContext.getImageData(0, 0, bitmap.width, bitmap.height);
    dimensions.textContent = bitmap.width + " × " + bitmap.height + " px";
    source.hidden = false;
    sourceEmpty.hidden = true;
    renderButton.disabled = false;
    navigation.measure();
    render();
  } catch {
    if (version === importVersion) showStatus("Impossible d’ouvrir cette image.", true);
  } finally {
    bitmap?.close();
  }
});

form.addEventListener("submit", (event) => {
  event.preventDefault();
  render();
});

expression.addEventListener("input", () => {
  selectedPreset = null;
  updateSamplingControls();
});

document.querySelector("#composition-enabled").addEventListener("change", updateSamplingControls);
sampling.addEventListener("change", () => {
  if (sampling.disabled) return;
  preferredSampling = sampling.value;
  updateSamplingControls();
  render();
});

prefilter.addEventListener("change", render);

for (const preset of presets) {
  preset.addEventListener("click", () => {
    selectedPreset = preset;
    expression.value = preset.dataset.expression;
    expression.removeAttribute("aria-invalid");
    updateSamplingControls();
    render();
  });
}

updateSamplingControls();
