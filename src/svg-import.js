const svgNamespace = "http://www.w3.org/2000/svg";

export function isSvg(file) {
  return file.type === "image/svg+xml" || /\.svg$/i.test(file.name);
}

function absoluteLength(svg, name) {
  const attribute = svg.getAttribute(name)?.trim();
  // Percentage and font-relative lengths do not define an intrinsic viewport.
  if (!attribute || !/^[+-]?(?:\d*\.\d+|\d+\.?)(?:e[+-]?\d+)?(?:px|in|cm|mm|q|pt|pc)?$/i.test(attribute)) return null;
  const length = svg[name].baseVal.value;
  return Number.isFinite(length) && length > 0 ? length : null;
}

export async function readSvg(file) {
  const xml = new DOMParser().parseFromString(await file.text(), "image/svg+xml");
  const svg = xml.documentElement;
  if (svg.localName !== "svg" || svg.namespaceURI !== svgNamespace || xml.querySelector("parsererror")) {
    throw new Error("SVG invalide");
  }

  return svg;
}

export function svgViewport(svg) {
  const box = svg.viewBox.baseVal;
  const hasViewBox = box.width > 0 && box.height > 0;
  const ratio = hasViewBox ? box.width / box.height : null;
  const declaredWidth = absoluteLength(svg, "width");
  const declaredHeight = absoluteLength(svg, "height");
  const width = declaredWidth ?? (ratio && (declaredHeight ?? box.height) * ratio) ?? 300;
  const height = declaredHeight ?? (ratio && width / ratio) ?? 150;
  return { width, height, box: hasViewBox ? box : null };
}

export async function decodeSvg(file, longEdge) {
  return decodeSvgRoot(await readSvg(file), longEdge);
}

export async function decodeSvgRoot(svg, longEdge) {
  const { markup, width, height } = svgPreview(svg, longEdge);
  return decodeSvgMarkup(markup, width, height);
}

export function svgPreview(svg, longEdge) {
  const { width, height, box } = svgViewport(svg);
  const scale = longEdge / Math.max(width, height);
  const pixelWidth = Math.max(1, Math.round(width * scale));
  const pixelHeight = Math.max(1, Math.round(height * scale));

  // Set the image viewport before decoding so the browser draws the paths at the chosen definition.
  if (!box) svg.setAttribute("viewBox", "0 0 " + width + " " + height);
  svg.setAttribute("width", String(pixelWidth));
  svg.setAttribute("height", String(pixelHeight));
  svg.style.setProperty("width", pixelWidth + "px", "important");
  svg.style.setProperty("height", pixelHeight + "px", "important");

  // A root SVG ignores x/y, but it will be nested when drawing a cropped preview.
  svg.removeAttribute("x");
  svg.removeAttribute("y");
  return { markup: new XMLSerializer().serializeToString(svg), width: pixelWidth, height: pixelHeight };
}

export async function decodeSvgMarkup(markup, width, height) {
  const url = URL.createObjectURL(new Blob([markup], { type: "image/svg+xml" }));
  const close = () => URL.revokeObjectURL(url);
  const image = new Image();
  try {
    // SVG image mode isolates the file from the page and disables scripts and external references.
    image.src = url;
    await image.decode();
    return { image, width, height, close };
  } catch (error) {
    close();
    throw error;
  }
}
