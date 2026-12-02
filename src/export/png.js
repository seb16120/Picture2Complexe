import { centerVisiblePixels, exportSize } from "./framing.js";

function safePart(value, maxLength, fallback) {
  const safe = value.normalize("NFKD")
    .replace(/\p{Mark}/gu, "")
    .replace(/\s+/gu, "")
    .replaceAll("*", "-fois-")
    .replaceAll("/", "-div-")
    .replace(/[^a-z0-9_+.,()^-]+/gi, "-")
    .replace(/^[.-]+|[.-]+$/g, "");
  if (!safe) return fallback;
  if (safe.length <= maxLength) return safe;

  let hash = 2166136261;
  for (let index = 0; index < value.length; index++) {
    hash = Math.imul(hash ^ value.charCodeAt(index), 16777619);
  }
  const tag = (hash >>> 0).toString(16).padStart(8, "0");
  return safe.slice(0, maxLength - tag.length - 1) + "-" + tag;
}

function exportName({ sourceName, formula, mode }, date, sequence, extensionName) {
  const extension = sourceName.lastIndexOf(".");
  const name = extension > 0 ? sourceName.slice(0, extension) : sourceName;
  const pad = (value, digits = 2) => String(value).padStart(digits, "0");
  const day = [date.getFullYear(), pad(date.getMonth() + 1), pad(date.getDate())].join("-");
  const time = [pad(date.getHours()), pad(date.getMinutes()), pad(date.getSeconds()), pad(date.getMilliseconds(), 3)].join("-");
  const stamp = day + "_" + time + (sequence > 1 ? "-" + sequence : "");

  return [
    safePart(name, 52, "image"),
    stamp,
    safePart(formula, 72, "transformation"),
    safePart(mode, 28, "direct"),
  ].join("_") + "." + extensionName;
}

function downloadBlob(blob, name) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  try {
    link.href = url;
    link.download = name;
    document.body.append(link);
    link.click();
  } finally {
    link.remove();
    // Let the browser start reading the Blob before releasing its URL.
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

function framedCanvas(original, size, renderCentered) {
  if (!renderCentered && size.width === original.width && size.height === original.height) return original;

  const canvas = document.createElement("canvas");
  canvas.width = size.width;
  canvas.height = size.height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Canvas unavailable");

  if (renderCentered) {
    const image = renderCentered(size);
    const offset = image && centerVisiblePixels(image);
    if (!offset) return null;
    context.putImageData(new ImageData(image.data, size.width, size.height), offset.x, offset.y);
  } else {
    const scale = Math.min(size.width / original.width, size.height / original.height);
    const width = original.width * scale;
    const height = original.height * scale;
    context.imageSmoothingQuality = "high";
    context.drawImage(original, (size.width - width) / 2, (size.height - height) / 2, width, height);
  }
  return canvas;
}

export function createPngExport({ canvas, button, svgButton, dimensions, status, options, onPreview }) {
  let generation = 0;
  let previewRequest = 0;
  let output = null;
  let exporting = false;
  let lastTimestamp;
  let sequence = 0;

  function selectedSize() {
    const source = output?.vector?.size ?? canvas;
    return exportSize(source, options?.format.value ?? "original", options?.width.valueAsNumber, options?.height.valueAsNumber);
  }

  function refresh() {
    const size = output && selectedSize();
    const partial = output?.vector?.partial;
    button.disabled = !size || exporting || Boolean(partial);
    if (!onPreview && output && !partial) dimensions.textContent = size ? size.width + " × " + size.height + " px" : "";
    if (svgButton) {
      svgButton.hidden = !output?.vector;
      svgButton.disabled = svgButton.hidden;
      svgButton.textContent = partial ? "Télécharger le SVG partiel" : "Télécharger le SVG";
    }
    if (!options) return;
    options.group.disabled = !output || exporting || Boolean(partial);
    options.custom.hidden = options.format.value !== "custom";
    options.size.textContent = !output ? "" : size ? size.width + " × " + size.height + " px"
      : "Dimensions indisponibles · 8 192 px par côté et 35,4 Mpx maximum";
  }

  function updatePreview() {
    if (!onPreview || !output || output.vector?.partial) return;
    const request = ++previewRequest;
    const size = selectedSize();
    const centered = Boolean(options?.center.checked);
    if (!size) {
      onPreview({ error: "Indique des dimensions PNG valides." });
      return;
    }
    requestAnimationFrame(() => {
      if (request !== previewRequest) return;
      let frame;
      try {
        if (output.vector) {
          onPreview({ size, centered, markup: output.vector.frameMarkup(size, centered),
            expectsTransparency: Boolean(output.vector.expectsTransparency?.(size, centered)) });
        } else {
          frame = framedCanvas(canvas, size, centered ? output.renderCentered : undefined);
          if (!frame) onPreview({ error: "Le recentrage est indisponible pour ce rendu." });
          else onPreview({ size, centered, canvas: frame });
        }
      } catch {
        onPreview({ error: "Impossible de préparer l’aperçu du PNG." });
      } finally {
        if (frame && frame !== canvas) frame.width = 0;
      }
    });
  }

  function clear() {
    generation++;
    previewRequest++;
    output = null;
    exporting = false;
    dimensions.textContent = "";
    status.textContent = "";
    refresh();
  }

  function ready(sourceName, formula, mode, renderCentered, vector) {
    previewRequest++;
    output = { sourceName, formula, mode, renderCentered, vector };
    const { width, height } = vector?.size ?? canvas;
    if (!onPreview) dimensions.textContent = width + " × " + height + " px";
    if (options) {
      if (!options.width.value) options.width.value = width;
      if (!options.height.value) options.height.value = height;
    }
    refresh();
    updatePreview();
  }

  options?.group.addEventListener("input", () => {
    status.textContent = "";
    refresh();
    updatePreview();
  });

  function nextName(extension) {
    const timestamp = Date.now();
    sequence = timestamp === lastTimestamp ? sequence + 1 : 1;
    lastTimestamp = timestamp;
    return exportName(output, new Date(timestamp), sequence, extension);
  }

  svgButton?.addEventListener("click", () => {
    if (!output?.vector) return;
    try {
      downloadBlob(new Blob([output.vector.markup], { type: "image/svg+xml" }), nextName("svg"));
      status.textContent = "";
    } catch {
      status.textContent = "Impossible d’exporter ce résultat en SVG.";
    }
  });

  button.addEventListener("click", async () => {
    if (!output || button.disabled) return;
    const clickedGeneration = generation;
    const name = nextName("png");
    const size = selectedSize();
    const centered = options?.center.checked;
    exporting = true;
    refresh();
    status.textContent = "";

    try {
      const exportCanvas = output.vector
        ? await output.vector.makeCanvas(size, Boolean(centered))
        : framedCanvas(canvas, size, centered ? output.renderCentered : undefined);
      if (clickedGeneration !== generation) return;
      if (!exportCanvas) {
        status.textContent = "Impossible de centrer le PNG. Résultat vide ou limite de calcul atteinte.";
        return;
      }
      const blob = await new Promise((resolve) => exportCanvas.toBlob(resolve, "image/png"));
      if (clickedGeneration !== generation) return;
      if (!blob || !blob.size) throw new Error("Empty PNG");
      downloadBlob(blob, name);
    } catch {
      if (clickedGeneration === generation) status.textContent = "Impossible d’exporter ce résultat en PNG.";
    } finally {
      if (clickedGeneration === generation) {
        exporting = false;
        refresh();
      }
    }
  });

  clear();
  return { clear, ready };
}
