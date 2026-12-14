//! Port of the clip sampling and world composition in `pose.ts`: key channels, curves, layers,
//! slerp, `computeWorld` and `jointRotation`.

use crate::layout::{CURVE_STRIDE, LOCAL_STRIDE as LS, WORLD_STRIDE as WS};
use crate::limb::multiply_quaternion;
use crate::math::{bezier, norm as hypot, rotation_axis};
use crate::{f64s, raw};

/// A key channel: integer key frames with 3 or 4 values each, or one curve per axis.
#[derive(Clone, Copy)]
pub enum Channel<'a> {
    Keyed {
        frames: &'a [i32],
        values: &'a [f64],
    },
    Curves([&'a [f64]; 3]),
}

impl<'a> Channel<'a> {
    /// Read the channel descriptor at byte offset `ptr`; 0 is no channel.
    /// Words: kind (1 keyed, 2 curves), key count, frames, values, values length (keyed); for curves
    /// words 4 to 9 are three (curve, length) pairs.
    pub unsafe fn read(ptr: usize) -> Option<Self> {
        if ptr == 0 {
            return None;
        }
        let w = f64s(ptr as *const f64, 10);
        let u = |i: usize| w[i] as usize;
        Some(if w[0] == 1.0 {
            Channel::Keyed {
                frames: raw(u(2), u(1)),
                values: raw(u(3), u(4)),
            }
        } else {
            Channel::Curves([raw(u(4), u(5)), raw(u(6), u(7)), raw(u(8), u(9))])
        })
    }

    pub fn is_curves(&self) -> bool {
        matches!(self, Channel::Curves(_))
    }
}

pub struct Layer<'a> {
    pub additive: bool,
    pub weight: f64,
    pub tracks: &'a [f64],
}

impl<'a> Layer<'a> {
    pub unsafe fn read(ptr: usize) -> Self {
        let w = f64s(ptr as *const f64, 4);
        Layer {
            additive: w[0] != 0.0,
            weight: w[1],
            tracks: raw(w[3] as usize, w[2] as usize),
        }
    }
}

pub struct Track<'a> {
    pub joint: usize,
    pub translations: Option<Channel<'a>>,
    pub rotations: Option<Channel<'a>>,
    pub scales: Option<Channel<'a>>,
}

impl<'a> Track<'a> {
    pub unsafe fn read(ptr: f64) -> Self {
        let w = f64s(ptr as usize as *const f64, 4);
        Track {
            joint: w[0] as usize,
            translations: Channel::read(w[1] as usize),
            rotations: Channel::read(w[2] as usize),
            scales: Channel::read(w[3] as usize),
        }
    }
}

/// The unmuted stored layers bottom to top, then the editing pass.
pub fn sample_clip(layers: &[f64], tracks: &[f64], frame: f64, local: &mut [f64]) {
    for &ptr in layers {
        let layer = unsafe { Layer::read(ptr as usize) };
        if layer.weight == 0.0 {
            continue;
        }
        if layer.additive {
            add_tracks(&layer, frame, local);
        } else if layer.weight == 1.0 {
            sample_tracks(layer.tracks, frame, local);
        } else {
            blend_tracks(&layer, frame, local);
        }
    }
    sample_tracks(tracks, frame, local);
}

fn sample_tracks(tracks: &[f64], frame: f64, local: &mut [f64]) {
    for &ptr in tracks {
        let track = unsafe { Track::read(ptr) };
        let o = track.joint * LS;
        if let Some(c) = track.translations {
            sample_channel(&c, frame, local, o, false);
        }
        if let Some(c) = track.rotations {
            sample_channel(&c, frame, local, o + 3, true);
        }
        if let Some(c) = track.scales {
            sample_channel(&c, frame, local, o + 7, false);
        }
    }
}

/// An override layer below full weight: blend each keyed channel from the pose below to its own.
fn blend_tracks(layer: &Layer, frame: f64, local: &mut [f64]) {
    let weight = layer.weight;
    let mut value = [0.0f64; 8];
    for &ptr in layer.tracks {
        let track = unsafe { Track::read(ptr) };
        let o = track.joint * LS;
        for offset in [0usize, 7] {
            let channel = if offset != 0 {
                track.scales
            } else {
                track.translations
            };
            let Some(channel) = channel else { continue };
            value[4..7].copy_from_slice(&local[o + offset..o + offset + 3]);
            sample_channel(&channel, frame, &mut value, 4, false);
            for i in 0..3 {
                let below = local[o + offset + i];
                local[o + offset + i] = below + (value[4 + i] - below) * weight;
            }
        }
        let Some(rotations) = track.rotations else {
            continue;
        };
        value[..4].copy_from_slice(&local[o + 3..o + 7]);
        value[4..].copy_from_slice(&local[o + 3..o + 7]);
        sample_channel(&rotations, frame, &mut value, 4, true);
        let blended = slerp(&value[..4], &value[4..], weight);
        local[o + 3..o + 7].copy_from_slice(&blended);
    }
}

/// An additive layer offsets the pose below: translation adds, rotation turns after the rotation
/// below and scale multiplies. Unkeyed axes hold no offset, and the weight scales the offset.
fn add_tracks(layer: &Layer, frame: f64, local: &mut [f64]) {
    let weight = layer.weight;
    let mut value = [0.0f64; 8];
    for &ptr in layer.tracks {
        let track = unsafe { Track::read(ptr) };
        let o = track.joint * LS;
        if let Some(c) = track.translations {
            value[4..7].fill(0.0);
            sample_channel(&c, frame, &mut value, 4, false);
            for i in 0..3 {
                local[o + i] += value[4 + i] * weight;
            }
        }
        if let Some(c) = track.scales {
            value[4..7].fill(1.0);
            sample_channel(&c, frame, &mut value, 4, false);
            for i in 0..3 {
                local[o + 7 + i] *= 1.0 + (value[4 + i] - 1.0) * weight;
            }
        }
        if let Some(c) = track.rotations {
            value = [0.0; 8];
            value[3] = 1.0;
            value[7] = 1.0;
            sample_channel(&c, frame, &mut value, 4, true);
            if weight != 1.0 {
                let blended = slerp(&value[..4], &value[4..], weight);
                value[4..].copy_from_slice(&blended);
            }
            let turned = multiply_quaternion(&local[o + 3..o + 7], &value[4..]);
            local[o + 3..o + 7].copy_from_slice(&turned);
        }
    }
}

/// Sample a vector channel, or with `rotation` a quaternion one, into `out` at `offset`.
pub fn sample_channel(
    channel: &Channel,
    frame: f64,
    out: &mut [f64],
    offset: usize,
    rotation: bool,
) {
    match channel {
        Channel::Curves(curves) => {
            if rotation {
                let mut angles = [0.0; 3];
                for axis in 0..3 {
                    angles[axis] = match sample_curve(curves[axis], frame) {
                        Some(v) => v,
                        None => rotation_axis(&out[offset..offset + 4], axis as u32),
                    };
                }
                let half_radians = core::f64::consts::PI / 360.0;
                let (ax, ay, az) = (
                    angles[0] * half_radians,
                    angles[1] * half_radians,
                    angles[2] * half_radians,
                );
                let (sx, sy, sz) = (ax.sin(), ay.sin(), az.sin());
                let (cx, cy, cz) = (ax.cos(), ay.cos(), az.cos());
                out[offset] = sx * cy * cz + cx * sy * sz;
                out[offset + 1] = cx * sy * cz - sx * cy * sz;
                out[offset + 2] = cx * cy * sz + sx * sy * cz;
                out[offset + 3] = cx * cy * cz - sx * sy * sz;
            } else {
                for axis in 0..3 {
                    if let Some(v) = sample_curve(curves[axis], frame) {
                        out[offset + axis] = v;
                    }
                }
            }
        }
        Channel::Keyed { frames, values } => {
            let n = frames.len();
            if n == 0 {
                return;
            }
            let (a, b, t);
            if frame <= frames[0] as f64 {
                a = 0;
                b = 0;
                t = 0.0;
            } else if frame >= frames[n - 1] as f64 {
                a = n - 1;
                b = n - 1;
                t = 0.0;
            } else {
                let (mut lo, mut hi) = (0, n - 1);
                while hi - lo > 1 {
                    let mid = (lo + hi) >> 1;
                    if frames[mid] as f64 <= frame {
                        lo = mid;
                    } else {
                        hi = mid;
                    }
                }
                a = lo;
                b = hi;
                t = (frame - frames[a] as f64) / (frames[b] as f64 - frames[a] as f64);
            }
            if rotation {
                let q = slerp(&values[a * 4..a * 4 + 4], &values[b * 4..b * 4 + 4], t);
                out[offset..offset + 4].copy_from_slice(&q);
                return;
            }
            let (ia, ib) = (a * 3, b * 3);
            for i in 0..3 {
                out[offset + i] = values[ia + i] + (values[ib + i] - values[ia + i]) * t;
            }
        }
    }
}

/// A curve's value at `frame`, or None when it has no keys.
pub fn sample_curve(data: &[f64], frame: f64) -> Option<f64> {
    if data.is_empty() {
        return None;
    }
    if frame <= data[0] {
        return Some(data[1]);
    }
    let (mut lo, mut hi) = (0, data.len() / CURVE_STRIDE);
    while hi - lo > 1 {
        let mid = (lo + hi) >> 1;
        if data[mid * CURVE_STRIDE] <= frame {
            lo = mid;
        } else {
            hi = mid;
        }
    }
    let a = lo * CURVE_STRIDE;
    let b = hi * CURVE_STRIDE;
    let start = data[a + 1];
    let mode = data[a + 2];
    if b == data.len() || frame == data[a] || mode == 0.0 {
        return Some(start);
    }
    let end = data[b + 1];
    let span = data[b] - data[a];
    let t = (frame - data[a]) / span;
    if mode == 1.0 {
        return Some(start + (end - start) * t);
    }
    Some(bezier(&[
        t,
        data[a + 5] / span,
        data[b + 3] / span,
        start,
        data[a + 6],
        data[b + 4],
        end,
    ]))
}

/// Shortest-arc quaternion slerp from `a` to `b` by `t`, normalized.
pub fn slerp(a: &[f64], b: &[f64], t: f64) -> [f64; 4] {
    let (ax, ay, az, aw) = (a[0], a[1], a[2], a[3]);
    let (mut bx, mut by, mut bz, mut bw) = (b[0], b[1], b[2], b[3]);
    let mut cos = ax * bx + ay * by + az * bz + aw * bw;
    if cos < 0.0 {
        cos = -cos;
        bx = -bx;
        by = -by;
        bz = -bz;
        bw = -bw;
    }
    let _ = cos;
    let difference = hypot(&[ax - bx, ay - by, az - bz, aw - bw]);
    let sum = hypot(&[ax + bx, ay + by, az + bz, aw + bw]);
    let theta = 2.0 * difference.atan2(sum);
    let (wa, wb);
    if theta < 1e-9 {
        wa = 1.0 - t;
        wb = t;
    } else {
        let sin = theta.sin();
        wa = ((1.0 - t) * theta).sin() / sin;
        wb = (t * theta).sin() / sin;
    }
    normalize_quaternion([
        ax * wa + bx * wb,
        ay * wa + by * wb,
        az * wa + bz * wb,
        aw * wa + bw * wb,
    ])
}

/// Scale a quaternion to unit length, leaving a zero quaternion as it is.
pub fn normalize_quaternion(q: [f64; 4]) -> [f64; 4] {
    let length = hypot(&q);
    let length = if length == 0.0 || length.is_nan() {
        1.0
    } else {
        length
    };
    [q[0] / length, q[1] / length, q[2] / length, q[3] / length]
}

/// World matrix per joint = parent world × local TRS, column-major. With `joints`, recompose only
/// `joints[start..end)`, listed parents first.
pub fn compute_world(
    parents: &[i32],
    local: &[f64],
    world: &mut [f64],
    joints: Option<&[i32]>,
    start: usize,
    end: usize,
) {
    for k in start..end {
        let i = match joints {
            Some(j) => j[k] as usize,
            None => k,
        };
        let w = i * WS;
        compose_trs(&local[i * LS..i * LS + LS], &mut world[w..w + WS]);
        let p = parents[i];
        if p >= 0 {
            let p = p as usize * WS;
            let mut a = [0.0; 16];
            a.copy_from_slice(&world[p..p + 16]);
            for col in 0..4 {
                let c = w + col * 4;
                let (b0, b1, b2, b3) = (world[c], world[c + 1], world[c + 2], world[c + 3]);
                for row in 0..4 {
                    world[c + row] =
                        a[row] * b0 + a[4 + row] * b1 + a[8 + row] * b2 + a[12 + row] * b3;
                }
            }
        }
    }
}

/// Recompose every joint.
pub fn compute_world_all(parents: &[i32], local: &[f64], world: &mut [f64]) {
    compute_world(parents, local, world, None, 0, parents.len());
}

fn compose_trs(s: &[f64], o: &mut [f64]) {
    let (tx, ty, tz) = (s[0], s[1], s[2]);
    let (x, y, z, w) = (s[3], s[4], s[5], s[6]);
    let (sx, sy, sz) = (s[7], s[8], s[9]);
    let (x2, y2, z2) = (x + x, y + y, z + z);
    let (xx, xy, xz) = (x * x2, x * y2, x * z2);
    let (yy, yz, zz) = (y * y2, y * z2, z * z2);
    let (wx, wy, wz) = (w * x2, w * y2, w * z2);
    o[0] = (1.0 - (yy + zz)) * sx;
    o[1] = (xy + wz) * sx;
    o[2] = (xz - wy) * sx;
    o[3] = 0.0;
    o[4] = (xy - wz) * sy;
    o[5] = (1.0 - (xx + zz)) * sy;
    o[6] = (yz + wx) * sy;
    o[7] = 0.0;
    o[8] = (xz + wy) * sz;
    o[9] = (yz - wx) * sz;
    o[10] = (1.0 - (xx + yy)) * sz;
    o[11] = 0.0;
    o[12] = tx;
    o[13] = ty;
    o[14] = tz;
    o[15] = 1.0;
}

/// The rotation of `joint` in world space: its local rotations multiplied up the chain.
pub fn joint_rotation(parents: &[i32], local: &[f64], joint: i32) -> [f64; 4] {
    let mut out = [0.0, 0.0, 0.0, 1.0];
    let mut i = joint;
    while i >= 0 {
        let o = i as usize * LS + 3;
        out = multiply_quaternion(&local[o..o + 4], &out);
        i = parents[i as usize];
    }
    normalize_quaternion(out)
}
