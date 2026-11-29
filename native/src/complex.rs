use std::f64::consts::{FRAC_PI_2, PI};

#[derive(Copy, Clone, Debug, PartialEq)]
pub struct Complex {
    pub re: f64,
    pub im: f64,
}

pub const ZERO: Complex = Complex { re: 0.0, im: 0.0 };
const ONE: Complex = Complex { re: 1.0, im: 0.0 };
const MAX_SAFE_INTEGER: f64 = 9_007_199_254_740_991.0;

impl Complex {
    pub fn new(re: f64, im: f64) -> Self {
        Self { re, im }
    }

    pub fn finite(re: f64, im: f64) -> Option<Self> {
        (re.is_finite() && im.is_finite()).then_some(Self { re, im })
    }

    pub fn neg(self) -> Self {
        Self::new(-self.re, -self.im)
    }

    pub fn conj(self) -> Self {
        Self::new(self.re, -self.im)
    }

    pub fn add(self, rhs: Self) -> Option<Self> {
        Self::finite(self.re + rhs.re, self.im + rhs.im)
    }

    pub fn sub(self, rhs: Self) -> Option<Self> {
        Self::finite(self.re - rhs.re, self.im - rhs.im)
    }

    pub fn mul(self, rhs: Self) -> Option<Self> {
        Self::finite(
            self.re * rhs.re - self.im * rhs.im,
            self.re * rhs.im + self.im * rhs.re,
        )
    }

    pub fn div(self, rhs: Self) -> Option<Self> {
        let scale = rhs.re.abs().max(rhs.im.abs());
        if scale == 0.0 {
            return None;
        }
        let re = rhs.re / scale;
        let im = rhs.im / scale;
        let norm = re * re + im * im;
        let real_weight = re / norm;
        let imag_weight = im / norm;
        let scaled_re = self.re / scale;
        let scaled_im = self.im / scale;
        if scaled_re.is_finite() && scaled_im.is_finite() {
            return Self::finite(
                scaled_re * real_weight + scaled_im * imag_weight,
                scaled_im * real_weight - scaled_re * imag_weight,
            );
        }
        Self::finite(
            (self.re * real_weight + self.im * imag_weight) / scale,
            (self.im * real_weight - self.re * imag_weight) / scale,
        )
    }

    pub fn exp(self) -> Option<Self> {
        let radius = self.re.exp();
        let (sin, cos) = self.im.sin_cos();
        if radius.is_finite() {
            return Self::finite(radius * cos, radius * sin);
        }
        Self::finite(
            cos.signum() * (self.re + cos.abs().ln()).exp(),
            sin.signum() * (self.re + sin.abs().ln()).exp(),
        )
    }

    pub fn log(self) -> Option<Self> {
        let re = self.re.abs();
        let im = self.im.abs();
        let scale = re.max(im);
        if scale == 0.0 {
            return None;
        }
        let ratio = re.min(im) / scale;
        let angle = if self.im == 0.0 && self.re < 0.0 { PI } else { self.im.atan2(self.re) };
        Self::finite(scale.ln() + (ratio * ratio).ln_1p() / 2.0, angle)
    }

    pub fn sqrt(self) -> Option<Self> {
        let scale = self.re.abs().max(self.im.abs());
        if scale == 0.0 {
            return Some(ZERO);
        }
        let re = self.re / scale;
        let im = self.im / scale;
        let part = scale.sqrt() * ((re.hypot(im) + re.abs()) / 2.0).sqrt();
        if self.re >= 0.0 {
            return Self::finite(part, self.im / (2.0 * part));
        }
        Self::finite(self.im.abs() / (2.0 * part), if self.im < 0.0 { -part } else { part })
    }

    pub fn sin(self) -> Option<Self> {
        let (sin, cos) = self.re.sin_cos();
        Self::finite(sin * self.im.cosh(), cos * self.im.sinh())
    }

    pub fn cos(self) -> Option<Self> {
        let (sin, cos) = self.re.sin_cos();
        Self::finite(cos * self.im.cosh(), -sin * self.im.sinh())
    }

    pub fn tan(self) -> Option<Self> {
        let a = self.im.abs();
        let re = self.re.abs();
        let half_turns = (re / FRAC_PI_2).round();
        let at_pole = half_turns <= MAX_SAFE_INTEGER && half_turns % 2.0 == 1.0
            && re == half_turns * FRAC_PI_2;
        let (sin, cosine) = self.re.sin_cos();
        let cos = if at_pole { 0.0 } else { cosine };
        if a <= 1.0 {
            let cosh = self.im.cosh();
            let sinh = self.im.sinh();
            return Self::new(sin * cosh, cos * sinh).div(Self::new(cos * cosh, -sin * sinh));
        }
        let t = (-2.0 * a).exp();
        let denominator = 1.0 + 2.0 * t * (cos * cos - sin * sin) + t * t;
        Self::finite(4.0 * t * sin * cos / denominator, self.im.signum() * (1.0 - t * t) / denominator)
    }

    pub fn abs(self) -> Option<Self> {
        Self::finite(self.re.hypot(self.im), 0.0)
    }

    pub fn pow(self, exponent: Self) -> Option<Self> {
        if self == ZERO {
            return (exponent.im == 0.0 && exponent.re > 0.0).then_some(ZERO);
        }
        if exponent.im == 0.0 && exponent.re.fract() == 0.0 && exponent.re.abs() <= MAX_SAFE_INTEGER {
            let mut factor = if exponent.re < 0.0 { ONE.div(self)? } else { self };
            let mut remaining = exponent.re.abs() as u64;
            let mut product = ONE;
            while remaining != 0 {
                if remaining & 1 != 0 {
                    product = product.mul(factor)?;
                }
                remaining >>= 1;
                if remaining != 0 {
                    factor = factor.mul(factor)?;
                }
            }
            return Some(product);
        }
        if self.im == 0.0 && self.re > 0.0 && exponent.im == 0.0 {
            return Self::finite(self.re.powf(exponent.re), 0.0);
        }
        exponent.mul(self.log()?)?.exp()
    }

    fn down(self, scale: f64) -> Self {
        Self::new(self.re / scale, self.im / scale)
    }

    fn norm_max(self) -> f64 {
        self.re.abs().max(self.im.abs())
    }
}

pub fn mobius(z: Complex, a: Complex, b: Complex, c: Complex, d: Complex) -> Option<Complex> {
    let top_scale = a.norm_max().max(b.norm_max());
    let bottom_scale = c.norm_max().max(d.norm_max());
    if top_scale == 0.0 || bottom_scale == 0.0
        || a.down(top_scale).mul(d.down(bottom_scale))? == b.down(top_scale).mul(c.down(bottom_scale))?
    {
        return None;
    }

    let top = a.mul(z).and_then(|value| value.add(b));
    let bottom = c.mul(z).and_then(|value| value.add(d));
    if let (Some(top), Some(bottom)) = (top, bottom) {
        return top.div(bottom);
    }
    let coefficient_scale = top_scale.max(bottom_scale);
    let input_scale = 1.0_f64.max(z.norm_max());
    let z = z.down(input_scale);
    let top = a.down(coefficient_scale).mul(z)?.add(b.down(coefficient_scale).down(input_scale))?;
    let bottom = c.down(coefficient_scale).mul(z)?.add(d.down(coefficient_scale).down(input_scale))?;
    top.div(bottom)
}
