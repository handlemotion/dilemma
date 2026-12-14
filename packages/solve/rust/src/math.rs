//! Port of `bezierInto`, `hypotInto` and `rotationAxisInto` from core (`curves.ts`, `hypot.ts`).

use crate::f64s;

const DEGREES: f64 = 180.0 / core::f64::consts::PI;

/// V8's `Math.hypot`, step for step, so lengths match bit for bit.
pub fn hypot(values: &[f64]) -> f64 {
    let mut max = 0.0f64;
    let mut nan = false;
    for v in values {
        let m = v.abs();
        if m.is_nan() {
            nan = true;
        } else if m > max {
            max = m;
        }
    }
    if max == f64::INFINITY {
        return f64::INFINITY;
    }
    if nan {
        return f64::NAN;
    }
    if max == 0.0 {
        return 0.0;
    }
    let mut sum = 0.0f64;
    let mut compensation = 0.0f64;
    for v in values {
        let scaled = v.abs() / max;
        let summand = scaled * scaled - compensation;
        let preliminary = sum + summand;
        compensation = preliminary - sum - summand;
        sum = preliminary;
    }
    sum.sqrt() * max
}

/// `hypotInto(values, offset, count, out, at)` with byte offsets `values` and `out` (slot `at`).
#[no_mangle]
pub unsafe extern "C" fn hypot_into(values: *const f64, count: usize, out: *mut f64) {
    *out = hypot(f64s(values, count));
}

/// `rotationAxisInto(q, o, axis, out, at)`: `q` points at the quaternion, `out` at the slot.
#[no_mangle]
pub unsafe extern "C" fn rotation_axis_into(q: *const f64, axis: u32, out: *mut f64) {
    *out = rotation_axis(f64s(q, 4), axis);
}

pub fn rotation_axis(q: &[f64], axis: u32) -> f64 {
    let length = hypot(&q[..4]);
    let size = if length != 0.0 && !length.is_nan() {
        length
    } else {
        1.0
    };
    let (x, y, z, w) = (q[0] / size, q[1] / size, q[2] / size, q[3] / size);
    let sin_y = (2.0 * (x * z + y * w)).min(1.0).max(-1.0);
    if axis == 1 {
        return sin_y.asin() * DEGREES;
    }
    let regular = sin_y.abs() < 1.0 - 1e-12;
    if axis == 2 {
        return if regular {
            (2.0 * (z * w - x * y)).atan2(1.0 - 2.0 * (y * y + z * z)) * DEGREES
        } else {
            0.0
        };
    }
    let (num, yy) = if regular {
        (2.0 * (x * w - y * z), y * y)
    } else {
        (2.0 * (x * w + y * z), z * z)
    };
    num.atan2(1.0 - 2.0 * (x * x + yy)) * DEGREES
}

/// `bezierInto(args, o, out, at)`: `args` points at the seven arguments, `out` at the slot.
#[no_mangle]
pub unsafe extern "C" fn bezier_into(args: *const f64, out: *mut f64) {
    *out = bezier(f64s(args, 7));
}

pub fn bezier(a: &[f64]) -> f64 {
    let fraction = a[0];
    let start = a[3];
    let end = a[6];
    let x1 = a[1].min(1.0).max(0.0);
    let x2 = 1.0 + a[2].max(-1.0).min(0.0);
    let mut t = fraction;
    if (x1 - 1.0 / 3.0).abs() > 1e-12 || (x2 - 2.0 / 3.0).abs() > 1e-12 {
        let ca = 3.0 * x1 - 3.0 * x2 + 1.0;
        let cb = 3.0 * x2 - 6.0 * x1;
        let cc = 3.0 * x1;
        let mut lo = 0.0f64;
        let mut hi = 1.0f64;
        for _ in 0..40 {
            let error = ((ca * t + cb) * t + cc) * t - fraction;
            if error.abs() < 1e-12 {
                break;
            }
            if error < 0.0 {
                lo = t;
            } else {
                hi = t;
            }
            if hi - lo < 1e-15 {
                break;
            }
            let slope = (3.0 * ca * t + 2.0 * cb) * t + cc;
            let next = if slope > 0.0 { t - error / slope } else { lo };
            t = if next > lo && next < hi {
                next
            } else {
                (lo + hi) / 2.0
            };
        }
    }
    let p1 = start + a[4];
    let p2 = end + a[5];
    let u = 1.0 - t;
    u * u * u * start + 3.0 * u * u * t * p1 + 3.0 * u * t * t * p2 + t * t * t * end
}

/// `Math.max`: NaN in either argument gives NaN, which `f64::max` would swallow.
pub fn max(a: f64, b: f64) -> f64 {
    if a.is_nan() || b.is_nan() {
        f64::NAN
    } else if a > b {
        a
    } else {
        b
    }
}

/// `Math.min`, with NaN propagating.
pub fn min(a: f64, b: f64) -> f64 {
    if a.is_nan() || b.is_nan() {
        f64::NAN
    } else if a < b {
        a
    } else {
        b
    }
}

/// `Math.max(lo, Math.min(hi, x))` for the common clamp, NaN propagating.
pub fn clamp(x: f64, lo: f64, hi: f64) -> f64 {
    max(lo, min(hi, x))
}

/// JS truthiness of a number: false for 0 and NaN.
pub fn truthy(x: f64) -> bool {
    x != 0.0 && !x.is_nan()
}

/// V8's `Math.exp` (fdlibm `e_exp.c`), so the softmin in the body solve rounds the same way.
pub fn exp(x: f64) -> f64 {
    const HALF: [f64; 2] = [0.5, -0.5];
    const LN2_HI: [f64; 2] = [6.93147180369123816490e-01, -6.93147180369123816490e-01];
    const LN2_LO: [f64; 2] = [1.90821492927058770002e-10, -1.90821492927058770002e-10];
    const INV_LN2: f64 = 1.44269504088896338700e+00;
    const P1: f64 = 1.66666666666666019037e-01;
    const P2: f64 = -2.77777777770155933842e-03;
    const P3: f64 = 6.61375632143793436117e-05;
    const P4: f64 = -1.65339022054652515390e-06;
    const P5: f64 = 4.13813679705723846039e-08;
    const O_THRESHOLD: f64 = 7.09782712893383973096e+02;
    const U_THRESHOLD: f64 = -7.45133219101941108420e+02;
    const TWOM1000: f64 = 9.33263618503218878990e-302;

    let bits = x.to_bits();
    let xsb = (bits >> 63) as usize;
    let hx = ((bits >> 32) as u32) & 0x7fff_ffff;
    let (hi, lo, k);
    let mut x = x;
    if hx >= 0x4086_2E42 {
        if hx >= 0x7ff0_0000 {
            if (hx & 0xfffff) | (bits as u32) != 0 {
                return x + x;
            }
            return if xsb == 0 { x } else { 0.0 };
        }
        if x > O_THRESHOLD {
            return f64::INFINITY;
        }
        if x < U_THRESHOLD {
            return 0.0;
        }
    }
    if hx > 0x3fd6_2e42 {
        if hx < 0x3FF0_A2B2 {
            hi = x - LN2_HI[xsb];
            lo = LN2_LO[xsb];
            k = 1 - xsb as i32 - xsb as i32;
        } else {
            k = (INV_LN2 * x + HALF[xsb]) as i32;
            let t = k as f64;
            hi = x - t * LN2_HI[0];
            lo = t * LN2_LO[0];
        }
        x = hi - lo;
    } else if hx < 0x3e30_0000 {
        return 1.0 + x;
    } else {
        k = 0;
        hi = 0.0;
        lo = 0.0;
    }
    let t = x * x;
    let c = x - t * (P1 + t * (P2 + t * (P3 + t * (P4 + t * P5))));
    if k == 0 {
        return 1.0 - ((x * c) / (c - 2.0) - x);
    }
    let y = 1.0 - ((lo - (x * c) / (2.0 - c)) - hi);
    let scale = |y: f64, k: i32| f64::from_bits(y.to_bits().wrapping_add((k as i64 as u64) << 52));
    if k >= -1021 {
        if k == 1024 {
            y * 2.0 * f64::from_bits(0x7fe0_0000_0000_0000)
        } else {
            scale(y, k)
        }
    } else {
        scale(y, k + 1000) * TWOM1000
    }
}

/// The length of a short vector as the square root of its squared sum: a few ulps from `hypot`,
/// without its divisions. Falls back to `hypot` where squaring would overflow or underflow.
pub fn norm(values: &[f64]) -> f64 {
    let mut sum = 0.0;
    for v in values {
        sum += v * v;
    }
    if sum > 1e-280 && sum < 1e280 {
        sum.sqrt()
    } else {
        hypot(values)
    }
}
