//! Port of `limb.ts`: the two-segment limb solve and the quaternion helpers the rest builds on.
//! Vectors and quaternions are plain arrays and slices; `local` and `world` are the pose's flat
//! arrays (LOCAL_STRIDE and WORLD_STRIDE floats per joint).

use crate::layout::{LOCAL_STRIDE as LS, WORLD_STRIDE as WS};
use crate::math::{clamp, max, min, norm as hypot};

pub type V3 = [f64; 3];

/// `limbRoot`: the joint two parents above `tip`, or -1.
pub fn limb_root(parents: &[i32], tip: usize) -> i32 {
    let middle = parents[tip];
    if middle < 0 {
        -1
    } else {
        parents[middle as usize]
    }
}

pub fn can_solve_limb(parents: &[i32], local: &[f64], tip: usize) -> bool {
    let root = limb_root(parents, tip);
    if root < 0 {
        return false;
    }
    let r = root as usize * LS;
    let m = parents[tip] as usize * LS;
    let t = tip * LS;
    let scale = local[r + 7];
    if !(scale > 0.0)
        || !((local[r + 8] / scale - 1.0).abs() < 1e-6)
        || !((local[r + 9] / scale - 1.0).abs() < 1e-6)
    {
        return false;
    }
    let upper = hypot(&local[m..m + 3]);
    let lower = [
        local[t] * local[m + 7],
        local[t + 1] * local[m + 8],
        local[t + 2] * local[m + 9],
    ];
    upper > 0.0 && hypot(&lower) > 0.0
}

/// Align the two segments to a triangle formed by their lengths and the target distance.
/// `fk` receives the root's and middle's rotations from before the solve when given.
pub fn apply_limb(
    parents: &[i32],
    local: &mut [f64],
    world: &[f64],
    tip: usize,
    goal: V3,
    pole: Option<V3>,
    fk: Option<&mut [f64; 8]>,
) -> bool {
    if !can_solve_limb(parents, local, tip) {
        return false;
    }
    let root = limb_root(parents, tip) as usize;
    let parent = parents[root];
    let r = root * LS;
    let m = parents[tip] as usize * LS;
    let t = tip * LS;

    let mut target = goal;
    if parent >= 0 && !to_parent_space(&mut target, world, parent as usize * WS) {
        return false;
    }
    let mut upper = [0.0; 3];
    let mut lower = [0.0; 3];
    for i in 0..3 {
        target[i] -= local[r + i];
        upper[i] = local[m + i] * local[r + 7];
        lower[i] = local[t + i] * local[m + 7 + i] * local[r + 7];
    }
    rotate(&mut target, &local[r + 3..r + 7], -1.0);
    rotate(&mut lower, &local[m + 3..m + 7], 1.0);
    let a = hypot(&upper);
    let b = hypot(&lower);
    let reach = a + b;
    let epsilon = reach * 1e-12;
    let target_distance = hypot(&target);
    if !(target_distance + reach).is_finite() || a == 0.0 || b == 0.0 {
        return false;
    }
    let mut aim = [0.0; 3];
    let mut elbow = [0.0; 3];
    for i in 0..3 {
        aim[i] = upper[i] + lower[i];
        elbow[i] = target[i] - aim[i];
    }
    if hypot(&elbow) <= epsilon && pole.is_none() {
        return false;
    }

    if !normalize(&mut aim, epsilon) {
        aim = upper;
        normalize(&mut aim, 0.0);
    }
    let mut normal = cross(&aim, &upper);
    if !normalize(&mut normal, epsilon) {
        let mut bend = [0.0; 3];
        bend[1] = if aim[2].abs() > 0.9 { 1.0 } else { 0.0 };
        bend[2] = 1.0 - bend[1];
        normal = cross(&aim, &bend);
        normalize(&mut normal, 0.0);
    }
    if !normalize(&mut target, epsilon) {
        target = aim;
    }
    let transport = from_to(&aim, &target, &normal);
    let mut bend = normal;
    rotate(&mut bend, &transport, 1.0);
    if let Some(pole) = pole {
        let mut p = pole;
        if parent < 0 || to_parent_space(&mut p, world, parent as usize * WS) {
            for i in 0..3 {
                p[i] -= local[r + i];
            }
            rotate(&mut p, &local[r + 3..r + 7], -1.0);
            elbow = cross(&target, &p);
            if normalize(&mut elbow, epsilon) {
                bend = elbow;
            }
        }
    }
    elbow = cross(&bend, &target);

    let distance = max((a - b).abs(), min(reach, target_distance));
    let along = if distance == 0.0 {
        0.0
    } else {
        (distance + ((a - b) / distance) * reach) * 0.5
    };
    let cosine = clamp(along / a, -1.0, 1.0);
    let height = a * (1.0 - cosine * cosine).sqrt();
    for i in 0..3 {
        elbow[i] = target[i] * (cosine * a) + elbow[i] * height;
        target[i] = target[i] * distance - elbow[i];
    }
    rotate(&mut upper, &transport, 1.0);
    let swing = from_to(&upper, &elbow, &bend);
    let root_delta = multiply_quaternion(&swing, &transport);
    rotate(&mut target, &root_delta, -1.0);
    let swing = from_to(&lower, &target, &normal);
    if let Some(fk) = fk {
        fk[..4].copy_from_slice(&local[r + 3..r + 7]);
        fk[4..].copy_from_slice(&local[m + 3..m + 7]);
    }
    let root_rotation = multiply_quaternion(&local[r + 3..r + 7], &root_delta);
    local[r + 3..r + 7].copy_from_slice(&root_rotation);
    let middle_rotation = multiply_quaternion(&swing, &local[m + 3..m + 7]);
    local[m + 3..m + 7].copy_from_slice(&middle_rotation);
    true
}

/// Put `point` in the space of the matrix at `world[o..o + 16]`, undoing its full affine transform.
pub fn to_parent_space(point: &mut V3, world: &[f64], o: usize) -> bool {
    let (ax, ay, az) = (world[o], world[o + 1], world[o + 2]);
    let (bx, by, bz) = (world[o + 4], world[o + 5], world[o + 6]);
    let (cx, cy, cz) = (world[o + 8], world[o + 9], world[o + 10]);
    let x = point[0] - world[o + 12];
    let y = point[1] - world[o + 13];
    let z = point[2] - world[o + 14];
    let nx = by * cz - bz * cy;
    let ny = bz * cx - bx * cz;
    let nz = bx * cy - by * cx;
    let determinant = ax * nx + ay * ny + az * nz;
    if determinant == 0.0 || !determinant.is_finite() {
        return false;
    }
    point[0] = (x * nx + y * ny + z * nz) / determinant;
    point[1] =
        (x * (cy * az - cz * ay) + y * (cz * ax - cx * az) + z * (cx * ay - cy * ax)) / determinant;
    point[2] =
        (x * (ay * bz - az * by) + y * (az * bx - ax * bz) + z * (ax * by - ay * bx)) / determinant;
    true
}

/// The inverse of the linear part of the world matrix at `o`, row-major, or None when singular.
pub fn linear_inverse(world: &[f64], o: usize) -> Option<[f64; 9]> {
    let (ax, ay, az) = (world[o], world[o + 1], world[o + 2]);
    let (bx, by, bz) = (world[o + 4], world[o + 5], world[o + 6]);
    let (cx, cy, cz) = (world[o + 8], world[o + 9], world[o + 10]);
    let (nx, ny, nz) = (by * cz - bz * cy, bz * cx - bx * cz, bx * cy - by * cx);
    let determinant = ax * nx + ay * ny + az * nz;
    if determinant == 0.0 || !determinant.is_finite() {
        return None;
    }
    Some([
        nx / determinant,
        ny / determinant,
        nz / determinant,
        (cy * az - cz * ay) / determinant,
        (cz * ax - cx * az) / determinant,
        (cx * ay - cy * ax) / determinant,
        (ay * bz - az * by) / determinant,
        (az * bx - ax * bz) / determinant,
        (ax * by - ay * bx) / determinant,
    ])
}

/// Scale `v` to unit length unless its length is at most `tolerance`.
fn normalize(v: &mut V3, tolerance: f64) -> bool {
    let length = hypot(v);
    if length <= tolerance {
        return false;
    }
    v[0] /= length;
    v[1] /= length;
    v[2] /= length;
    true
}

pub fn cross(a: &[f64], b: &[f64]) -> V3 {
    [
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    ]
}

/// Unit quaternion that swings `a` onto `b`, with a supplied axis for a half-turn.
fn from_to(a: &V3, b: &V3, normal: &V3) -> [f64; 4] {
    let mut out = cross(a, b);
    let dot = a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    let sin = hypot(&out);
    let half = sin.atan2(dot) * 0.5;
    if sin <= dot.abs() * 1e-12 {
        out = *normal;
    } else {
        normalize(&mut out, 0.0);
    }
    let scale = half.sin();
    [out[0] * scale, out[1] * scale, out[2] * scale, half.cos()]
}

/// Rotate `v` by the quaternion `q` (xyzw); `sign` -1 rotates by its inverse.
pub fn rotate(v: &mut V3, q: &[f64], sign: f64) {
    let (x, y, z, w) = (q[0] * sign, q[1] * sign, q[2] * sign, q[3]);
    let (vx, vy, vz) = (v[0], v[1], v[2]);
    let tx = 2.0 * (y * vz - z * vy);
    let ty = 2.0 * (z * vx - x * vz);
    let tz = 2.0 * (x * vy - y * vx);
    v[0] = vx + w * tx + y * tz - z * ty;
    v[1] = vy + w * ty + z * tx - x * tz;
    v[2] = vz + w * tz + x * ty - y * tx;
}

/// `a × b` as quaternions (xyzw), each given as a slice of at least four.
pub fn multiply_quaternion(a: &[f64], b: &[f64]) -> [f64; 4] {
    let (ax, ay, az, aw) = (a[0], a[1], a[2], a[3]);
    let (bx, by, bz, bw) = (b[0], b[1], b[2], b[3]);
    [
        aw * bx + ax * bw + ay * bz - az * by,
        aw * by - ax * bz + ay * bw + az * bx,
        aw * bz + ax * by - ay * bx + az * bw,
        aw * bw - ax * bx - ay * by - az * bz,
    ]
}
