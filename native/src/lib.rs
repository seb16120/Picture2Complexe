mod complex;
mod program;
mod raster;

use program::Program;
use raster::Counters;
use std::cell::RefCell;

#[derive(Default)]
struct Engine {
    source: Vec<u8>,
    target: Vec<u8>,
    words: Vec<f64>,
    counts: Counters,
}

thread_local! {
    static ENGINE: RefCell<Engine> = RefCell::new(Engine::default());
}

fn resize<T: Copy>(buffer: &mut Vec<T>, length: usize, fill: T) -> bool {
    if buffer.try_reserve_exact(length.saturating_sub(buffer.len())).is_err() {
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
    ENGINE.with_borrow_mut(|engine| {
        u32::from(resize(&mut engine.source, bytes, 0)
            && resize(&mut engine.target, bytes, 0)
            && resize(&mut engine.words, words, 0.0))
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
        if !valid_shape(width, height, engine.source.len()) {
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
pub extern "C" fn render_inverse(width: usize, height: usize, preset: u32, method: u32, footprint: u32) -> u32 {
    ENGINE.with_borrow_mut(|engine| {
        if !valid_shape(width, height, engine.source.len())
            || preset > 3 || method > 3 || !(1..=2).contains(&footprint)
        {
            return 0;
        }
        engine.counts = raster::inverse(&engine.source, &mut engine.target, width, height, preset, method, footprint);
        1
    })
}
