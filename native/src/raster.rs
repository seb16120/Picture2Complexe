use crate::complex::Complex;
use crate::program::{Program, scratch};
use std::f64::consts::PI;
use std::sync::OnceLock;

#[repr(C)]
#[derive(Default)]
pub struct Counters {
    pub invalid: u32,
    pub outside: u32,
    pub collisions: u32,
}

fn js_round(value: f64) -> f64 {
    let integer = value.floor();
    if value - integer < 0.5 { integer } else { integer + 1.0 }
}

pub fn direct(source: &[u8], target: &mut [u8], width: usize, height: usize, program: Program<'_>) -> Counters {
    let cx = (width - 1) as f64 / 2.0;
    let cy = (height - 1) as f64 / 2.0;
    let scale = width.max(height) as f64 / 2.0;
    let tolerance = 2.0 * f64::EPSILON * scale;
    let mut stack = scratch();
    let mut counts = Counters::default();
    target.fill(0);
    for (index, pixel) in source.chunks_exact(4).enumerate() {
        if pixel[3] == 0 {
            continue;
        }
        let x = (index % width) as f64;
        let y = (index / width) as f64;
        let Some(point) = program.evaluate(Complex::new((x - cx) / scale, (cy - y) / scale), &mut stack) else {
            counts.invalid += 1;
            continue;
        };
        let x = js_round(cx + point.re * scale + tolerance);
        let y = js_round(cy - point.im * scale + tolerance);
        if !(x >= 0.0 && y >= 0.0 && x < width as f64 && y < height as f64) {
            counts.outside += 1;
            continue;
        }
        let next = (y as usize * width + x as usize) * 4;
        if target[next + 3] != 0 {
            counts.collisions += 1;
        } else {
            target[next..next + 4].copy_from_slice(pixel);
        }
    }
    counts
}

const COLOR_BUCKETS: usize = 4096;

struct ColorTables {
    linear: [f64; 256],
    boundaries: [f64; 255],
    lookup: [u8; COLOR_BUCKETS],
}

static COLORS: OnceLock<ColorTables> = OnceLock::new();

fn linear_value(srgb: f64) -> f64 {
    if srgb <= 0.04045 {
        srgb / 12.92
    } else {
        ((srgb + 0.055) / 1.055).powf(2.4)
    }
}

fn colors() -> &'static ColorTables {
    COLORS.get_or_init(|| {
        let boundaries = std::array::from_fn(|value| linear_value((value as f64 + 0.5) / 255.0));
        let mut channel = 0;
        let lookup = std::array::from_fn(|bucket| {
            let start = bucket as f64 / COLOR_BUCKETS as f64;
            while channel < boundaries.len() && boundaries[channel] < start {
                channel += 1;
            }
            channel as u8
        });
        ColorTables {
            linear: std::array::from_fn(|value| linear_value(value as f64 / 255.0)),
            boundaries,
            lookup,
        }
    })
}

impl ColorTables {
    fn srgb(&self, value: f64) -> u8 {
        if value <= 0.0 {
            return 0;
        }
        if value >= 1.0 {
            return 255;
        }
        let slot = (value * COLOR_BUCKETS as f64) as usize;
        let mut channel = self.lookup[slot] as usize;
        // Correct the bucket estimate against the exact half-byte boundaries.
        while let Some(&boundary) = self.boundaries.get(channel) {
            if value < boundary || (value == boundary && channel % 2 == 0) {
                break;
            }
            channel += 1;
        }
        channel as u8
    }
}

fn kernel(method: u32, distance: f64) -> f64 {
    match method {
        0 => (1.5 - distance).clamp(0.0, 1.0),
        1 => (1.0 - distance).max(0.0),
        2 if distance < 1.0 => ((1.5 * distance - 2.5) * distance) * distance + 1.0,
        2 if distance < 2.0 => ((-0.5 * distance + 2.5) * distance - 4.0) * distance + 2.0,
        3 if distance == 0.0 => 1.0,
        3 if distance < 3.0 && distance.fract() != 0.0 => {
            let angle = PI * distance;
            (angle.sin() / angle) * ((angle / 3.0).sin() / (angle / 3.0))
        }
        _ => 0.0,
    }
}

struct Sampler<'a> {
    source: &'a [u8],
    width: usize,
    height: usize,
    method: u32,
    area: bool,
    radius: i32,
    stretch: f64,
    colors: &'static ColorTables,
}

impl<'a> Sampler<'a> {
    fn new(source: &'a [u8], width: usize, height: usize, method: u32, footprint: u32) -> Self {
        let base = [0, 1, 2, 3][method as usize];
        let radius = if method == 0 && footprint == 2 { 2 } else { base * footprint as i32 };
        Self {
            source, width, height, method, radius, area: footprint == 2,
            stretch: if method == 0 { 1.0 } else { f64::from(footprint) },
            colors: colors(),
        }
    }

    fn sample(&self, x: f64, y: f64, pixel: &mut [u8]) -> bool {
        let width = self.width as f64;
        let height = self.height as f64;
        let inside = if self.area {
            x > -1.5 && x < width + 0.5 && y > -1.5 && y < height + 0.5
        } else {
            x >= -0.5 && x < width - 0.5 && y >= -0.5 && y < height - 0.5
        };
        if !inside {
            return false;
        }
        if self.radius == 0 || (!self.area && x.fract() == 0.0 && y.fract() == 0.0) {
            let index = (js_round(y) as usize * self.width + js_round(x) as usize) * 4;
            if self.source[index + 3] != 0 {
                pixel.copy_from_slice(&self.source[index..index + 4]);
            }
            return true;
        }

        let left = x.floor() as i32 + 1 - self.radius;
        let top = y.floor() as i32 + 1 - self.radius;
        let span = (2 * self.radius) as usize;
        let mut horizontal = [0.0; 12];
        let mut vertical = [0.0; 12];
        let mut sum_x = 0.0;
        let mut sum_y = 0.0;
        for tap in 0..span {
            horizontal[tap] = kernel(self.method, (x - f64::from(left + tap as i32)).abs() / self.stretch);
            vertical[tap] = kernel(self.method, (y - f64::from(top + tap as i32)).abs() / self.stretch);
            sum_x += horizontal[tap];
            sum_y += vertical[tap];
        }

        let mut coverage = 0.0;
        let mut red = 0.0;
        let mut green = 0.0;
        let mut blue = 0.0;
        let min_y = 0_i32.max(-top) as usize;
        let max_y = span.min((self.height as i32 - top) as usize);
        let min_x = 0_i32.max(-left) as usize;
        let max_x = span.min((self.width as i32 - left) as usize);
        for (row, &weight_y) in vertical.iter().enumerate().take(max_y).skip(min_y) {
            if weight_y == 0.0 {
                continue;
            }

            let offset = (top + row as i32) as usize * self.width;
            for (column, &weight_x) in horizontal.iter().enumerate().take(max_x).skip(min_x) {
                let index = (offset + (left + column as i32) as usize) * 4;
                let alpha = f64::from(self.source[index + 3]) * weight_x * weight_y;
                coverage += alpha;
                red += self.colors.linear[self.source[index] as usize] * alpha;
                green += self.colors.linear[self.source[index + 1] as usize] * alpha;
                blue += self.colors.linear[self.source[index + 2] as usize] * alpha;
            }
        }

        pixel[3] = (coverage / (sum_x * sum_y)).round_ties_even() as u8;
        if pixel[3] != 0 {
            pixel[0] = self.colors.srgb(red / coverage);
            pixel[1] = self.colors.srgb(green / coverage);
            pixel[2] = self.colors.srgb(blue / coverage);
        }
        true
    }
}

fn snap(coordinate: f64, tolerance: f64) -> f64 {
    let half = js_round(coordinate * 2.0) / 2.0;
    if (coordinate - half).abs() <= tolerance { half } else { coordinate }
}

pub fn inverse(
    source: &[u8], target: &mut [u8], width: usize, height: usize,
    preset: u32, method: u32, footprint: u32,
) -> Counters {
    let cx = (width - 1) as f64 / 2.0;
    let cy = (height - 1) as f64 / 2.0;
    let scale = width.max(height) as f64 / 2.0;
    let tolerance = 2.0 * f64::EPSILON * scale;
    let (sin, cos) = (PI / 6.0).sin_cos();
    let sampler = Sampler::new(source, width, height, method, footprint);
    let mut counts = Counters::default();
    target.fill(0);
    for (index, pixel) in target.chunks_exact_mut(4).enumerate() {
        let x = (index % width) as f64;
        let y = (index / width) as f64;
        let (source_x, source_y) = match preset {
            0 => (x, y),
            1 => (cx + cy - y, cy + x - cx),
            2 => {
                let re = (x - cx) / scale;
                let im = (cy - y) / scale;
                (snap(cx + (re * cos + im * sin) * scale, tolerance),
                 snap(cy - (im * cos - re * sin) * scale, tolerance))
            }
            3 => (2.0 * x - cx, 2.0 * y - cy),
            4 => (2.0 * cx - x, 2.0 * cy - y),
            5 => (cx + y - cy, cy + cx - x),
            6 => (cx + (x - cx) * 0.5, cy + (y - cy) * 0.5),
            _ => unreachable!("validated inverse preset"),
        };
        if !sampler.sample(source_x, source_y, pixel) {
            counts.outside += 1;
        }
    }
    counts
}
