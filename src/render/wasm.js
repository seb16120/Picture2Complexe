const presetIds = new Map([["identity", 0], ["rotate90", 1], ["rotate30", 2], ["shrink50", 3]]);
const filterIds = new Map([["nearest", 0], ["bilinear", 1], ["bicubic", 2], ["lanczos", 3]]);

export function createWasmRenderer(exports) {
  if (exports.abi_version?.() !== 1 || !(exports.memory instanceof WebAssembly.Memory)) return null;
  let failed = false;

  function render(source, program, execute) {
    const { width, height, data } = source;
    if (failed || !Number.isSafeInteger(width) || !Number.isSafeInteger(height)
      || width < 1 || height < 1 || data.length !== width * height * 4 || data.length > 0xffffffff) return null;

    try {
      if (!exports.prepare(data.length, program.length)) return null;
      const memory = exports.memory.buffer;
      new Uint8Array(memory, exports.source_pointer(), data.length).set(data);
      if (program.length) {
        const view = new DataView(memory, exports.program_pointer(), program.length * 8);
        for (let index = 0; index < program.length; index++) view.setFloat64(index * 8, program[index], true);
      }
      if (!execute(width, height)) return null;

      const buffer = exports.memory.buffer;
      const counters = new DataView(buffer, exports.counts_pointer(), 12);
      return {
        width,
        height,
        data: new Uint8ClampedArray(buffer, exports.output_pointer(), data.length).slice(),
        invalid: counters.getUint32(0, true),
        outside: counters.getUint32(4, true),
        collisions: counters.getUint32(8, true),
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
