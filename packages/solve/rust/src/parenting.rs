//! Port of `parenting.ts`: a prop rides on a joint of its parent's solved pose.

use crate::layout::WORLD_STRIDE as WS;
use crate::limb::{multiply_quaternion, rotate, V3};
use crate::math::{hypot, truthy};

/// The rotation of a column-major matrix at `m[o..]` whose columns may carry scale.
pub fn rigid_rotation(m: &[f64], o: usize) -> [f64; 4] {
    let sx = hypot(&m[o..o + 3]);
    let sy = hypot(&m[o + 4..o + 7]);
    let sz = hypot(&m[o + 8..o + 11]);
    let one = |s: f64| if truthy(s) { s } else { 1.0 };
    let (sx, sy, sz) = (one(sx), one(sy), one(sz));
    let (m00, m10, m20) = (m[o] / sx, m[o + 1] / sx, m[o + 2] / sx);
    let (m01, m11, m21) = (m[o + 4] / sy, m[o + 5] / sy, m[o + 6] / sy);
    let (m02, m12, m22) = (m[o + 8] / sz, m[o + 9] / sz, m[o + 10] / sz);
    let trace = m00 + m11 + m22;
    let out = if trace > 0.0 {
        let s = 0.5 / (trace + 1.0).sqrt();
        [(m21 - m12) * s, (m02 - m20) * s, (m10 - m01) * s, 0.25 / s]
    } else if m00 > m11 && m00 > m22 {
        let s = 2.0 * (1.0 + m00 - m11 - m22).sqrt();
        [0.25 * s, (m01 + m10) / s, (m02 + m20) / s, (m21 - m12) / s]
    } else if m11 > m22 {
        let s = 2.0 * (1.0 + m11 - m00 - m22).sqrt();
        [(m01 + m10) / s, 0.25 * s, (m12 + m21) / s, (m02 - m20) / s]
    } else {
        let s = 2.0 * (1.0 + m22 - m00 - m11).sqrt();
        [(m02 + m20) / s, (m12 + m21) / s, 0.25 * s, (m10 - m01) / s]
    };
    let length = hypot(&out);
    let length = if truthy(length) { length } else { 1.0 };
    [
        out[0] / length,
        out[1] / length,
        out[2] / length,
        out[3] / length,
    ]
}

/// Write a prop root's local translation and rotation into `local[0..7]`: the joint's solved world
/// transform, without its scale, times the offset (position then rotation, 7 slots).
pub fn attach_to_parent(world: &[f64], joint: usize, offset: &[f64], local: &mut [f64]) {
    let turn = rigid_rotation(world, joint * WS);
    let mut point: V3 = [offset[0], offset[1], offset[2]];
    rotate(&mut point, &turn, 1.0);
    let w = joint * WS + 12;
    for i in 0..3 {
        local[i] = world[w + i] + point[i];
    }
    let q = multiply_quaternion(&turn, &offset[3..7]);
    local[3..7].copy_from_slice(&q);
}

/// Ride the pose on a parent: `block` is the parent joint's world matrix (16 slots) then the
/// span's offset (7 slots). The authored and control rotations of the root follow.
pub fn place_on_parent(
    block: &[f64],
    local: &mut [f64],
    authored: &mut [f64],
    control: &mut [f64],
) {
    attach_to_parent(&block[0..16], 0, &block[16..23], local);
    for i in 0..7 {
        authored[i] = local[i];
        control[i] = local[i];
    }
}
