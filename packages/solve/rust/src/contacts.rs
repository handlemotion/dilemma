//! Port of `contacts.ts`: sampling a contact track, and the rotation blend.

use crate::layout::{CONTACT_BLEND_IN, CONTACT_BLEND_OUT, CONTACT_STRIDE as CS};
use crate::math::min;

fn ease(t: f64) -> f64 {
    t * t * (3.0 - 2.0 * t)
}

/// Sample the neighboring holds into `out` (position 3, rotation 4) and return how strongly they
/// constrain the effector, from 0 to 1.
pub fn sample_contact(track: &[f64], frame: f64, out: &mut [f64]) -> f64 {
    let mut lo = 0;
    let mut hi = track.len() / CS;
    while lo < hi {
        let middle = (lo + hi) >> 1;
        if track[middle * CS + 1] < frame {
            lo = middle + 1;
        } else {
            hi = middle;
        }
    }
    let next = lo * CS;
    let has_previous = lo > 0;
    let previous = if has_previous { next - CS } else { 0 };
    let next_start = if next < track.len() {
        track[next]
    } else {
        f64::INFINITY
    };
    let previous_end = if has_previous {
        track[previous + 1]
    } else {
        f64::NEG_INFINITY
    };
    if frame >= next_start {
        copy_contact(track, next, out);
        return 1.0;
    }
    let blend_out = if has_previous {
        track[previous + CONTACT_BLEND_OUT]
    } else {
        0.0
    };
    let blend_in = if next < track.len() {
        track[next + CONTACT_BLEND_IN]
    } else {
        0.0
    };
    let gap = next_start - previous_end;
    if gap <= (blend_in + blend_out) / 2.0 {
        let t = ease((frame - previous_end) / gap);
        for axis in 0..3 {
            let from = track[previous + 2 + axis];
            let to = track[next + 2 + axis];
            out[axis] = from + (to - from) * t;
        }
        let blended = blend_rotation(
            &track[previous + 5..previous + 9],
            &track[next + 5..next + 9],
            t,
        );
        out[3..7].copy_from_slice(&blended);
        return 1.0;
    }
    let scale = min(1.0, gap / (blend_in + blend_out));
    let release = blend_out * scale;
    let since_previous = frame - previous_end;
    if since_previous < release {
        copy_contact(track, previous, out);
        return ease(1.0 - since_previous / release);
    }
    let settle = blend_in * scale;
    let until_next = next_start - frame;
    if until_next < settle {
        copy_contact(track, next, out);
        return ease(1.0 - until_next / settle);
    }
    0.0
}

fn copy_contact(track: &[f64], offset: usize, out: &mut [f64]) {
    out.copy_from_slice(&track[offset + 2..offset + 2 + out.len()]);
}

/// Blend the rotation `from` toward `to` by `t`, the short way round, normalized.
pub fn blend_rotation(from: &[f64], to: &[f64], t: f64) -> [f64; 4] {
    let mut dot = 0.0;
    for i in 0..4 {
        dot += from[i] * to[i];
    }
    let weight = if dot < 0.0 { -t } else { t };
    let mut out = [0.0; 4];
    let mut length_squared = 0.0;
    for i in 0..4 {
        let value = (1.0 - t) * from[i] + weight * to[i];
        out[i] = value;
        length_squared += value * value;
    }
    let root = length_squared.sqrt();
    let inverse = 1.0
        / if root == 0.0 || root.is_nan() {
            1.0
        } else {
            root
        };
    for v in out.iter_mut() {
        *v *= inverse;
    }
    out
}
