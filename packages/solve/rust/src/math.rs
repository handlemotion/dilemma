//! Port of `bezierInto`, `hypotInto` and `rotationAxisInto` from core (`curves.ts`, `hypot.ts`).

use crate::f64s;

const DEGREES: f64 = 180.0 / core::f64::consts::PI;

/// V8's `Math.hypot`, step for step, so lengths match bit for bit.
fn hypot(values: &[f64]) -> f64 {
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
    let size = if length != 0.0 && !length.is_nan() { length } else { 1.0 };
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
            t = if next > lo && next < hi { next } else { (lo + hi) / 2.0 };
        }
    }
    let p1 = start + a[4];
    let p2 = end + a[5];
    let u = 1.0 - t;
    u * u * u * start + 3.0 * u * u * t * p1 + 3.0 * u * t * t * p2 + t * t * t * end
}
