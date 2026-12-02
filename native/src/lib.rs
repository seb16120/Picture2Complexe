mod complex;
mod mesh;
mod program;
mod pyramid;
mod raster;

use mesh::MeshCounts;
use program::Program;
use pyramid::Pyramid;
use raster::Counters;
use std::cell::RefCell;

#[derive(Default)]
struct Engine {
    source: Vec<u8>,
    target: Vec<u8>,
    words: Vec<f64>,
    counts: Counters,
    mesh_counts: MeshCounts,
    coverage: Vec<u8>,
}

thread_local! {
    static ENGINE: RefCell<Engine> = RefCell::new(Engine::default());
}

fn reserve_for_resize<T>(buffer: &mut Vec<T>, length: usize) -> bool {
    buffer.try_reserve_exact(length.saturating_sub(buffer.len())).is_ok()
}

fn resize<T: Copy>(buffer: &mut Vec<T>, length: usize, fill: T) -> bool {
    if !reserve_for_resize(buffer, length) {
        return false;
    }
    buffer.resize(length, fill);
    true
}

fn valid_shape(width: usize, height: usize, byte_length: usize) -> bool {
    width > 0 && height > 0
        && width.checked_mul(height).and_then(|size| size.checked_mul(4)) == Some(byte_length)
}

#[unsafe(no_mangle)]
pub extern "C" fn abi_version() -> u32 { 1 }

#[unsafe(no_mangle)]
pub extern "C" fn prepare(bytes: usize, words: usize) -> u32 {
    prepare_frame(bytes, bytes, words)
}

#[unsafe(no_mangle)]
pub extern "C" fn prepare_frame(source_bytes: usize, target_bytes: usize, words: usize) -> u32 {
    ENGINE.with_borrow_mut(|engine| {
        if !reserve_for_resize(&mut engine.source, source_bytes)
            || !reserve_for_resize(&mut engine.target, target_bytes)
            || !reserve_for_resize(&mut engine.words, words)
        {
            return 0;
        }
        engine.source.resize(source_bytes, 0);
        engine.target.resize(target_bytes, 0);
        engine.words.resize(words, 0.0);
        1
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn source_pointer() -> *mut u8 {
    ENGINE.with_borrow_mut(|engine| engine.source.as_mut_ptr())
}

#[unsafe(no_mangle)]
pub extern "C" fn output_pointer() -> *const u8 {
    ENGINE.with_borrow(|engine| engine.target.as_ptr())
}

#[unsafe(no_mangle)]
pub extern "C" fn program_pointer() -> *mut f64 {
    ENGINE.with_borrow_mut(|engine| engine.words.as_mut_ptr())
}

#[unsafe(no_mangle)]
pub extern "C" fn counts_pointer() -> *const Counters {
    ENGINE.with_borrow(|engine| &raw const engine.counts)
}

#[unsafe(no_mangle)]
pub extern "C" fn render_direct(width: usize, height: usize) -> u32 {
    ENGINE.with_borrow_mut(|engine| {
        if !valid_shape(width, height, engine.source.len()) || !valid_shape(width, height, engine.target.len()) {
            return 0;
        }
        let Some(program) = Program::checked(&engine.words) else {
            return 0;
        };
        engine.counts = raster::direct(&engine.source, &mut engine.target, width, height, program);
        1
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn mesh_counts_pointer() -> *const MeshCounts {
    ENGINE.with_borrow(|engine| &raw const engine.mesh_counts)
}

#[unsafe(no_mangle)]
pub extern "C" fn coverage_pointer() -> *const u8 {
    ENGINE.with_borrow(|engine| engine.coverage.as_ptr())
}

#[unsafe(no_mangle)]
pub extern "C" fn render_mesh(width: usize, height: usize, tiled: u32, diagnostic: u32) -> u32 {
    render_mesh_frame(width, height, width, height, tiled, diagnostic)
}

#[unsafe(no_mangle)]
pub extern "C" fn render_mesh_frame(
    source_width: usize,
    source_height: usize,
    output_width: usize,
    output_height: usize,
    tiled: u32,
    diagnostic: u32,
) -> u32 {
    ENGINE.with_borrow_mut(|engine| {
        if !valid_shape(source_width, source_height, engine.source.len())
            || !valid_shape(output_width, output_height, engine.target.len())
            || !engine.words.len().is_multiple_of(12)
        {
            return 0;
        }

        let Engine { source, target, words, mesh_counts, coverage, .. } = engine;
        let mask = if diagnostic != 0 {
            if !resize(coverage, target.len() / 4, 0) {
                return 0;
            }
            Some(coverage.as_mut_slice())
        } else {
            *coverage = Vec::new();
            None
        };

        let Some(pyramid) = Pyramid::new(source, source_width, source_height) else {
            return 0;
        };
        let Some(counts) = mesh::render(
            source, [source_width, source_height], [output_width, output_height],
            target, words, &pyramid, tiled != 0, mask,
        ) else {
            return 0;
        };
        *mesh_counts = counts;
        1
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn render_inverse(width: usize, height: usize, preset: u32, method: u32, footprint: u32) -> u32 {
    ENGINE.with_borrow_mut(|engine| {
        if !valid_shape(width, height, engine.source.len())
            || !valid_shape(width, height, engine.target.len())
            || preset > 6 || method > 3 || !(1..=2).contains(&footprint)
        {
            return 0;
        }
        engine.counts = raster::inverse(&engine.source, &mut engine.target, width, height, preset, method, footprint);
        1
    })
}
