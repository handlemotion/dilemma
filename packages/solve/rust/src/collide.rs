//! Port of `collide.ts`: collisions applied after the pose solve. A collision keeps parts of a
//! character out of the ground or another object's shape, and a wrap curls chains in until they
//! touch it. The descriptor arrives from JS (see `wasm-pose.ts`); nothing allocates.

use crate::layout::{CURVE_STRIDE as CS, LOCAL_STRIDE as LS, WORLD_STRIDE as WS};
use crate::limb::{apply_limb, multiply_quaternion};
use crate::sample::{compute_world, compute_world_all, joint_rotation};
use crate::{f64s, raw};

/// Words of a collision descriptor, see `Collision::read`.
pub const COLLISION_WORDS: usize = 21;
/// Words of a collider block: present, shape (1 box, 2 sphere), then its 16 world slots.
pub const COLLIDER_WORDS: usize = 18;

const SAMPLES: [f64; 4] = [0.25, 0.5, 0.75, 1.0];
/// A segment that runs past a chain's tip is this long, against the joint's own bone.
const TIP_LENGTH: f64 = 0.8;
const MAX_PUSH: f64 = (150.0 * core::f64::consts::PI) / 180.0;
const MAX_WRAP: f64 = (110.0 * core::f64::consts::PI) / 180.0;
const STEP: f64 = (3.0 * core::f64::consts::PI) / 180.0;
const BISECTIONS: usize = 12;
/// A part closer than a micrometer into the surface counts as touching, not inside.
const CLEAR: f64 = 1e-6;

#[derive(Clone, Copy)]
pub struct Collision<'a> {
    pub object: bool,
    pub height: f64,
    pub wrap: bool,
    pub thickness: f64,
    pub weight: &'a [f64],
    pub whole: bool,
    pub shape: u32,
    pub limbs: &'a [i32],
    pub limb_clearances: &'a [f64],
    pub limb_joints: &'a [i32],
    pub limb_starts: &'a [i32],
    pub hinges: &'a [i32],
    pub ends: &'a [i32],
    pub curls: &'a [u8],
    pub axes: &'a [f64],
    pub clearances: &'a [f64],
    pub hinge_joints: &'a [i32],
    pub hinge_starts: &'a [i32],
}

impl<'a> Collision<'a> {
    pub unsafe fn read(ptr: usize) -> Self {
        let w = f64s(ptr as *const f64, COLLISION_WORDS);
        let u = |i: usize| w[i] as usize;
        let (limbs, hinges) = (u(9), u(14));
        let limb_starts: &[i32] = raw(u(12), limbs + 1);
        let hinge_starts: &[i32] = raw(u(20), hinges + 1);
        Collision {
            object: w[0] != 0.0,
            height: w[1],
            wrap: w[2] != 0.0,
            thickness: w[3],
            weight: raw(u(4), u(5) * CS),
            whole: w[6] != 0.0,
            shape: w[7] as u32,
            limbs: raw(u(8), limbs),
            limb_clearances: raw(u(10), limbs),
            limb_joints: raw(u(11), limb_starts[limbs] as usize),
            limb_starts,
            hinges: raw(u(13), hinges),
            ends: raw(u(15), hinges),
            curls: raw(u(16), hinges),
            axes: raw(u(17), hinges * 3),
            clearances: raw(u(18), hinges * 2),
            hinge_joints: raw(u(19), hinge_starts[hinges] as usize),
            hinge_starts,
        }
    }
}

/// Everything the collisions of one frame pass each other.
struct Ctx {
    kind: u8,
    center: [f64; 3],
    axes: [f64; 9],
    half: [f64; 3],
    radius: f64,
    level: f64,
    /// The signed distance of `distance_at`, then the outward normal.
    hit: [f64; 4],
    point: [f64; 3],
    joint: [f64; 3],
    segment: [f64; 12],
    radii: [f64; 4],
    axis: [f64; 3],
    weight: f64,
    depth: f64,
    found: bool,
    best: f64,
    best_depth: f64,
    reach: f64,
}

/// Apply `collisions` to the pose; `colliders` holds a block per collision. `fk` is the pose's
/// limb record, which a pushed limb overwrites. Returns whether the pose changed.
pub fn collide(
    parents: &[i32],
    local: &mut [f64],
    world: &mut [f64],
    fk: &mut [f64; 8],
    ik_tip: i32,
    descriptors: &[f64],
    frame: f64,
    colliders: &[f64],
) -> bool {
    let mut x = Ctx {
        kind: 0,
        center: [0.0; 3],
        axes: [0.0; 9],
        half: [0.0; 3],
        radius: 0.0,
        level: 0.0,
        hit: [0.0; 4],
        point: [0.0; 3],
        joint: [0.0; 3],
        segment: [0.0; 12],
        radii: [0.0; 4],
        axis: [0.0; 3],
        weight: 0.0,
        depth: 0.0,
        found: false,
        best: 0.0,
        best_depth: 0.0,
        reach: 0.0,
    };
    let mut changed = false;
    for c in 0..descriptors.len() {
        // SAFETY: JS wrote each descriptor with `Collision::read`'s layout.
        let collision = &unsafe { Collision::read(descriptors[c] as usize) };
        x.weight = sample_weight(collision.weight, frame);
        if !(x.weight > 0.0) {
            continue;
        }
        if !collision.object {
            x.kind = 0;
            x.level = collision.height;
        } else {
            let block = &colliders[c * COLLIDER_WORDS..(c + 1) * COLLIDER_WORDS];
            if block[0] == 0.0 {
                continue;
            }
            x.read_collider(block[1] as u8, &block[2..18]);
        }
        if collision.whole {
            if x.lift_whole(parents, local, world, collision) {
                changed = true;
            }
            continue;
        }
        for l in 0..collision.limbs.len() {
            if x.push_limb(parents, local, world, fk, ik_tip, collision, l) {
                changed = true;
            }
        }
        for h in 0..collision.hinges.len() {
            if x.turn_hinge(parents, local, world, collision, h) {
                changed = true;
            }
        }
    }
    changed
}

fn sample_weight(data: &[f64], frame: f64) -> f64 {
    if data.is_empty() {
        return 1.0;
    }
    let n = data.len() / CS;
    let mut value = data[1];
    for k in 0..n {
        let o = k * CS;
        if data[o] > frame {
            if k > 0 && data[o - CS + 2] != 0.0 {
                let a = o - CS;
                let t = (frame - data[a]) / (data[o] - data[a]);
                value = data[a + 1] + (data[o + 1] - data[a + 1]) * t;
            }
            break;
        }
        value = data[o + 1];
    }
    crate::math::min(1.0, crate::math::max(0.0, value))
}

impl Ctx {
    /// A target object's box or sphere from its root's world matrix.
    fn read_collider(&mut self, shape: u8, m: &[f64]) {
        self.kind = if shape == 1 { 1 } else { 2 };
        self.center = [m[12], m[13], m[14]];
        let mut product = 1.0;
        for column in 0..3 {
            let c = column * 4;
            let length = (m[c] * m[c] + m[c + 1] * m[c + 1] + m[c + 2] * m[c + 2]).sqrt();
            let safe = if crate::math::truthy(length) {
                length
            } else {
                1.0
            };
            for i in 0..3 {
                self.axes[column * 3 + i] = m[c + i] / safe;
            }
            self.half[column] = length * 0.5;
            product *= length * 0.5;
        }
        self.radius = product.cbrt();
    }

    /// The signed distance from `point` to the surface, and its outward normal, into `hit`.
    fn distance_at(&mut self) {
        let h = &mut self.hit;
        if self.kind == 0 {
            *h = [self.point[1] - self.level, 0.0, 1.0, 0.0];
            return;
        }
        let dx = self.point[0] - self.center[0];
        let dy = self.point[1] - self.center[1];
        let dz = self.point[2] - self.center[2];
        if self.kind == 2 {
            let length = (dx * dx + dy * dy + dz * dz).sqrt();
            h[0] = length - self.radius;
            if length > 1e-12 {
                h[1] = dx / length;
                h[2] = dy / length;
                h[3] = dz / length;
            } else {
                h[1] = 0.0;
                h[2] = 1.0;
                h[3] = 0.0;
            }
            return;
        }
        let mut outside = 0.0;
        let mut inside = f64::NEG_INFINITY;
        let (mut face, mut face_sign) = (0, 1.0);
        let (mut nx, mut ny, mut nz) = (0.0, 0.0, 0.0);
        for a in 0..3 {
            let u = a * 3;
            let ax = &self.axes[u..u + 3];
            let q = dx * ax[0] + dy * ax[1] + dz * ax[2];
            let past = q.abs() - self.half[a];
            let sign = if q < 0.0 { -1.0 } else { 1.0 };
            if past > 0.0 {
                outside += past * past;
                nx += ax[0] * sign * past;
                ny += ax[1] * sign * past;
                nz += ax[2] * sign * past;
            }
            if past > inside {
                inside = past;
                face = a;
                face_sign = sign;
            }
        }
        if outside > 0.0 {
            let length = outside.sqrt();
            *h = [length, nx / length, ny / length, nz / length];
            return;
        }
        let u = face * 3;
        *h = [
            inside,
            self.axes[u] * face_sign,
            self.axes[u + 1] * face_sign,
            self.axes[u + 2] * face_sign,
        ];
    }

    /// Lift a rigid object so its lowest point sits on the ground. Objects only meet the ground.
    fn lift_whole(
        &mut self,
        parents: &[i32],
        local: &mut [f64],
        world: &mut [f64],
        collision: &Collision,
    ) -> bool {
        if collision.object {
            return false;
        }
        let m = &world[..];
        let mut product = 1.0;
        let mut boxed = 0.0;
        for column in 0..3 {
            let c = column * 4;
            let length = (m[c] * m[c] + m[c + 1] * m[c + 1] + m[c + 2] * m[c + 2]).sqrt();
            boxed += m[c + 1].abs() * 0.5;
            product *= length * 0.5;
        }
        let reach = if collision.shape == 2 {
            product.cbrt()
        } else {
            boxed
        };
        let depth = collision.height + collision.thickness - (m[13] - reach);
        if !(depth > CLEAR) {
            return false;
        }
        local[1] += depth * self.weight;
        compute_world_all(parents, local, world);
        true
    }

    /// Move a limb's hand or foot out of the surface and solve the limb to it.
    fn push_limb(
        &mut self,
        parents: &[i32],
        local: &mut [f64],
        world: &mut [f64],
        fk: &mut [f64; 8],
        ik_tip: i32,
        collision: &Collision,
        limb: usize,
    ) -> bool {
        let tip = collision.limbs[limb] as usize;
        let o = tip * WS + 12;
        self.point = [world[o], world[o + 1], world[o + 2]];
        self.distance_at();
        let depth = collision.thickness + collision.limb_clearances[limb] - self.hit[0];
        if !(depth > CLEAR) {
            return false;
        }
        let step = depth * self.weight;
        let target = [
            self.point[0] + self.hit[1] * step,
            self.point[1] + self.hit[2] * step,
            self.point[2] + self.hit[3] * step,
        ];
        let rotation = joint_rotation(parents, local, tip as i32);
        if !apply_limb(
            parents,
            local,
            world,
            tip,
            target,
            None,
            if tip as i32 == ik_tip { Some(fk) } else { None },
        ) {
            return false;
        }
        let start = collision.limb_starts[limb] as usize;
        let end = collision.limb_starts[limb + 1] as usize;
        compute_world(
            parents,
            local,
            world,
            Some(collision.limb_joints),
            start,
            end,
        );
        // The hand or foot keeps the world rotation it had: its new local rotation is P⁻¹ R.
        let p = joint_rotation(parents, local, parents[tip]);
        let turn = [-p[0], -p[1], -p[2], p[3]];
        let q = multiply_quaternion(&turn, &rotation);
        local[tip * LS + 3..tip * LS + 7].copy_from_slice(&q);
        compute_world(
            parents,
            local,
            world,
            Some(collision.limb_joints),
            start,
            end,
        );
        true
    }

    /// Turn one hinge so its segment clears the surface or, for a wrapping chain, touches it.
    fn turn_hinge(
        &mut self,
        parents: &[i32],
        local: &mut [f64],
        world: &mut [f64],
        collision: &Collision,
        h: usize,
    ) -> bool {
        let index = collision.hinges[h] as usize;
        let end = collision.ends[h];
        let o = index * WS;
        self.joint = [world[o + 12], world[o + 13], world[o + 14]];
        let mut bone = [0.0; 3];
        for i in 0..3 {
            if end >= 0 {
                bone[i] = world[end as usize * WS + 12 + i] - self.joint[i];
            } else {
                let l = index * LS;
                bone[i] = (world[o + i] * local[l]
                    + world[o + 4 + i] * local[l + 1]
                    + world[o + 8 + i] * local[l + 2])
                    * TIP_LENGTH;
            }
        }
        let length = (bone[0] * bone[0] + bone[1] * bone[1] + bone[2] * bone[2]).sqrt();
        if !(length > 1e-9) {
            return false;
        }
        let near = collision.clearances[h * 2];
        let far = collision.clearances[h * 2 + 1];
        // Too far from the surface to touch it at any angle: every sample stays within the
        // segment's length of the joint, and the distance changes no faster than the point moves.
        self.point = self.joint;
        self.distance_at();
        if self.hit[0] > length + collision.thickness + near.max(far) + 1e-9 {
            return false;
        }
        self.reach = length;
        for s in 0..4 {
            let t = SAMPLES[s];
            for i in 0..3 {
                self.segment[s * 3 + i] = bone[i] * t;
            }
            self.radii[s] = collision.thickness + near + (far - near) * t;
        }
        // The deepest point decides which way is out.
        self.depth_at(0.0);
        let start = self.depth;
        let curls = collision.curls[h] == 1;
        let wrapping = collision.wrap && curls;
        if start <= CLEAR && !wrapping {
            return false;
        }
        let a = h * 3;
        let anatomical = collision.axes[a] != 0.0
            || collision.axes[a + 1] != 0.0
            || collision.axes[a + 2] != 0.0;
        let hit = self.hit;
        if anatomical {
            for i in 0..3 {
                self.axis[i] = world[o + i] * collision.axes[a]
                    + world[o + 4 + i] * collision.axes[a + 1]
                    + world[o + 8 + i] * collision.axes[a + 2];
            }
        } else {
            self.axis = [
                bone[1] * hit[3] - bone[2] * hit[2],
                bone[2] * hit[1] - bone[0] * hit[3],
                bone[0] * hit[2] - bone[1] * hit[1],
            ];
        }
        let mut size = (self.axis[0] * self.axis[0]
            + self.axis[1] * self.axis[1]
            + self.axis[2] * self.axis[2])
            .sqrt();
        if !(size > length * 1e-6) {
            // The segment points straight into the surface: any axis across it turns it out.
            let pick = bone[0].abs() < bone[1].abs();
            self.axis = if pick {
                [0.0, bone[2], -bone[1]]
            } else {
                [-bone[2], 0.0, bone[0]]
            };
            size = (self.axis[0] * self.axis[0]
                + self.axis[1] * self.axis[1]
                + self.axis[2] * self.axis[2])
                .sqrt();
            if !(size > 0.0) {
                return false;
            }
        }
        for i in 0..3 {
            self.axis[i] /= size;
        }
        let ax = self.axis;
        let along = (ax[1] * bone[2] - ax[2] * bone[1]) * hit[1]
            + (ax[2] * bone[0] - ax[0] * bone[2]) * hit[2]
            + (ax[0] * bone[1] - ax[1] * bone[0]) * hit[3];
        let out = if along >= 0.0 { 1.0 } else { -1.0 };
        if start > CLEAR {
            self.search(out, MAX_PUSH, false);
            if !self.found && anatomical {
                self.search(-out, MAX_PUSH, false);
            }
            if !self.found {
                self.found = self.best_depth < start;
            }
            if !self.found {
                return false;
            }
        } else {
            self.search(if anatomical { 1.0 } else { -out }, MAX_WRAP, true);
            if !self.found {
                return false;
            }
        }
        let angle = self.best * self.weight;
        if angle == 0.0 {
            return false;
        }
        // The world turn about the joint, in its parent's frame, before its local rotation.
        let parent = parents[index];
        if parent >= 0 {
            let p = parent as usize * WS;
            let mut point = [0.0; 3];
            for column in 0..3 {
                let c = p + column * 4;
                let s = (world[c] * world[c]
                    + world[c + 1] * world[c + 1]
                    + world[c + 2] * world[c + 2])
                    .sqrt();
                let s = if crate::math::truthy(s) { s } else { 1.0 };
                point[column] = (world[c] * self.axis[0]
                    + world[c + 1] * self.axis[1]
                    + world[c + 2] * self.axis[2])
                    / s;
            }
            let size = (point[0] * point[0] + point[1] * point[1] + point[2] * point[2]).sqrt();
            let size = if crate::math::truthy(size) { size } else { 1.0 };
            for i in 0..3 {
                self.axis[i] = point[i] / size;
            }
        }
        let sine = (angle / 2.0).sin();
        let turn = [
            self.axis[0] * sine,
            self.axis[1] * sine,
            self.axis[2] * sine,
            (angle / 2.0).cos(),
        ];
        let l = index * LS + 3;
        let q = multiply_quaternion(&turn, &local[l..l + 4]);
        local[l..l + 4].copy_from_slice(&q);
        compute_world(
            parents,
            local,
            world,
            Some(collision.hinge_joints),
            collision.hinge_starts[h] as usize,
            collision.hinge_starts[h + 1] as usize,
        );
        true
    }

    /// Step the hinge from 0 toward `direction` · `limit` and bisect the first crossing: into the
    /// surface when `contact`, out of it otherwise.
    fn search(&mut self, direction: f64, limit: f64, contact: bool) {
        self.found = false;
        self.best = 0.0;
        self.best_depth = f64::INFINITY;
        let crossed = |depth: f64| if contact { depth >= 0.0 } else { depth <= 0.0 };
        let mut previous = 0.0;
        let mut angle = STEP;
        while angle <= limit + 1e-12 {
            self.depth_at(direction * angle);
            let depth = self.depth;
            if crossed(depth) {
                let (mut low, mut high) = (previous, angle);
                for _ in 0..BISECTIONS {
                    let middle = (low + high) / 2.0;
                    self.depth_at(direction * middle);
                    if crossed(self.depth) {
                        high = middle;
                    } else {
                        low = middle;
                    }
                }
                self.best = direction * if contact { low } else { high };
                self.found = true;
                return;
            }
            if contact {
                // A sample moves at most the segment's length per radian, so the surface can't
                // be reached for this many more steps.
                let skip = (-depth / (self.reach * STEP) - 1e-6).floor().min(64.0);
                let mut i = 0.0;
                while i < skip {
                    angle += STEP;
                    i += 1.0;
                }
            }
            if depth < self.best_depth {
                self.best_depth = depth;
                self.best = direction * angle;
            }
            previous = angle;
            angle += STEP;
        }
    }

    /// How deep the segment, turned by `angle` about `axis` through its joint, sits in the
    /// surface. Leaves the deepest sample's normal in `hit`.
    fn depth_at(&mut self, angle: f64) {
        let (cos, sin) = (angle.cos(), angle.sin());
        let [ax, ay, az] = self.axis;
        let mut deepest = f64::NEG_INFINITY;
        let (mut nx, mut ny, mut nz) = (0.0, 1.0, 0.0);
        for s in 0..4 {
            let (vx, vy, vz) = (
                self.segment[s * 3],
                self.segment[s * 3 + 1],
                self.segment[s * 3 + 2],
            );
            let (mut x, mut y, mut z) = (vx, vy, vz);
            if angle != 0.0 {
                // Rodrigues: v cos θ + (a × v) sin θ + a (a · v)(1 − cos θ).
                let dot = (ax * vx + ay * vy + az * vz) * (1.0 - cos);
                x = vx * cos + (ay * vz - az * vy) * sin + ax * dot;
                y = vy * cos + (az * vx - ax * vz) * sin + ay * dot;
                z = vz * cos + (ax * vy - ay * vx) * sin + az * dot;
            }
            self.point = [self.joint[0] + x, self.joint[1] + y, self.joint[2] + z];
            self.distance_at();
            let depth = self.radii[s] - self.hit[0];
            if depth > deepest {
                deepest = depth;
                nx = self.hit[1];
                ny = self.hit[2];
                nz = self.hit[3];
            }
        }
        self.depth = deepest;
        self.hit[1] = nx;
        self.hit[2] = ny;
        self.hit[3] = nz;
    }
}
