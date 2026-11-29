function pngName(sourceName) {
  const extension = sourceName.lastIndexOf(".");
  const name = (extension > 0 ? sourceName.slice(0, extension) : sourceName).trim();
  return (name || "image") + "-transformee.png";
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
  let outputName = null;

  function clear() {
    generation++;
    outputName = null;
    button.disabled = true;
    dimensions.textContent = "";
    status.textContent = "";
  }

  function ready(sourceName) {
    outputName = pngName(sourceName);
    dimensions.textContent = canvas.width + " × " + canvas.height + " px";
    button.disabled = false;
  }

  button.addEventListener("click", async () => {
    if (!outputName || button.disabled) return;
    const clickedGeneration = generation;
    const name = outputName;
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
