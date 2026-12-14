//! Port of `body.ts`: bring the limb roots into reach by moving the hips and turning the spine
//! and shoulders, with penalized Gauss-Newton steps. Every loop and every constant matches the
//! TypeScript, so the two agree step for step.

use crate::layout::{LOCAL_STRIDE as LS, WORLD_STRIDE as WS};
use crate::limb::{cross, limb_root, linear_inverse, multiply_quaternion, to_parent_space};
use crate::math::{clamp, exp, max, min, norm as hypot, truthy};
use crate::pose::{update_probe, Pose};

/// The most passes a step's box-constrained solve takes, per parameter.
const PASSES_PER_PARAMETER: usize = 4;
/// The most Gauss-Newton steps a solve takes.
const ITERATIONS: usize = 16;
/// A solve stops once a step moves no parameter by more than this share of its range.
const CONVERGED: f64 = 1e-5;
/// What moving a parameter through its whole range costs, against a squared distance out of reach.
const STIFFNESS: f64 = 1e-10;
/// The hips translation's penalty relative to a spine or shoulder turn's, so the torso leans.
const HIPS_STIFFNESS: f64 = 100.0;
/// The step's damping of a limb root's motion across its aim.
const DAMPING: f64 = 1.0;
const FIRST_PUSH: f64 = 0.1;
const FIRST_PASSES: usize = 2;
const PROXIMAL: f64 = 3e-2;
/// The step lengths the search tries, as shares of the full step.
const LENGTHS: [f64; 4] = [0.125, 0.25, 0.5, 1.0];
/// The search's temperature as a share of the predicted decrease.
const SOFTNESS: f64 = 0.01;
/// The furthest a spine or shoulder joint turns about each axis, in radians.
const TURN_RANGE: f64 = 0.28;
/// The furthest the hips move along each axis, as a share of the longest held limb.
const HIPS_RANGE: f64 = 0.55;
const EXACT_LIMBS: usize = 8;
const SWEEPS: usize = 64;

/// The body solve's scratch: parameters, their ranges and the step's matrices.
pub struct Body<'a> {
    pub parameters: &'a mut [f64],
    limits: &'a mut [f64],
    errors: &'a mut [f64],
    fars: &'a mut [f64],
    jacobian: &'a mut [f64],
    aim_jacobian: &'a mut [f64],
    damping: &'a mut [f64],
    free: &'a mut [f64],
    delta: &'a mut [f64],
    start: &'a mut [f64],
    feasible: &'a mut [f64],
    normal: &'a mut [f64],
    gradient: &'a mut [f64],
    columns: &'a mut [f64],
    aims: &'a mut [f64],
    sides: &'a mut [f64],
    targeted: &'a mut [f64],
    coupling: &'a mut [f64],
    linearized: &'a mut [f64],
    force: &'a mut [f64],
    best: &'a mut [f64],
    pushes: &'a mut [f64],
    small: &'a mut [f64],
    /// Weighted reach cost, objective, predicted decrease, step length and damping of a step.
    cost: f64,
    objective: f64,
    predicted: f64,
    along: f64,
    proximity: f64,
    /// The furthest any parameter moved in the last search, as a share of its range.
    moved: f64,
}

fn take<'a>(slab: &mut &'a mut [f64], n: usize) -> &'a mut [f64] {
    let all = core::mem::take(slab);
    let (head, rest) = all.split_at_mut(n);
    *slab = rest;
    head
}

impl<'a> Body<'a> {
    /// F64 slots for `limbs` limbs and `p` parameters.
    pub fn len(l: usize, p: usize) -> usize {
        p * 2
            + l * 2
            + l * p * 2
            + l * 3 * p
            + p * p * 2
            + p * 5
            + l * p
            + l * 3
            + l * 6
            + l * l * 2
    }

    pub fn carve(s: &mut &'a mut [f64], l: usize, p: usize) -> Self {
        Body {
            parameters: take(s, p),
            limits: take(s, p),
            errors: take(s, l),
            fars: take(s, l),
            jacobian: take(s, l * p),
            aim_jacobian: take(s, l * 3 * p),
            damping: take(s, p * p),
            free: take(s, p),
            delta: take(s, p),
            start: take(s, p),
            feasible: take(s, p),
            normal: take(s, p * p),
            gradient: take(s, p),
            columns: take(s, l * p),
            aims: take(s, l * 3),
            sides: take(s, l),
            targeted: take(s, l),
            coupling: take(s, l * l),
            linearized: take(s, l),
            force: take(s, l),
            best: take(s, l),
            pushes: take(s, l),
            small: take(s, l * l),
            cost: 0.0,
            objective: 0.0,
            predicted: 0.0,
            along: 0.0,
            proximity: 0.0,
            moved: 0.0,
        }
    }
}

fn falsy(x: f64) -> bool {
    !truthy(x)
}

fn stiffness(i: usize, everything: usize) -> f64 {
    if i >= everything {
        STIFFNESS * HIPS_STIFFNESS
    } else {
        STIFFNESS
    }
}

/// The right Jacobian of the rotation about `p`, as its three columns: for a small turn `d`,
/// the rotation about `p + d` is the rotation about `p` followed by the rotation about `J d`.
fn right_jacobian(p: &[f64]) -> [[f64; 3]; 3] {
    let t2 = p[0] * p[0] + p[1] * p[1] + p[2] * p[2];
    let t = t2.sqrt();
    let (a, b) = if t < 1e-2 {
        let t4 = t2 * t2;
        (
            0.5 - t2 / 24.0 + t4 / 720.0,
            1.0 / 6.0 - t2 / 120.0 + t4 / 5040.0,
        )
    } else {
        ((1.0 - t.cos()) / t2, (t - t.sin()) / (t2 * t))
    };
    let mut out = [[0.0; 3]; 3];
    for axis in 0..3 {
        let mut unit = [0.0; 3];
        unit[axis] = 1.0;
        let swirl = cross(p, &unit);
        for k in 0..3 {
            out[axis][k] = unit[k] - a * swirl[k] + b * (p[k] * p[axis] - t2 * unit[k]);
        }
    }
    out
}

impl<'a> Pose<'a> {
    /// Bring the limb roots into reach before the analytic limb pass. A pose whose targets are
    /// all in reach keeps its authored body.
    pub fn solve_body(&mut self) {
        let sk = self.sk;
        let hips = if sk.hips < 0 {
            -1
        } else {
            sk.controls[sk.hips as usize]
        };
        if hips < 0 || !self.target_weights.iter().any(|&w| w > 0.0) {
            return;
        }
        self.reach_cost(true);
        // Exactly zero, not small: a small error gets a small correction, so the answer stays continuous.
        if self.body.cost == 0.0 {
            return;
        }
        self.measure_ranges(hips);
        self.body.parameters.fill(0.0);
        self.body.pushes.fill(0.0);
        for iteration in 0..ITERATIONS {
            self.differentiate(hips);
            let first = if iteration > 0 { FIRST_PASSES } else { 0 };
            for _ in first..FIRST_PASSES {
                step(&mut self.body, self.target_weights);
                for push in self.body.pushes.iter_mut() {
                    *push *= FIRST_PUSH;
                }
            }
            step(&mut self.body, self.target_weights);
            self.search(hips);
            if self.body.moved <= CONVERGED {
                break;
            }
        }
        // Probes only kept the joints the reach cost reads up to date.
        self.update_world();
    }

    fn segment_length(&self, from: usize, to: usize) -> f64 {
        let d = [
            self.world[from + 12] - self.world[to + 12],
            self.world[from + 13] - self.world[to + 13],
            self.world[from + 14] - self.world[to + 14],
        ];
        hypot(&d)
    }

    /// Each parameter's range, 0 for one that can't move.
    fn measure_ranges(&mut self, hips: i32) {
        let sk = self.sk;
        let mut reach = 0.0;
        for limb in 0..self.body.errors.len() {
            if falsy(self.target_weights[limb]) {
                continue;
            }
            let tip = sk.tips[limb] as usize;
            let root = limb_root(sk.parents, tip) as usize * WS;
            let middle = sk.parents[tip] as usize * WS;
            let upper = self.segment_length(root, middle);
            let lower = self.segment_length(middle, tip * WS);
            reach = max(reach, upper + lower);
        }
        let hip_parent = sk.parents[hips as usize];
        for index in 0..self.body.limits.len() {
            let joint = sk.body_joints.get(index / 3).copied().unwrap_or(hips);
            if joint != hips {
                self.body.limits[index] = TURN_RANGE;
                continue;
            }
            let scale = if hip_parent < 0 {
                1.0
            } else {
                let o = hip_parent as usize * WS + (index % 3) * 4;
                hypot(&self.world[o..o + 3])
            };
            self.body.limits[index] = if scale > 1e-12 {
                (HIPS_RANGE * reach) / scale
            } else {
                0.0
            };
        }
    }

    /// The derivatives of each limb's signed distance out of reach by each parameter, per unit
    /// of its range, and of its aim. A parameter moves a limb root's parent space only through
    /// the world matrix of that parent, so the derivative of the aim is the target's motion
    /// against a joint's turn or the hips' shift, taken back through the parent's inverse.
    fn differentiate(&mut self, hips: i32) {
        let sk = self.sk;
        let count = self.body.parameters.len();
        let limbs = self.body.errors.len();
        self.body.jacobian.fill(0.0);
        self.body.aim_jacobian.fill(0.0);
        for limb in 0..limbs {
            if falsy(self.target_weights[limb]) {
                continue;
            }
            let reach = hypot(&self.body.aims[limb * 3..limb * 3 + 3]);
            let tip = sk.tips[limb] as usize;
            let parent = sk.parents[sk.parents[sk.parents[tip] as usize] as usize];
            if !(reach > 0.0) || parent < 0 {
                continue;
            }
            let Some(inverse) = linear_inverse(self.world, parent as usize * WS) else {
                continue;
            };
            let scale = 1.0 / self.body.fars[limb];
            let side = self.body.sides[limb];
            let target = [
                self.targets[limb * 3],
                self.targets[limb * 3 + 1],
                self.targets[limb * 3 + 2],
            ];
            for slot in 0..count / 3 {
                let joint = sk.body_joints.get(slot).copied().unwrap_or(hips);
                let mut up = parent;
                while up >= 0 && up != joint {
                    up = sk.parents[up as usize];
                }
                if up < 0 {
                    continue;
                }
                let o = joint as usize * WS;
                // The target's motion in world space for a unit move of each of the joint's parameters.
                let mut moves = [[0.0; 3]; 3];
                if joint == hips {
                    let above = sk.parents[hips as usize];
                    for axis in 0..3 {
                        moves[axis] = if above < 0 {
                            let mut unit = [0.0; 3];
                            unit[axis] = 1.0;
                            unit
                        } else {
                            let at = above as usize * WS + axis * 4;
                            [self.world[at], self.world[at + 1], self.world[at + 2]]
                        };
                    }
                } else {
                    let mut at = target;
                    if !to_parent_space(&mut at, self.world, o) {
                        continue;
                    }
                    let l = joint as usize * LS + 7;
                    let s = [self.local[l], self.local[l + 1], self.local[l + 2]];
                    let u = [s[0] * at[0], s[1] * at[1], s[2] * at[2]];
                    let p = &self.body.parameters[slot * 3..slot * 3 + 3];
                    let right = right_jacobian(p);
                    for axis in 0..3 {
                        let v = cross(&right[axis], &u);
                        let mut w = [0.0; 3];
                        for i in 0..3 {
                            let c = v[i] / s[i];
                            for k in 0..3 {
                                w[k] += self.world[o + i * 4 + k] * c;
                            }
                        }
                        moves[axis] = w;
                    }
                }
                for axis in 0..3 {
                    let index = slot * 3 + axis;
                    let limit = self.body.limits[index];
                    if falsy(limit) {
                        continue;
                    }
                    let w = &moves[axis];
                    let mut radial = 0.0;
                    for k in 0..3 {
                        let g = -(inverse[k * 3] * w[0]
                            + inverse[k * 3 + 1] * w[1]
                            + inverse[k * 3 + 2] * w[2])
                            * scale
                            * limit;
                        self.body.aim_jacobian[(limb * 3 + k) * count + index] = g;
                        radial += self.body.aims[limb * 3 + k] * g;
                    }
                    self.body.jacobian[limb * count + index] = side * (radial / reach);
                }
            }
        }
    }

    fn apply_body_parameter(&mut self, joint: i32, hips: i32, index: usize) {
        let offset = joint as usize * LS;
        let axis = index % 3;
        let p = &self.body.parameters;
        if joint == hips {
            self.local[offset + axis] = self.control_local[offset + axis] + p[index];
            return;
        }
        let (x, y, z) = (p[index - axis], p[index - axis + 1], p[index - axis + 2]);
        let angle = hypot(&p[index - axis..index - axis + 3]);
        let scale = if truthy(angle) {
            (angle / 2.0).sin() / angle
        } else {
            0.0
        };
        let rotation = [x * scale, y * scale, z * scale, (angle / 2.0).cos()];
        let turned = multiply_quaternion(&self.control_local[offset + 3..offset + 7], &rotation);
        self.local[offset + 3..offset + 7].copy_from_slice(&turned);
    }

    /// Write each limb's signed distance out of reach, in limb lengths, to the errors (or the
    /// probe's), and the weighted sum of the squared positive ones to `cost`. A limb is
    /// measured against the end of its reach nearer its target, chosen afresh when `choose`.
    fn reach_cost(&mut self, choose: bool) {
        let sk = self.sk;
        let errors = core::mem::take(&mut self.body.errors);
        let aim = core::mem::take(&mut self.body.aims);
        let mut cost = 0.0;
        for limb in 0..errors.len() {
            errors[limb] = 0.0;
            aim[limb * 3..limb * 3 + 3].fill(0.0);
            let weight = self.target_weights[limb];
            if falsy(weight) {
                continue;
            }
            let tip = sk.tips[limb] as usize;
            let middle = sk.parents[tip] as usize;
            let root = sk.parents[middle] as usize;
            let parent = sk.parents[root];
            let (r, m, t) = (root * LS, middle * LS, tip * LS);
            let mut point = [
                self.targets[limb * 3],
                self.targets[limb * 3 + 1],
                self.targets[limb * 3 + 2],
            ];
            if parent >= 0 && !to_parent_space(&mut point, self.world, parent as usize * WS) {
                continue;
            }
            let mut difference = [0.0; 3];
            for i in 0..3 {
                difference[i] = point[i] - self.local[r + i];
            }
            let distance = hypot(&difference);
            aim[limb * 3..limb * 3 + 3].copy_from_slice(&difference);
            let scale = self.local[r + 7];
            let upper = scale * hypot(&self.local[m..m + 3]);
            for i in 0..3 {
                difference[i] = self.local[t + i] * self.local[m + 7 + i];
            }
            let lower = scale * hypot(&difference);
            let near = (upper - lower).abs();
            let far = upper + lower;
            self.body.fars[limb] = far;
            for i in 0..3 {
                aim[limb * 3 + i] /= far;
            }
            if choose {
                self.body.sides[limb] = if distance + distance >= near + far {
                    1.0
                } else {
                    -1.0
                };
            }
            let side = self.body.sides[limb];
            errors[limb] = (if side > 0.0 {
                distance - far
            } else {
                near - distance
            }) / far;
            if errors[limb] > 0.0 {
                cost += weight * (errors[limb] * errors[limb]);
            }
        }
        self.body.cost = cost;
        self.body.errors = errors;
        self.body.aims = aim;
    }

    /// Move along the step by a length blended from trial lengths by how low each takes the
    /// objective: a softmin whose temperature is a share of the predicted decrease.
    fn search(&mut self, hips: i32) {
        let count = self.body.parameters.len();
        for i in 0..count {
            self.body.start[i] = self.body.parameters[i];
        }
        let temperature = SOFTNESS * self.body.predicted + f64::from_bits(1);
        let now = self.body.objective;
        let mut least = now;
        let mut trials = [0.0; 4];
        for trial in 0..LENGTHS.len() {
            self.body.along = LENGTHS[trial];
            self.move_along(hips);
            trials[trial] = self.body.objective;
            least = min(least, trials[trial]);
        }
        // Staying put, a step of length 0, is a candidate too.
        let mut total = exp((least - now) / temperature);
        let mut length = 0.0;
        for trial in 0..LENGTHS.len() {
            let share = exp((least - trials[trial]) / temperature);
            total += share;
            length += share * LENGTHS[trial];
        }
        self.body.along = length / total;
        self.move_along(hips);
        let mut moved = 0.0;
        for i in 0..count {
            if truthy(self.body.limits[i]) {
                moved = max(moved, ((self.body.parameters[i] - self.body.start[i]) / self.body.limits[i]).abs());
            }
        }
        self.body.moved = moved;
    }

    /// Set the parameters `along` of the way from `start` to `delta`, recompose the joints the
    /// reach cost reads, and measure the reach errors and the objective.
    fn move_along(&mut self, hips: i32) {
        let sk = self.sk;
        let count = self.body.parameters.len();
        let everything = count - 3;
        let length = self.body.along;
        let mut penalty = 0.0;
        for i in 0..count {
            let limit = self.body.limits[i];
            if falsy(limit) {
                continue;
            }
            let start = self.body.start[i] / limit;
            let share = start + length * (self.body.delta[i] - start);
            self.body.parameters[i] = share * limit;
            penalty += stiffness(i, everything) * (share * share);
        }
        let slots = sk.body_joints.len();
        for slot in 0..=slots {
            let joint = sk.body_joints.get(slot).copied().unwrap_or(hips);
            if joint != hips {
                self.apply_body_parameter(joint, hips, slot * 3);
            } else {
                for axis in 0..3 {
                    self.apply_body_parameter(joint, hips, slot * 3 + axis);
                }
            }
        }
        update_probe(
            self,
            sk.probe_starts[slots] as usize,
            sk.probe_starts[slots + 1] as usize,
        );
        self.reach_cost(true);
        self.body.objective = self.body.cost + penalty;
    }
}

/// One Gauss-Newton step, in units of each parameter's range, by a primal active set within
/// every parameter's range. See `body.ts` for the derivation.
fn step(b: &mut Body, weights: &[f64]) {
    let count = b.parameters.len();
    let limbs = b.errors.len();
    let everything = count - 3;
    b.damping.fill(0.0);
    let mut pushed = 0.0;
    for limb in 0..limbs {
        pushed += b.pushes[limb];
    }
    b.proximity = PROXIMAL * pushed;
    for limb in 0..limbs {
        if !(b.pushes[limb] > 0.0) || b.sides[limb] < 0.0 {
            continue;
        }
        let reach = hypot(&b.aims[limb * 3..limb * 3 + 3]);
        if !(reach > 0.0) {
            continue;
        }
        let damp = (DAMPING * b.pushes[limb]) / reach;
        for i in 0..count {
            let mut radial_i = 0.0;
            for k in 0..3 {
                radial_i += b.aims[limb * 3 + k] * b.aim_jacobian[(limb * 3 + k) * count + i];
            }
            for j in 0..=i {
                let mut sum = 0.0;
                let mut radial_j = 0.0;
                for k in 0..3 {
                    let row = (limb * 3 + k) * count;
                    sum += b.aim_jacobian[row + i] * b.aim_jacobian[row + j];
                    radial_j += b.aims[limb * 3 + k] * b.aim_jacobian[row + j];
                }
                sum -= (radial_i * radial_j) / (reach * reach);
                b.damping[i * count + j] += damp * sum;
                b.damping[j * count + i] = b.damping[i * count + j];
            }
        }
    }
    for i in 0..count {
        let moves = truthy(b.limits[i]);
        b.free[i] = moves as u8 as f64;
        b.delta[i] = 0.0;
        b.feasible[i] = if moves {
            b.parameters[i] / b.limits[i]
        } else {
            0.0
        };
    }
    let passes = count * PASSES_PER_PARAMETER;
    for _ in 0..passes {
        hinge(b, weights);
        // How far toward the free answer the step gets before a parameter reaches the end of its range.
        let mut reached = 1.0;
        let mut blocking: isize = -1;
        for i in 0..count {
            if falsy(b.free[i]) || b.delta[i].abs() <= 1.0 {
                continue;
            }
            let end = if b.delta[i] > 0.0 { 1.0 } else { -1.0 };
            let share = (end - b.feasible[i]) / (b.delta[i] - b.feasible[i]);
            if share < reached {
                reached = share;
                blocking = i as isize;
            }
        }
        if blocking >= 0 {
            for i in 0..count {
                let moved = b.feasible[i] + reached * (b.delta[i] - b.feasible[i]);
                if truthy(b.free[i]) {
                    b.feasible[i] = clamp(moved, -1.0, 1.0);
                }
                b.delta[i] = b.feasible[i];
            }
            let at = blocking as usize;
            let end = if b.delta[at] > 0.0 { 1.0 } else { -1.0 };
            b.feasible[at] = end;
            b.delta[at] = end;
            b.free[at] = 0.0;
            continue;
        }
        for i in 0..count {
            b.feasible[i] = b.delta[i];
        }
        let mut most = 0.0;
        let mut release: isize = -1;
        for i in 0..count {
            if truthy(b.free[i]) || falsy(b.limits[i]) {
                continue;
            }
            // The objective's derivative by the held parameter: penalty, damping and the limbs' pushes.
            let mut slope = stiffness(i, everything) * b.feasible[i];
            slope += b.proximity * (b.feasible[i] - b.parameters[i] / b.limits[i]);
            for j in 0..count {
                if truthy(b.limits[j]) {
                    slope +=
                        b.damping[i * count + j] * (b.feasible[j] - b.parameters[j] / b.limits[j]);
                }
            }
            for limb in 0..limbs {
                slope += b.jacobian[limb * count + i] * b.pushes[limb];
            }
            let inward = if b.feasible[i] > 0.0 { slope } else { -slope };
            if inward > most {
                most = inward;
                release = i as isize;
            }
        }
        if release < 0 {
            break;
        }
        b.free[release as usize] = 1.0;
    }
    for i in 0..count {
        b.delta[i] = if truthy(b.limits[i]) {
            clamp(b.feasible[i], -1.0, 1.0)
        } else {
            0.0
        };
    }
    // How much the model expects the full step to lower the objective, to scale the search by.
    let mut before = 0.0;
    let mut after = 0.0;
    for limb in 0..limbs {
        if falsy(weights[limb]) {
            continue;
        }
        let mut out = b.errors[limb];
        if out > 0.0 {
            before += weights[limb] * (out * out);
        }
        for i in 0..count {
            if truthy(b.limits[i]) {
                out += b.jacobian[limb * count + i] * (b.delta[i] - b.parameters[i] / b.limits[i]);
            }
        }
        if out > 0.0 {
            after += weights[limb] * (out * out);
        }
    }
    for i in 0..count {
        if falsy(b.limits[i]) {
            continue;
        }
        let s = stiffness(i, everything);
        let share = b.parameters[i] / b.limits[i];
        before += s * (share * share);
        after += s * (b.delta[i] * b.delta[i]);
    }
    b.objective = before;
    b.predicted = max(0.0, before - after);
}

/// Solve the step's penalized least squares for the parameters marked in `free`, with the others
/// held at their values in `delta`, and leave the answer in `delta`.
fn hinge(b: &mut Body, weights: &[f64]) {
    let count = b.parameters.len();
    let limbs_total = b.errors.len();
    let everything = count - 3;
    for i in 0..count {
        for j in 0..=i {
            b.normal[i * count + j] = if truthy(b.free[i]) && truthy(b.free[j]) {
                b.damping[i * count + j]
            } else {
                0.0
            };
        }
        if falsy(b.free[i]) {
            b.normal[i * count + i] = 1.0;
            b.gradient[i] = b.delta[i];
            continue;
        }
        b.normal[i * count + i] += stiffness(i, everything) + b.proximity;
        let mut sum = b.proximity * (b.parameters[i] / b.limits[i]);
        for j in 0..count {
            if falsy(b.limits[j]) {
                continue;
            }
            let held = if truthy(b.free[j]) { 0.0 } else { b.delta[j] };
            sum += b.damping[i * count + j] * (b.parameters[j] / b.limits[j] - held);
        }
        b.gradient[i] = sum;
    }
    cholesky(b.normal, count);
    solve(b.normal, count, b.gradient, b.delta, 0);
    let mut limbs = 0;
    for limb in 0..limbs_total {
        if weights[limb] > 0.0 {
            b.targeted[limbs] = limb as f64;
            limbs += 1;
        }
    }
    for a in 0..limbs {
        let limb = b.targeted[a] as usize;
        let row = limb * count;
        for i in 0..count {
            b.gradient[i] = if truthy(b.free[i]) {
                b.jacobian[row + i]
            } else {
                0.0
            };
        }
        solve(b.normal, count, b.gradient, b.columns, a * count);
        // The limb's linearized distance out of reach with no limb pushing.
        let mut at = b.errors[limb];
        for i in 0..count {
            if truthy(b.limits[i]) {
                at += b.jacobian[row + i] * (b.delta[i] - b.parameters[i] / b.limits[i]);
            }
        }
        b.linearized[a] = at;
    }
    for a in 0..limbs {
        let row = b.targeted[a] as usize * count;
        for c in 0..=a {
            let mut sum = 0.0;
            for i in 0..count {
                if truthy(b.free[i]) {
                    sum += b.jacobian[row + i] * b.columns[c * count + i];
                }
            }
            b.coupling[a * limbs + c] = sum;
            b.coupling[c * limbs + a] = sum;
        }
    }
    if limbs > EXACT_LIMBS {
        gauss_seidel(b, limbs, weights);
        b.best.copy_from_slice(b.force);
    } else {
        enumerate(b, limbs, weights);
    }
    b.pushes.fill(0.0);
    for a in 0..limbs {
        b.pushes[b.targeted[a] as usize] = b.best[a];
        for i in 0..count {
            b.delta[i] -= b.best[a] * b.columns[a * count + i];
        }
    }
}

/// Try every set of limbs out of reach, and keep the most consistent answer in `best`.
fn enumerate(b: &mut Body, limbs: usize, weights: &[f64]) {
    let mut least = f64::INFINITY;
    b.best.fill(0.0);
    for mask in 0..(1usize << limbs) {
        subset(b, mask, limbs, weights);
        // How far this set's answer is from consistent, in limb lengths.
        let mut violation = 0.0;
        for a in 0..limbs {
            let mut slack = -b.linearized[a];
            for c in 0..limbs {
                slack += b.coupling[a * limbs + c] * b.force[c];
            }
            if mask & (1 << a) != 0 {
                slack = b.force[a] / weights[b.targeted[a] as usize];
            }
            violation = max(violation, -slack);
        }
        if violation < least {
            least = violation;
            b.best.copy_from_slice(b.force);
        }
    }
}

/// Projected Gauss-Seidel on the complementarity problem `enumerate` solves, for many limbs.
fn gauss_seidel(b: &mut Body, limbs: usize, weights: &[f64]) {
    b.force.fill(0.0);
    for _ in 0..SWEEPS {
        for a in 0..limbs {
            let w = weights[b.targeted[a] as usize];
            let diagonal = b.coupling[a * limbs + a] + 1.0 / w;
            let mut residual = -b.linearized[a] + b.force[a] / w;
            for c in 0..limbs {
                residual += b.coupling[a * limbs + c] * b.force[c];
            }
            b.force[a] = max(0.0, b.force[a] - residual / diagonal);
        }
    }
}

/// Factor the symmetric positive definite matrix in `matrix`'s lower triangle in place, as L Lᵀ.
fn cholesky(matrix: &mut [f64], count: usize) {
    for j in 0..count {
        let mut diagonal = matrix[j * count + j];
        for k in 0..j {
            let v = matrix[j * count + k];
            diagonal -= v * v;
        }
        let root = diagonal.sqrt();
        matrix[j * count + j] = root;
        for i in j + 1..count {
            let mut sum = matrix[i * count + j];
            for k in 0..j {
                sum -= matrix[i * count + k] * matrix[j * count + k];
            }
            matrix[i * count + j] = sum / root;
        }
    }
}

/// Solve L Lᵀ x = b with the factor from `cholesky`, writing x to `out` from `at`.
fn solve(factor: &[f64], count: usize, b: &[f64], out: &mut [f64], at: usize) {
    for i in 0..count {
        let mut sum = b[i];
        for j in 0..i {
            sum -= factor[i * count + j] * out[at + j];
        }
        out[at + i] = sum / factor[i * count + i];
    }
    for i in (0..count).rev() {
        let mut sum = out[at + i];
        for j in i + 1..count {
            sum -= factor[j * count + i] * out[at + j];
        }
        out[at + i] = sum / factor[i * count + i];
    }
}

/// The pushes `force` for the limbs in `mask` when exactly those are out of reach.
fn subset(b: &mut Body, mask: usize, limbs: usize, weights: &[f64]) {
    b.force.fill(0.0);
    for a in 0..limbs {
        if mask & (1 << a) == 0 {
            continue;
        }
        for c in 0..=a {
            if mask & (1 << c) == 0 {
                continue;
            }
            let mut sum = b.coupling[a * limbs + c]
                + if a == c {
                    1.0 / weights[b.targeted[a] as usize]
                } else {
                    0.0
                };
            for k in 0..c {
                if mask & (1 << k) != 0 {
                    sum -= b.small[a * limbs + k] * b.small[c * limbs + k];
                }
            }
            b.small[a * limbs + c] = if a == c {
                sum.sqrt()
            } else {
                sum / b.small[c * limbs + c]
            };
        }
    }
    for a in 0..limbs {
        if mask & (1 << a) == 0 {
            continue;
        }
        let mut sum = b.linearized[a];
        for k in 0..a {
            if mask & (1 << k) != 0 {
                sum -= b.small[a * limbs + k] * b.force[k];
            }
        }
        b.force[a] = sum / b.small[a * limbs + a];
    }
    for a in (0..limbs).rev() {
        if mask & (1 << a) == 0 {
            continue;
        }
        let mut sum = b.force[a];
        for k in a + 1..limbs {
            if mask & (1 << k) != 0 {
                sum -= b.small[k * limbs + a] * b.force[k];
            }
        }
        b.force[a] = sum / b.small[a * limbs + a];
    }
}
