use std::sync::OnceLock;

type Texel = [f32; 4];

struct Level {
    width: usize,
    height: usize,
    pixels: Vec<Texel>,
}

pub struct Pyramid {
    width: usize,
    height: usize,
    source_len: usize,
    levels: Vec<Level>,
}

struct ColorTables {
    linear: [f32; 256],
    thresholds: [f64; 255],
}

static COLORS: OnceLock<ColorTables> = OnceLock::new();

fn linear_srgb(value: f64) -> f64 {
    if value <= 0.04045 {
        value / 12.92
    } else {
        ((value + 0.055) / 1.055).powf(2.4)
    }
}

fn colors() -> &'static ColorTables {
    COLORS.get_or_init(|| ColorTables {
        linear: std::array::from_fn(|index| linear_srgb(index as f64 / 255.0) as f32),
        thresholds: std::array::from_fn(|index| linear_srgb((index as f64 + 0.5) / 255.0)),
    })
}

impl ColorTables {
    fn decode(&self, source: &[u8], index: usize) -> Texel {
        let offset = index * 4;
        let alpha = f32::from(source[offset + 3]);
        [
            self.linear[source[offset] as usize] * alpha,
            self.linear[source[offset + 1] as usize] * alpha,
            self.linear[source[offset + 2] as usize] * alpha,
            alpha,
        ]
    }

    fn encode_channel(&self, linear: f32) -> u8 {
        let value = f64::from(linear);
        let index = self.thresholds.partition_point(|&threshold| threshold < value);
        if index % 2 == 1 && self.thresholds.get(index) == Some(&value) {
            (index + 1) as u8
        } else {
            index as u8
        }
    }

    fn encode(&self, pixel: Texel) -> [u8; 4] {
        let alpha = pixel[3].round_ties_even() as u8;
        if alpha == 0 {
            return [0; 4];
        }
        [
            self.encode_channel(pixel[0] / pixel[3]),
            self.encode_channel(pixel[1] / pixel[3]),
            self.encode_channel(pixel[2] / pixel[3]),
            alpha,
        ]
    }
}

impl Pyramid {
    pub fn new(source: &[u8], width: usize, height: usize) -> Option<Self> {
        let source_len = width.checked_mul(height)?.checked_mul(4)?;
        if width == 0 || height == 0 || source.len() != source_len {
            return None;
        }

        // The source slice is level zero. Allocate only levels with smaller dimensions.
        let mut levels: Vec<Level> = Vec::new();
        levels.try_reserve_exact(width.max(height).ilog2() as usize + 1).ok()?;
        let (mut previous_width, mut previous_height) = (width, height);
        let mut step = 1;
        let colors = colors();
        while previous_width > 1 || previous_height > 1 {
            let level_width = previous_width.div_ceil(2);
            let level_height = previous_height.div_ceil(2);
            let mut pixels = Vec::new();
            pixels.try_reserve_exact(level_width.checked_mul(level_height)?).ok()?;

            let previous = levels.last();
            for y in 0..level_height {
                for x in 0..level_width {
                    let mut sum = [0.0; 4];
                    let mut area = 0.0;
                    for child_y in 2 * y..(2 * y + 2).min(previous_height) {
                        for child_x in 2 * x..(2 * x + 2).min(previous_width) {
                            // A short edge texel covers fewer original pixels.
                            let child_width = (width - child_x * step).min(step);
                            let child_height = (height - child_y * step).min(step);
                            let weight = (child_width * child_height) as f32;
                            let index = child_y * previous_width + child_x;
                            let texel = match previous {
                                Some(level) => level.pixels[index],
                                None => colors.decode(source, index),
                            };
                            for channel in 0..4 {
                                sum[channel] += weight * texel[channel];
                            }
                            area += weight;
                        }
                    }
                    pixels.push(sum.map(|value| value / area));
                }
            }
            levels.push(Level { width: level_width, height: level_height, pixels });
            (previous_width, previous_height) = (level_width, level_height);
            step *= 2;
        }

        Some(Self { width, height, source_len, levels })
    }

    /// x and y are in original pixel-center coordinates, and the footprint is in source pixels.
    pub fn sample(&self, source: &[u8], x: f64, y: f64, footprint: f64) -> [u8; 4] {
        if source.len() != self.source_len
            || !(x >= -0.5 && x < self.width as f64 - 0.5
                && y >= -0.5 && y < self.height as f64 - 0.5)
        {
            return [0; 4];
        }

        let lod = if footprint > 1.0 {
            footprint.log2().min(self.levels.len() as f64)
        } else {
            0.0
        };
        if lod == 0.0 && x.fract() == 0.0 && y.fract() == 0.0 {
            let index = (y as usize * self.width + x as usize) * 4;
            let alpha = source[index + 3];
            if alpha == 0 {
                return [0; 4];
            }
            return [source[index], source[index + 1], source[index + 2], alpha];
        }

        let lower = lod as usize;
        let fraction = lod.fract() as f32;
        let low_sample = self.sample_level(source, x, y, lower);
        let texel = if fraction == 0.0 {
            low_sample
        } else {
            mix(low_sample, self.sample_level(source, x, y, lower + 1), fraction)
        };
        colors().encode(texel)
    }

    fn sample_level(&self, source: &[u8], x: f64, y: f64, index: usize) -> Texel {
        if index == 0 {
            self.bilinear(x, y, self.width, self.height, 1, |at| colors().decode(source, at))
        } else {
            let level = &self.levels[index - 1];
            self.bilinear(x, y, level.width, level.height, 1 << index, |at| level.pixels[at])
        }
    }

    fn bilinear(
        &self, x: f64, y: f64, width: usize, height: usize, step: usize,
        read: impl Fn(usize) -> Texel,
    ) -> Texel {
        let (x0, x1, dx) = axis(x, self.width, width, step);
        let (y0, y1, dy) = axis(y, self.height, height, step);
        let top = mix(read(y0 * width + x0), read(y0 * width + x1), dx);
        let bottom = mix(read(y1 * width + x0), read(y1 * width + x1), dx);
        mix(top, bottom, dy)
    }
}

fn mix(left: Texel, right: Texel, fraction: f32) -> Texel {
    std::array::from_fn(|channel| left[channel] + fraction * (right[channel] - left[channel]))
}

fn axis(value: f64, full: usize, count: usize, step: usize) -> (usize, usize, f32) {
    let step_size = step as f64;
    let uniform = ((value + 0.5) / step_size - 0.5).max(0.0);
    let first = (uniform as usize).min(count - 1);
    let second = (first + 1).min(count - 1);
    if first == second {
        return (first, second, 0.0);
    }

    let fraction = if second == count - 1 {
        // The last texel can be narrower; use the true distance between its center and the previous one.
        let last_width = (full - second * step) as f64;
        let center = (first * step) as f64 + (step_size - 1.0) / 2.0;
        (value - center) / ((step_size + last_width) / 2.0)
    } else {
        uniform - first as f64
    };
    (first, second, fraction.clamp(0.0, 1.0) as f32)
}

#[cfg(test)]
mod tests {
    use super::Pyramid;

    #[test]
    fn odd_opaque_edges_keep_their_color_at_every_level() {
        let pixel = [42, 123, 205, 255];
        let source = pixel.repeat(15);
        let mip = Pyramid::new(&source, 5, 3).unwrap();
        for footprint in [1.0, 1.5, 2.0, 3.5, 4.0, 8.0, 1e6] {
            for (x, y) in [(-0.49, -0.49), (0.7, 1.3), (4.49, 2.49)] {
                assert_eq!(mip.sample(&source, x, y, footprint), pixel);
            }
        }
        assert_eq!(mip.sample(&source, 4.5, 2.0, 8.0), [0; 4]);
        assert_eq!(mip.sample(&source, f64::NAN, 1.0, 2.0), [0; 4]);
        assert_eq!(mip.sample(&source, 0.0, 2.5, 2.0), [0; 4]);
    }

    #[test]
    fn odd_edge_texels_keep_their_area_in_the_coarsest_level() {
        let source = [
            0, 0, 0, 255,
            0, 0, 0, 255,
            255, 255, 255, 255,
        ];
        let mip = Pyramid::new(&source, 3, 1).unwrap();
        assert_eq!(mip.sample(&source, 1.0, 0.0, 4.0), [156, 156, 156, 255]);
    }

    #[test]
    fn checkerboard_averages_in_linear_light_between_levels() {
        let mut source = Vec::new();
        for y in 0..4 {
            for x in 0..4 {
                let channel = if (x + y) % 2 == 0 { 0 } else { 255 };
                source.extend([channel, channel, channel, 255]);
            }
        }
        let mip = Pyramid::new(&source, 4, 4).unwrap();
        assert_eq!(mip.sample(&source, 0.0, 0.0, 1.0), [0, 0, 0, 255]);
        assert_eq!(mip.sample(&source, 0.0, 0.0, 2.0_f64.sqrt()), [137, 137, 137, 255]);
        assert_eq!(mip.sample(&source, 0.5, 0.5, 2.0), [188, 188, 188, 255]);
    }

    #[test]
    fn hidden_green_does_not_tint_red_in_base_or_mip_levels() {
        let source = [255, 0, 0, 255, 0, 255, 0, 0].repeat(2);
        let mip = Pyramid::new(&source, 2, 2).unwrap();
        assert_eq!(mip.sample(&source, 1.0, 0.0, 1.0), [0; 4]);
        for footprint in [1.0, 1.5, 2.0] {
            assert_eq!(mip.sample(&source, 0.5, 0.0, footprint), [255, 0, 0, 128]);
        }
    }

    #[test]
    fn invalid_dimensions_and_mismatched_source_are_rejected() {
        assert!(Pyramid::new(&[], 0, 1).is_none());
        assert!(Pyramid::new(&[], usize::MAX, 2).is_none());
        assert!(Pyramid::new(&[0; 5], 1, 1).is_none());
        let source = [31, 97, 223, 1];
        let mip = Pyramid::new(&source, 1, 1).unwrap();
        assert_eq!(mip.sample(&source, 0.0, 0.0, 1.0), source);
        assert_eq!(mip.sample(&[], 0.0, 0.0, 1.0), [0; 4]);
    }
}
