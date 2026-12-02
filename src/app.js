import { compileExpression, ExpressionSyntaxError } from "./expression/index.ts";
import { decodeSvgMarkup, decodeSvgRoot, isSvg, readSvg, svgPreview } from "./svg-import.js";
import {
  prepareVectorSvg, renderVectorSvg, UnsupportedVectorSvg, vectorSvgDocument, vectorSvgExpectsTransparency,
} from "./render/svg-render.js";
import { measureDirectBounds, renderDirect } from "./render/direct.ts";
import { loadWasmRenderer } from "./render/wasm.js";
import { getInversePreset, renderInverse } from "./render/inverse.ts";
import { createCompositionControls } from "./expression/composition-ui.js";
import { createNavigation } from "./view/navigation.js";
import { fitTransformBounds, meshBounds, meshForFrame } from "./export/framing.js";
import { createPngExport } from "./export/png.js";
import { createComparison } from "./view/comparison.js";

const themeButton = document.querySelector("#theme-toggle");
const themeKey = "picture2complexe.theme";
let theme;
try {
  theme = localStorage.getItem(themeKey);
} catch {
  // The theme still works when browser storage is unavailable.
}

function applyTheme(dark) {
  document.documentElement.dataset.theme = dark ? "dark" : "light";
  themeButton.setAttribute("aria-pressed", String(dark));
}

applyTheme(theme === "dark" || (theme !== "light" && matchMedia("(prefers-color-scheme: dark)").matches));
themeButton.addEventListener("click", () => {
  const dark = document.documentElement.dataset.theme !== "dark";
  applyTheme(dark);
  try {
    localStorage.setItem(themeKey, dark ? "dark" : "light");
  } catch {
    // The current page keeps the selected theme.
  }
});

const fileInput = document.querySelector("#image-file");
const svgSettings = document.querySelector("#svg-settings");
const svgResolution = document.querySelector("#svg-resolution");
const filename = document.querySelector("#filename");
const form = document.querySelector("#transform-form");
const expression = document.querySelector("#expression");
const renderButton = document.querySelector("#render");
const composition = createCompositionControls(form, expression);
const presets = [...form.querySelectorAll("#manual-presets [data-expression]")];
const examples = form.querySelector("#function-example");
const sampling = form.querySelector("#sampling-method");
const samplingControl = form.querySelector("#sampling-control");
const samplingHelp = form.querySelector("#sampling-help");
const prefilter = form.querySelector("#prefilter");
const prefilterControl = form.querySelector("#prefilter-control");
const status = document.querySelector("#status");
const debugEnabled = document.querySelector("#debug-enabled");
const debugOutput = document.querySelector("#debug-output");
const dimensions = document.querySelector("#dimensions");
const resultDimensions = document.querySelector("#result-dimensions");
const resultTitle = document.querySelector("#result-title");
const exploreVector = document.querySelector("#explore-vector");
const source = document.querySelector("#source");
const result = document.querySelector("#result");
const resultViewport = result.parentElement;
const sourceEmpty = document.querySelector("#source-empty");
const resultEmpty = document.querySelector("#result-empty");
const sourceContext = source.getContext("2d", { willReadFrequently: true });
const resultContext = result.getContext("2d");
const rawRaster = document.createElement("canvas");
const rawRasterContext = rawRaster.getContext("2d");
const countFormat = new Intl.NumberFormat("fr-FR");
const syncViews = document.querySelector("#sync-views");
const navigation = createNavigation(document.querySelector(".previews"), syncViews);
const comparison = createComparison({
  source, result, navigation, sync: syncViews, toggle: document.querySelector("#compare-views"),
});
const pngExport = createPngExport({
  canvas: rawRaster,
  onPreview: presentPngPreview,
  button: document.querySelector("#export-png"),
  svgButton: document.querySelector("#export-svg"),
  dimensions: resultDimensions,
  status: document.querySelector("#export-status"),
  options: {
    group: document.querySelector("#export-options"),
    format: document.querySelector("#export-format"),
    custom: document.querySelector("#export-custom"),
    width: document.querySelector("#export-width"),
    height: document.querySelector("#export-height"),
    center: document.querySelector("#export-center"),
    size: document.querySelector("#export-size"),
  },
});

const wasmRenderer = await loadWasmRenderer();
const meshRequested = new URLSearchParams(location.search).get("mesh") === "1";
const buildWarpMesh = meshRequested && wasmRenderer
  ? (await import("./render/mesh-geometry.ts")).buildWarpMesh
  : null;
const engineLabel = document.querySelector("#render-engine");

let selectedPreset = null;
let draftBeforeExample = null;
let preferredSampling = "direct";
let sourcePixels = null;
let vectorSource = null;
let vectorFallback = "";
let importVersion = 0;
let resultEngine = "";
let rawVector = null;
let vectorPngPreview = null;
let previewKey = null;
let debugLines = ["Charge une image pour afficher le diagnostic du rendu."];
let debugFrame = null;
let debugCanvas;
let baseStatus = "";

const msFormat = new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 2 });
const sizes = ({ width, height }) => width + " × " + height + " px";

function previewCoverage() {
  debugCanvas ??= document.createElement("canvas");
  const factor = Math.min(1, 128 / Math.max(result.width, result.height));
  const width = Math.max(1, Math.round(result.width * factor));
  const height = Math.max(1, Math.round(result.height * factor));
  debugCanvas.width = width;
  debugCanvas.height = height;
  const context = debugCanvas.getContext("2d", { willReadFrequently: true });
  context.drawImage(result, 0, 0, width, height);
  const pixels = context.getImageData(0, 0, width, height).data;
  let visible = 0;
  let opaqueFill = pixels[3] === 255;
  for (let index = 0; index < pixels.length; index += 4) {
    if (pixels[index + 3]) visible++;
    opaqueFill &&= pixels[index + 3] === 255 && pixels[index] === pixels[0]
      && pixels[index + 1] === pixels[1] && pixels[index + 2] === pixels[2];
  }
  return { visible, total: width * height, opaqueFill };
}

function updateDebug() {
  debugOutput.hidden = !debugEnabled.checked;
  if (debugOutput.hidden) return;
  const lines = [...debugLines];
  if (debugFrame?.error) {
    lines.push("Erreur de dessin de l’aperçu · " + debugFrame.error.message);
  } else if (debugFrame && !result.hidden) {
    if (debugFrame.box) lines.push("Fenêtre SVG (x / y / largeur / hauteur) · " + debugFrame.box.map(msFormat.format).join(" / "));
    try {
      const { visible, total } = debugFrame.coverage ?? previewCoverage();
      lines.push("Points visibles dans l’échantillon · " + countFormat.format(visible) + " / " + countFormat.format(total));
      if (visible === 0) lines.push("Aperçu transparent à ce cadrage. Le contenu peut être hors cadre, vide ou trop petit pour l’échantillon.");
      if (debugFrame.unexpectedFill) lines.push("L’aperçu montre un aplat opaque alors que les bornes SVG prévoient une marge transparente.");
    } catch {
      lines.push("Lecture des pixels de l’aperçu indisponible.");
    }
  }
  debugOutput.textContent = lines.join("\n");
}

function setDebug(lines, frame = null) {
  debugLines = lines;
  debugFrame = frame;
  updateDebug();
}

debugEnabled.addEventListener("change", updateDebug);
updateDebug();

function showStatus(message, error = false) {
  baseStatus = message;
  status.textContent = message;
  status.classList.toggle("error", error);
}

function activeInverse() {
  if (vectorSource || composition.active || !selectedPreset || selectedPreset.dataset.expression !== expression.value) {
    return undefined;
  }
  return getInversePreset(selectedPreset.dataset.inversePreset);
}

function updateSamplingControls() {
  const inverse = activeInverse();
  const available = Boolean(inverse);
  samplingControl.hidden = composition.active || Boolean(vectorSource);
  sampling.disabled = !available;
  sampling.value = available ? preferredSampling : "direct";
  samplingHelp.hidden = available;
  prefilterControl.hidden = inverse?.footprint !== 2 || preferredSampling === "direct";
  for (const preset of presets) {
    preset.setAttribute("aria-pressed", String(!composition.active && preset === selectedPreset && preset.dataset.expression === expression.value));
  }
}

function centeredExport(bounds, renderFrame) {
  return (size) => {
    const frame = fitTransformBounds(size, bounds());
    return frame && renderFrame(frame);
  };
}

async function drawVectorCanvas(canvas, markup, size) {
  const decoded = await decodeSvgMarkup(markup, size.width, size.height);
  try {
    canvas.width = size.width;
    canvas.height = size.height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Canvas indisponible.");
    context.drawImage(decoded.image, 0, 0, size.width, size.height);
    return canvas;
  } finally {
    decoded.close();
  }
}

function setResultFrame(size) {
  resultViewport.toggleAttribute("data-png-frame", Boolean(size));
  if (size) resultViewport.style.setProperty("--frame-ratio", String(size.width / size.height));
  else resultViewport.style.removeProperty("--frame-ratio");
  resultTitle.textContent = size ? "Résultat · aperçu PNG" : "Résultat";
}

function revealResult(resetZoom) {
  result.hidden = false;
  resultEmpty.hidden = true;
  engineLabel.textContent = resultEngine;
  engineLabel.hidden = false;
  comparison.refresh();
  if (resetZoom) navigation.resetPreview(result, resetZoom);
  else navigation.measure();
}

function showVectorPreview(preview, allowOverflow = false) {
  debugFrame = null;
  status.textContent = baseStatus;
  navigation.setVectorPreview(result, {
    ...preview, allowOverflow,
    onPaint(box, error) {
      const expectedBox = [0, 0, preview.width, preview.height];
      const wholeFrame = box?.every((value, index) => Math.abs(value - expectedBox[index]) < 0.001);
      let coverage;
      if (preview.expectsTransparency && wholeFrame && !error && Math.max(result.width, result.height) >= 128) {
        try { coverage = previewCoverage(); } catch { /* The preview remains usable if canvas readback fails. */ }
      }
      const unexpectedFill = Boolean(coverage?.opaqueFill);
      debugFrame = { box, error, coverage, unexpectedFill };
      status.textContent = unexpectedFill
        ? baseStatus + " · Aplat sur tout le cadre (comportement inattendu)" : baseStatus;
      updateDebug();
    },
  });
}

function showRasterPreview(canvas, size) {
  // Use the canonical PNG pixels but bound the display canvas size.
  const factor = Math.min(1, 2048 / Math.max(size.width, size.height));
  result.width = Math.max(1, Math.round(size.width * factor));
  result.height = Math.max(1, Math.round(size.height * factor));
  resultContext.imageSmoothingQuality = "high";
  resultContext.drawImage(canvas, 0, 0, result.width, result.height);
  navigation.setVectorPreview(result, null);
  navigation.setRasterSize(result, size);
  debugFrame = {};
}

function presentPngPreview(preview) {
  const { size, markup, canvas, centered, error, expectsTransparency } = preview;
  vectorPngPreview = markup ? preview : null;
  exploreVector.hidden = !vectorPngPreview;
  exploreVector.setAttribute("aria-pressed", "false");
  setResultFrame(size);
  if (error) {
    previewKey = null;
    result.hidden = true;
    resultEmpty.hidden = false;
    status.textContent = baseStatus;
    resultEmpty.textContent = error;
    resultDimensions.textContent = "";
    debugFrame = { error: new Error(error) };
    updateDebug();
    comparison.refresh();
    navigation.measure();
    return;
  }
  const key = sizes(size) + "/" + centered;
  const reset = key !== previewKey;
  previewKey = key;
  if (markup) showVectorPreview({ ...size, markup, expectsTransparency });
  else showRasterPreview(canvas, size);
  resultDimensions.textContent = sizes(size);
  revealResult(reset ? 1 : undefined);
  updateDebug();
}

exploreVector.addEventListener("click", () => {
  if (!rawVector || !vectorPngPreview) return;
  if (exploreVector.getAttribute("aria-pressed") === "true") {
    presentPngPreview(vectorPngPreview);
    return;
  }
  previewKey = null;
  setResultFrame(null);
  resultTitle.textContent = "Résultat SVG";
  resultDimensions.textContent = sizes(rawVector);
  exploreVector.setAttribute("aria-pressed", "true");
  showVectorPreview(rawVector, true);
  revealResult(rawVector.overview);
  updateDebug();
});

function render() {
  if (!sourcePixels) return;
  const input = sourcePixels;

  pngExport.clear();
  const editField = composition.editor ?? expression;
  editField.removeAttribute("aria-invalid");
  const start = performance.now();
  const composed = composition.active && !composition.editor ? composition.compiled : null;
  const formula = composed?.formula ?? editField.value;
  const context = ["Fichier · " + filename.textContent + " · " + sizes(input), "Formule · " + formula];
  const duration = () => "Calcul · " + msFormat.format(performance.now() - start) + " ms";
  try {
    const inverse = preferredSampling !== "direct" ? activeInverse() : undefined;
    if (vectorSource) {
      showStatus("Calcul du rendu vectoriel…");
      const transform = composed ?? compileExpression(formula);
      const scene = renderVectorSvg(vectorSource, transform);
      const size = { width: input.width, height: input.height };
      const markup = vectorSvgDocument(scene, size);
      const overview = scene.inverseRadius ? 0.25 : 1;
      rawVector = { ...size, markup, overview };
      resultEngine = "Moteur SVG vectoriel";
      const details = [countFormat.format(scene.paths) + (scene.paths === 1 ? " tracé vectoriel" : " tracés vectoriels")];
      if (scene.breaks) details.push(countFormat.format(scene.breaks) + " ruptures de tracé");
      if (scene.gradients) details.push("dégradés ajustés aux formes déformées");
      if (scene.skippedFills) details.push(countFormat.format(scene.skippedFills) + " remplissages incomplets écartés");
      if (scene.truncated) details.push("limite de subdivision atteinte");
      if (scene.diagnostics.fullFrameFills) details.push("Aplat sur tout le cadre (comportement attendu)");
      if (scene.logMinimum !== null) details.push("Logarithme borné à Re ≥ " + countFormat.format(scene.logMinimum));
      if (scene.inverseRadius) details.push("Cadrage de l’inversion élargi · limite |w| ≤ " + msFormat.format(scene.inverseRadius));
      const partial = Boolean(scene.truncated || scene.skippedFills);
      if (scene.paths === 0) details.push("Aucun tracé à télécharger");
      else if (partial) details.push("SVG partiel téléchargeable");
      showStatus(details.join(" · "));
      const frameMarkup = (dimensions, center) => vectorSvgDocument(scene, dimensions, center, overview);
      if (scene.paths > 0) {
        pngExport.ready(filename.textContent, formula, partial ? "vectoriel-partiel" : "vectoriel", undefined, {
          partial,
          size,
          markup: overview < 1 ? frameMarkup(size, false) : markup,
          frameMarkup,
          expectsTransparency: (dimensions, center) => vectorSvgExpectsTransparency(scene, dimensions, center, overview),
          makeCanvas: (dimensions, center) => drawVectorCanvas(document.createElement("canvas"), frameMarkup(dimensions, center), dimensions),
        });
      }
      if (partial || scene.paths === 0) {
        vectorPngPreview = null;
        exploreVector.hidden = true;
        previewKey = null;
        setResultFrame(null);
        resultDimensions.textContent = sizes(size);
        showVectorPreview(rawVector, true);
        revealResult();
      }
      const stats = scene.diagnostics;
      const bounds = scene.bounds;
      const inFrame = bounds && bounds.right >= 0 && bounds.bottom >= 0
        && bounds.left <= scene.viewport.width && bounds.top <= scene.viewport.height;
      const exportState = scene.paths === 0 ? "Aucun tracé à exporter" : partial ? "SVG partiel" : "SVG et PNG disponibles";
      setDebug([
        ...context, "Moteur · SVG vectoriel", duration(),
        "Tracés émis · " + scene.paths + " / remplissages écartés · " + scene.skippedFills + " / ruptures · " + scene.breaks,
        "Échantillons · " + countFormat.format(stats.samples) + " / invalides ou hors limites · " + countFormat.format(stats.invalidSamples),
        "Formes avec une valeur non finie à l’intérieur · " + stats.nonfiniteInteriors,
        "Remplissages avec recouvrement conservé · " + stats.overlapFills + " / découpés aux branches · " + stats.splitFills,
        bounds ? "Bornes SVG (gauche / haut / droite / bas) · " + [bounds.left, bounds.top, bounds.right, bounds.bottom].map(msFormat.format).join(" / ")
          + (inFrame ? "" : " · hors du cadre d’origine") : "Bornes SVG · aucun contour retenu",
        ...(scene.skippedFills && stats.nonfiniteInteriors ? ["Au moins un aplat a une valeur non finie à l’intérieur."] : []),
        ...(scene.skippedFills && scene.breaks ? ["Au moins un contour interrompu n’a pas pu être rempli."] : []),
        ...(stats.fullFrameFills ? ["Singularité essentielle à z = 0. L’aplat atteint tout w ≠ 0 et remplit le cadre."] : []),
        ...(scene.truncated ? ["Budget de subdivision atteint."] : []),
        ...(scene.inverseRadius ? ["Extérieur d’un pôle tronqué à |w| ≤ " + msFormat.format(scene.inverseRadius) + "."] : []),
        ...(scene.inverseOrder > 1 ? ["Puissance inverse reconnue · pôle d’ordre " + scene.inverseOrder + "."] : []),
        ...(scene.inverseOrder > scene.maximumInverseOrder && scene.skippedFills
          ? ["Ce traitement accepte les puissances inverses jusqu’à l’ordre " + scene.maximumInverseOrder + "."] : []),
        ...(scene.logMinimum !== null ? ["Logarithme borné à Re ≥ " + scene.logMinimum + "."] : []),
        "Export · " + exportState,
      ]);
      return;
    }
    const footprint = inverse && prefilter.checked ? inverse.footprint : 1;
    let exportMode = inverse ? "inverse-" + preferredSampling + (footprint === 2 ? "-prefiltre" : "") : "direct";
    let nativeImage;
    let renderCentered;
    let mesh;
    let reducedMesh = false;
    let image;
    if (inverse) {
      nativeImage = wasmRenderer?.inverse(sourcePixels, selectedPreset.dataset.inversePreset, preferredSampling, footprint);
      const method = preferredSampling;
      image = nativeImage ?? renderInverse(input, inverse, method, footprint);
      renderCentered = centeredExport(
        () => measureDirectBounds(input, compileExpression(formula)),
        (frame) => renderInverse(input, inverse, method, footprint, frame),
      );
    } else {
      const transform = composed ?? compileExpression(formula);
      if (buildWarpMesh) {
        const { width, height } = sourcePixels;
        const planningMs = width * height >= 7680 * 4320 ? 500 : 333;
        mesh = buildWarpMesh(width, height, transform, { deadline: performance.now() + planningMs });
        nativeImage = wasmRenderer.mesh(input, mesh.triangles);
        if (!nativeImage && mesh.triangles.length && (width > 1 || height > 1)) {
          nativeImage = wasmRenderer.mesh(input, mesh.triangles, {
            width: Math.max(1, Math.floor(width / 2)),
            height: Math.max(1, Math.floor(height / 2)),
          });
          reducedMesh = Boolean(nativeImage);
        }
        if (nativeImage) {
          exportMode = "maillage";
          renderCentered = centeredExport(
            () => meshBounds(mesh.triangles),
            (frame) => wasmRenderer.mesh(input, meshForFrame(mesh.triangles, input, frame), frame),
          );
        }
      }
      nativeImage ??= wasmRenderer?.direct(input, transform);
      image = nativeImage ?? renderDirect(input, transform);
      renderCentered ??= centeredExport(
        () => measureDirectBounds(input, transform),
        (frame) => renderDirect(input, transform, frame),
      );
    }
    rawRaster.width = image.width;
    rawRaster.height = image.height;
    rawRasterContext.putImageData(new ImageData(image.data, image.width, image.height), 0, 0);
    resultEngine = nativeImage ? "Moteur Rust (WebAssembly)" : "Moteur TypeScript";
    rawVector = null;

    if (exportMode === "maillage") {
      resultDimensions.textContent = image.width + " × " + image.height + " px";
      const details = [];
      if (vectorFallback) details.push(vectorFallback);
      if (reducedMesh) details.push("aperçu à demi-définition après refus du maillage pleine taille");
      details.push(countFormat.format(image.covered) + " pixels couverts par le maillage");
      const transparent = image.covered - image.visible;
      if (transparent) details.push(countFormat.format(transparent) + " couverts et transparents");
      if (mesh.unknownCells) details.push(countFormat.format(mesh.unknownCells) + " cellules source incertaines");
      if (mesh.limited) details.push("limite de raffinement atteinte");
      const incomplete = reducedMesh || mesh.limited || mesh.unknownCells > 0;
      if (incomplete) details.push("Export indisponible pour cet aperçu");
      showStatus("Maillage expérimental · " + details.join(" · "));
      if (!incomplete) pngExport.ready(filename.textContent, formula, exportMode, renderCentered);
      else {
        previewKey = null;
        setResultFrame(null);
        showRasterPreview(rawRaster, image);
        revealResult();
      }
      setDebug([...context, resultEngine, duration(), ...details,
        "Évaluation du maillage · " + mesh.cells + " cellules / " + mesh.probes + " sondes"], incomplete ? {} : null);
      return;
    }

    const skipped = vectorFallback ? [vectorFallback] : [];
    if (meshRequested && !inverse) skipped.push("Maillage indisponible, transport direct utilisé");
    if (image.invalid) {
      skipped.push(countFormat.format(image.invalid) + (image.invalid === 1 ? " invalide" : " invalides"));
    }
    if (image.outside) skipped.push(countFormat.format(image.outside) + " hors cadre");
    if (image.collisions) skipped.push(countFormat.format(image.collisions) + " en collision");
    const skippedTitle = inverse ? "Pixels de sortie transparents" : "Pixels ignorés";
    const hasFallback = Boolean(vectorFallback) || (meshRequested && !inverse);
    showStatus(skipped.length ? (hasFallback ? "" : skippedTitle + " · ") + skipped.join(" · ") : "");
    pngExport.ready(filename.textContent, formula, exportMode, renderCentered);
    setDebug([
      ...context, resultEngine, "Mode · " + exportMode, duration(), ...skipped,
      "Sortie · " + sizes(image) + " / invalides · " + (image.invalid ?? 0)
        + " / hors cadre · " + (image.outside ?? 0) + " / collisions · " + (image.collisions ?? 0),
      "Export · PNG disponible",
    ]);
  } catch (error) {
    result.hidden = true;
    resultEmpty.hidden = false;
    resultEmpty.textContent = "Le résultat s’affichera ici.";
    exploreVector.hidden = true;
    previewKey = null;
    setResultFrame(null);
    comparison.refresh();
    navigation.measure();
    if (composition.active && error === composition.error) {
      showStatus(error.message, true);
    } else if (error instanceof ExpressionSyntaxError) {
      editField.setAttribute("aria-invalid", "true");
      showStatus(error.message, true);
    } else {
      showStatus("Cette image n’a pas pu être rendue.", true);
    }
    setDebug([...context, duration(), "Erreur de transformation · " + error.message]);
  }
}

async function importImage(file) {
  const vector = isSvg(file);
  svgSettings.hidden = !vector;
  const version = ++importVersion;
  pngExport.clear();
  sourcePixels = null;
  vectorSource = null;
  vectorFallback = "";
  renderButton.disabled = true;
  source.hidden = true;
  sourceEmpty.hidden = false;
  result.hidden = true;
  resultEmpty.hidden = false;
  resultEmpty.textContent = "Le résultat s’affichera ici.";
  rawVector = null;
  vectorPngPreview = null;
  previewKey = null;
  rawRaster.width = 0;
  exploreVector.hidden = true;
  setResultFrame(null);
  navigation.setVectorPreview(source, null);
  navigation.setVectorPreview(result, null);
  dimensions.textContent = "";
  filename.textContent = file.name;
  showStatus("Ouverture de l’image…");
  setDebug(["Fichier · " + file.name, "Import en cours"]);
  comparison.reset();
  navigation.reset();

  let bitmap;
  try {
    let prepared = null;
    let preview = null;
    let fallback = "";
    if (vector) {
      const svg = await readSvg(file);
      if (version !== importVersion) return;
      try {
        prepared = prepareVectorSvg(svg);
      } catch (error) {
        const reason = error instanceof UnsupportedVectorSvg ? error.message : "tracés non pris en charge";
        fallback = "SVG traité en pixels (" + reason + ")";
      }
      const longEdge = Number(svgResolution.value);
      if (prepared) preview = svgPreview(svg, longEdge);
      else bitmap = await decodeSvgRoot(svg, longEdge);
    } else {
      bitmap = await createImageBitmap(file);
    }
    if (version !== importVersion) return;
    vectorSource = prepared;
    vectorFallback = fallback;
    if (preview) {
      navigation.setVectorPreview(source, preview);
      sourcePixels = { width: preview.width, height: preview.height };
    } else {
      source.width = bitmap.width;
      source.height = bitmap.height;
      sourceContext.drawImage(bitmap.image ?? bitmap, 0, 0, bitmap.width, bitmap.height);
      sourcePixels = sourceContext.getImageData(0, 0, bitmap.width, bitmap.height);
    }
    dimensions.textContent = sourcePixels.width + " × " + sourcePixels.height + " px";
    source.hidden = false;
    sourceEmpty.hidden = true;
    renderButton.disabled = false;
    updateSamplingControls();
    navigation.measure();
    render();
  } catch (error) {
    if (version === importVersion) {
      showStatus(vector ? "Impossible d’ouvrir ce SVG." : "Impossible d’ouvrir cette image.", true);
      setDebug(["Fichier · " + file.name, "Erreur à l’import · " + error.message]);
    }
  } finally {
    bitmap?.close();
  }
}

fileInput.addEventListener("change", () => {
  const [file] = fileInput.files;
  if (file) importImage(file);
});

svgResolution.addEventListener("change", () => {
  const [file] = fileInput.files;
  if (file && isSvg(file)) importImage(file);
});

form.addEventListener("submit", (event) => {
  event.preventDefault();
  render();
});

function resetExampleSelection() {
  examples.value = "";
  draftBeforeExample = null;
}

function applyManualFunction(formula, preset) {
  expression.value = formula;
  selectedPreset = preset;
  expression.removeAttribute("aria-invalid");
  updateSamplingControls();
  render();
}

expression.addEventListener("input", () => {
  selectedPreset = null;
  resetExampleSelection();
  updateSamplingControls();
});

examples.addEventListener("change", () => {
  if (examples.value) {
    draftBeforeExample ??= { formula: expression.value, preset: selectedPreset };
    applyManualFunction(examples.value, null);
  } else if (draftBeforeExample) {
    const { formula, preset } = draftBeforeExample;
    resetExampleSelection();
    applyManualFunction(formula, preset);
  }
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
    resetExampleSelection();
    applyManualFunction(preset.dataset.expression, preset);
  });
}

updateSamplingControls();
