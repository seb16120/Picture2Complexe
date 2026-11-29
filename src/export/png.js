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

function pngName({ sourceName, formula, mode }, date, sequence) {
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
  ].join("_") + ".png";
}

function downloadPng(blob, name) {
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

export function createPngExport({ canvas, button, dimensions, status }) {
  let generation = 0;
  let output = null;
  let lastTimestamp;
  let sequence = 0;

  function clear() {
    generation++;
    output = null;
    button.disabled = true;
    dimensions.textContent = "";
    status.textContent = "";
  }

  function ready(sourceName, formula, mode) {
    output = { sourceName, formula, mode };
    dimensions.textContent = canvas.width + " × " + canvas.height + " px";
    button.disabled = false;
  }

  button.addEventListener("click", async () => {
    if (!output || button.disabled) return;
    const clickedGeneration = generation;
    const timestamp = Date.now();
    sequence = timestamp === lastTimestamp ? sequence + 1 : 1;
    lastTimestamp = timestamp;
    const name = pngName(output, new Date(timestamp), sequence);
    button.disabled = true;
    status.textContent = "";

    try {
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
      if (clickedGeneration !== generation) return;
      if (!blob || !blob.size) throw new Error("Empty PNG");
      downloadPng(blob, name);
    } catch {
      if (clickedGeneration === generation) status.textContent = "Impossible d’exporter ce résultat en PNG.";
    } finally {
      if (clickedGeneration === generation) button.disabled = false;
    }
  });

  clear();
  return { clear, ready };
}
