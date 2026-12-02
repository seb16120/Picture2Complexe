const presetIds = new Map([
  ["identity", 0], ["rotate90", 1], ["rotate30", 2], ["shrink50", 3],
  ["rotate180", 4], ["rotate270", 5], ["enlarge200", 6],
]);
const filterIds = new Map([["nearest", 0], ["bilinear", 1], ["bicubic", 2], ["lanczos", 3]]);

const maxWasmBytes = 0xffffffff;

function rgbaByteLength(width, height) {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1) return null;
  const pixels = width * height;
  return pixels <= Math.floor(maxWasmBytes / 4) ? pixels * 4 : null;
}

export function createWasmRenderer(exports) {
  if (exports.abi_version?.() !== 1 || !(exports.memory instanceof WebAssembly.Memory)) return null;
  let failed = false;

  function rasterCounts(buffer) {
    const counters = new DataView(buffer, exports.counts_pointer(), 12);
    return {
      invalid: counters.getUint32(0, true),
      outside: counters.getUint32(4, true),
      collisions: counters.getUint32(8, true),
    };
  }

  function render(source, program, execute, readDetails = rasterCounts,
    outputWidth = source.width, outputHeight = source.height) {
    const { width, height, data } = source;
    const sourceBytes = rgbaByteLength(width, height);
    const outputBytes = rgbaByteLength(outputWidth, outputHeight);
    const wordCount = program.length;
    if (failed || sourceBytes === null || outputBytes === null || data?.length !== sourceBytes
      || !Number.isSafeInteger(wordCount) || wordCount < 0 || wordCount > Math.floor(maxWasmBytes / 8)) return null;

    const distinct = width !== outputWidth || height !== outputHeight;
    if (distinct && typeof exports.prepare_frame !== "function") return null;

    try {
      const prepared = distinct
        ? exports.prepare_frame(sourceBytes, outputBytes, wordCount)
        : exports.prepare(sourceBytes, wordCount);
      if (!prepared) return null;

      const memory = exports.memory.buffer;
      new Uint8Array(memory, exports.source_pointer(), sourceBytes).set(data);
      if (wordCount) {
        const view = new DataView(memory, exports.program_pointer(), wordCount * 8);
        for (let index = 0; index < wordCount; index++) view.setFloat64(index * 8, program[index], true);
      }
      if (!execute(width, height)) return null;

      const buffer = exports.memory.buffer;
      return {
        width: outputWidth,
        height: outputHeight,
        data: new Uint8ClampedArray(buffer, exports.output_pointer(), outputBytes).slice(),
        ...readDetails(buffer, outputBytes / 4),
      };
    } catch (error) {
      // Allow the studio to use its reference renderer if the module traps.
      failed = true;
      console.warn("Le moteur WebAssembly a renvoyé une erreur.", error);
      return null;
    }
  }

  return {
    direct(source, transform) {
      const words = transform.program;
      if (!words?.length) return null;
      return render(source, words, exports.render_direct);
    },

    mesh(source, triangles, { tiled = true, diagnostic = false, width = source.width, height = source.height } = {}) {
      const distinct = width !== source.width || height !== source.height;
      const native = distinct ? exports.render_mesh_frame : exports.render_mesh;
      if (typeof native !== "function" || !(triangles instanceof Float64Array) || triangles.length % 12 !== 0) return null;

      const execute = distinct
        ? (sourceWidth, sourceHeight) => native(sourceWidth, sourceHeight, width, height, Number(tiled), Number(diagnostic))
        : (sourceWidth, sourceHeight) => native(sourceWidth, sourceHeight, Number(tiled), Number(diagnostic));
      return render(source, triangles, execute,
        (buffer, outputPixels) => {
          const stats = new DataView(buffer, exports.mesh_counts_pointer(), 20);
          return {
            triangles: stats.getUint32(0, true),
            candidates: stats.getUint32(4, true),
            covered: stats.getUint32(8, true),
            overlaps: stats.getUint32(12, true),
            visible: stats.getUint32(16, true),
            ...(diagnostic ? {
              coverage: new Uint8Array(buffer, exports.coverage_pointer(), outputPixels).slice(),
            } : {}),
          };
        }, width, height);
    },

    inverse(source, preset, filter, footprint) {
      const id = presetIds.get(preset);
      const method = filterIds.get(filter);
      if (id === undefined || method === undefined) return null;
      return render(source, [], (width, height) => exports.render_inverse(width, height, id, method, footprint));
    },
  };
}

export async function loadWasmRenderer() {
  if (typeof WebAssembly !== "object") return null;

  try {
    const response = await fetch("/engine.wasm");
    if (!response.ok) return null;
    const { instance } = await WebAssembly.instantiateStreaming(response);
    return createWasmRenderer(instance.exports);
  } catch {
    return null;
  }
}
