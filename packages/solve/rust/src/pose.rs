//! Port of `solvePose` in `pose.ts`: one call solves a frame, from the clip's keys through the
//! limbs, body and look. The skeleton, clip and preview arrive as descriptors: arrays of f64
//! words, where a pointer is a byte offset and 0 means none. `src/wasm.ts` builds them.
//!
//! The pose lives in one workspace of f64 slots, carved in the order of `Pose::carve`.

use crate::body::Body;
use crate::collide::{collide, COLLIDER_WORDS};
use crate::contacts::{blend_rotation, sample_contact};
use crate::layout::{LOCAL_STRIDE as LS, WORLD_STRIDE as WS};
use crate::limb::{apply_limb, can_solve_limb, multiply_quaternion, rotate, V3};
use crate::math::{clamp, exp, norm as hypot, truthy};
use crate::parenting::place_on_parent;
use crate::sample::{
    compute_world, compute_world_all, joint_rotation, sample_channel, sample_clip, sample_curve,
    Channel,
};
use crate::{f64s, raw};

/// Control kinds as `CONTROL_KINDS` indexes them in `skeleton.ts`.
const TARGET: u8 = 2;
const BEND: u8 = 3;
/// The most the head turns from its authored rotation toward the target.
const MAX_LOOK: f64 = (80.0 * core::f64::consts::PI) / 180.0;
/// Past this angle the turn eases into MAX_LOOK instead of stopping hard.
const LOOK_KNEE: f64 = MAX_LOOK * 0.6;
/// The unkeyed look target sits this many neck lengths ahead of the face.
const LOOK_REACH: f64 = 4.0;

/// Words of a skeleton descriptor, in order: count, parents, rest, control count, controls,
/// kinds, hips, chest, head, look, limb count, tips, targets, bends, body joint count,
/// body joints, look forward, probe joints, probe joint count, probe starts.
pub const SKELETON_WORDS: usize = 20;

#[derive(Clone, Copy)]
pub struct Skeleton<'a> {
    pub count: usize,
    pub parents: &'a [i32],
    pub rest: &'a [f64],
    pub controls: &'a [i32],
    pub kinds: &'a [u8],
    pub hips: i32,
    pub chest: i32,
    pub head: i32,
    pub look: i32,
    pub tips: &'a [i32],
    pub targets: &'a [i32],
    pub bends: &'a [i32],
    pub body_joints: &'a [i32],
    pub look_forward: &'a [f64],
    pub probe_joints: &'a [i32],
    pub probe_starts: &'a [i32],
}

impl<'a> Skeleton<'a> {
    pub unsafe fn read(ptr: usize) -> Self {
        let w = f64s(ptr as *const f64, SKELETON_WORDS);
        let u = |i: usize| w[i] as usize;
        Skeleton {
            count: u(0),
            parents: raw(u(1), u(0)),
            rest: raw(u(2), u(0) * LS),
            controls: raw(u(4), u(3)),
            kinds: raw(u(5), u(3)),
            hips: w[6] as i32,
            chest: w[7] as i32,
            head: w[8] as i32,
            look: w[9] as i32,
            tips: raw(u(11), u(10)),
            targets: raw(u(12), u(10)),
            bends: raw(u(13), u(10)),
            body_joints: raw(u(15), u(14)),
            look_forward: raw(u(16), 3),
            probe_joints: raw(u(17), u(18)),
            probe_starts: raw(u(19), u(14) + 2),
        }
    }

    pub fn params(&self) -> usize {
        (self.body_joints.len() + 1) * 3
    }
}

/// Words of a clip descriptor: layer count, layers, track count, tracks, limb tip (-1 none),
/// limb channel, controls, control count, pins, contacts (a pointer and length per limb), limb
/// count, look weight keys, look weight length.
pub const CLIP_WORDS: usize = 13;

pub struct Clip<'a> {
    pub layers: &'a [f64],
    pub tracks: &'a [f64],
    pub limb_tip: i32,
    pub limb_targets: Option<Channel<'a>>,
    controls: &'a [f64],
    pins: &'a [f64],
    contacts: &'a [f64],
    pub look_weight: &'a [f64],
}

impl<'a> Clip<'a> {
    pub unsafe fn read(ptr: usize) -> Self {
        let w = f64s(ptr as *const f64, CLIP_WORDS);
        let u = |i: usize| w[i] as usize;
        Clip {
            layers: raw(u(1), u(0)),
            tracks: raw(u(3), u(2)),
            limb_tip: w[4] as i32,
            limb_targets: Channel::read(u(5)),
            controls: raw(u(6), u(7)),
            pins: raw(u(8), u(10)),
            contacts: raw(u(9), u(10) * 2),
            look_weight: raw(u(11), u(12)),
        }
    }

    pub fn control(&self, index: i32) -> Option<Channel<'a>> {
        if index < 0 {
            return None;
        }
        unsafe { Channel::read(*self.controls.get(index as usize)? as usize) }
    }

    pub fn pin(&self, limb: usize) -> Option<&'a [f64]> {
        let ptr = *self.pins.get(limb)? as usize;
        if ptr == 0 {
            None
        } else {
            Some(unsafe { raw(ptr, 7) })
        }
    }

    pub fn contact(&self, limb: usize) -> &'a [f64] {
        unsafe {
            raw(
                self.contacts[limb * 2] as usize,
                self.contacts[limb * 2 + 1] as usize,
            )
        }
    }
}

/// Words of a preview descriptor: local (NaN where not edited), has ik, ik tip, ik target,
/// controls (a pointer per control, 0 unedited), control count.
pub const PREVIEW_WORDS: usize = 6;

pub struct Preview<'a> {
    pub local: &'a [f64],
    pub ik: Option<(i32, V3)>,
    controls: &'a [f64],
}

impl<'a> Preview<'a> {
    pub unsafe fn read(ptr: usize, count: usize) -> Self {
        let w = f64s(ptr as *const f64, PREVIEW_WORDS);
        let target = f64s(w[3] as usize as *const f64, 3);
        Preview {
            local: raw(w[0] as usize, count * LS),
            ik: if w[1] != 0.0 {
                Some((w[2] as i32, [target[0], target[1], target[2]]))
            } else {
                None
            },
            controls: raw(w[4] as usize, w[5] as usize),
        }
    }

    /// The edit of control `index`, `len` floats.
    pub fn edit(&self, index: i32, len: usize) -> Option<&'a [f64]> {
        if index < 0 {
            return None;
        }
        let ptr = *self.controls.get(index as usize)? as usize;
        if ptr == 0 {
            None
        } else {
            Some(unsafe { raw(ptr, len) })
        }
    }
}

/// Slots of the pose's scalar block, `MISC`.
pub const MISC_LEN: usize = 24;

pub struct Pose<'a> {
    pub sk: Skeleton<'a>,
    pub local: &'a mut [f64],
    pub world: &'a mut [f64],
    pub authored: &'a mut [f64],
    pub control_local: &'a mut [f64],
    pub targets: &'a mut [f64],
    pub target_weights: &'a mut [f64],
    pub pin_transforms: &'a mut [f64],
    pub pin_weights: &'a mut [f64],
    pub control_positions: &'a mut [f64],
    pub pinned: &'a mut [f64],
    /// ik tip, ik applied, ik target (3), fk rotations (8), look weight, look authored (4),
    /// look target (3), look forward (3).
    pub misc: &'a mut [f64],
    pub ik_tip: i32,
    pub ik_target: V3,
    pub ik_applied: bool,
    pub fk: [f64; 8],
    pub body: Body<'a>,
}

fn take<'a>(slab: &mut &'a mut [f64], n: usize) -> &'a mut [f64] {
    let all = core::mem::take(slab);
    let (head, rest) = all.split_at_mut(n);
    *slab = rest;
    head
}

/// F64 slots a workspace for this skeleton needs.
pub fn workspace_len(sk: &Skeleton) -> usize {
    let (c, l, k, p) = (sk.count, sk.tips.len(), sk.controls.len(), sk.params());
    c * (LS + WS + LS + LS) + l * (3 + 1 + 7 + 1) + k * 4 + MISC_LEN + Body::len(l, p)
}

impl<'a> Pose<'a> {
    pub fn carve(sk: Skeleton<'a>, slab: &'a mut [f64]) -> Self {
        let (c, l, k, p) = (sk.count, sk.tips.len(), sk.controls.len(), sk.params());
        let mut s = slab;
        let s = &mut s;
        Pose {
            sk,
            local: take(s, c * LS),
            world: take(s, c * WS),
            authored: take(s, c * LS),
            control_local: take(s, c * LS),
            targets: take(s, l * 3),
            target_weights: take(s, l),
            pin_transforms: take(s, l * 7),
            pin_weights: take(s, l),
            control_positions: take(s, k * 3),
            pinned: take(s, k),
            misc: take(s, MISC_LEN),
            ik_tip: -1,
            ik_target: [0.0; 3],
            ik_applied: false,
            fk: [0.0; 8],
            body: Body::carve(s, l, p),
        }
    }

    pub fn update_world(&mut self) {
        compute_world_all(self.sk.parents, self.local, self.world);
    }

    fn world_point(&self, joint: usize) -> V3 {
        let o = joint * WS + 12;
        [self.world[o], self.world[o + 1], self.world[o + 2]]
    }
}

/// Solve one frame. `pose` holds the result.
pub fn solve(
    sk: Skeleton,
    clip: Option<&Clip>,
    frame: f64,
    preview: Option<&Preview>,
    pose: &mut Pose,
) {
    pose.local.copy_from_slice(sk.rest);
    if let Some(clip) = clip {
        sample_clip(clip.layers, clip.tracks, frame, pose.local);
    }
    if let Some(preview) = preview {
        for (i, &value) in preview.local.iter().enumerate() {
            if !value.is_nan() {
                pose.local[i] = value;
            }
        }
    }
    pose.authored.copy_from_slice(pose.local);
    body_control(pose, sk.hips, clip, frame, preview);
    body_control(pose, sk.chest, clip, frame, preview);
    body_control(pose, sk.head, clip, frame, preview);
    pose.control_local.copy_from_slice(pose.local);
    pose.update_world();
    pose.ik_tip = -1;
    if let Some((tip, target)) = preview.and_then(|p| p.ik) {
        pose.ik_tip = tip;
        pose.ik_target = target;
    } else if let Some(limb) = clip.filter(|c| c.limb_tip >= 0 && c.limb_targets.is_some()) {
        pose.ik_tip = limb.limb_tip;
        pose.ik_target = pose.world_point(limb.limb_tip as usize);
        sample_channel(
            &limb.limb_targets.unwrap(),
            frame,
            &mut pose.ik_target,
            0,
            false,
        );
    }
    let legacy_limb = if pose.ik_tip < 0 {
        -1
    } else {
        sk.tips
            .iter()
            .position(|&t| t == pose.ik_tip)
            .map_or(-1, |i| i as i32)
    };
    let at = |list: &[i32]| {
        if legacy_limb < 0 {
            -1
        } else {
            list.get(legacy_limb as usize).copied().unwrap_or(-1)
        }
    };
    let (legacy_target, legacy_bend) = (at(sk.targets), at(sk.bends));
    let overridden = legacy_limb >= 0
        && (clip.is_some_and(|c| c.control(legacy_target).is_some())
            || preview.is_some_and(|p| p.edit(legacy_target, 3).is_some())
            || clip.is_some_and(|c| c.pin(legacy_limb as usize).is_some())
            || clip.is_some_and(|c| c.control(legacy_bend).is_some())
            || preview.is_some_and(|p| p.edit(legacy_bend, 3).is_some()));
    pose.ik_applied = false;
    if pose.ik_tip >= 0 && !overridden {
        let tip = pose.ik_tip as usize;
        let (goal, mut fk) = (pose.ik_target, pose.fk);
        pose.ik_applied = apply_limb(
            sk.parents,
            pose.local,
            pose.world,
            tip,
            goal,
            None,
            Some(&mut fk),
        );
        pose.fk = fk;
    }
    if pose.ik_applied {
        pose.update_world();
    }
    solve_controls(pose, clip, frame, preview);
    write_misc(pose);
}

fn write_misc(pose: &mut Pose) {
    let m = &mut pose.misc[..];
    m[0] = pose.ik_tip as f64;
    m[1] = pose.ik_applied as u8 as f64;
    m[2..5].copy_from_slice(&pose.ik_target);
    m[5..13].copy_from_slice(&pose.fk);
}

/// The hips move and the chest and head turn by their own keys, before any limb solves.
fn body_control(
    pose: &mut Pose,
    index: i32,
    clip: Option<&Clip>,
    frame: f64,
    preview: Option<&Preview>,
) {
    if index < 0 {
        return;
    }
    let translation = index == pose.sk.hips;
    let offset = pose.sk.controls[index as usize] as usize * LS + if translation { 0 } else { 3 };
    let len = if translation { 3 } else { 4 };
    if let Some(edit) = preview.and_then(|p| p.edit(index, len)) {
        pose.local[offset..offset + len].copy_from_slice(edit);
    } else if let Some(channel) = clip.and_then(|c| c.control(index)) {
        sample_channel(&channel, frame, pose.local, offset, !translation);
    }
}

fn any_weight(weights: &[f64]) -> bool {
    weights.iter().any(|&w| w > 0.0)
}

fn solve_controls(pose: &mut Pose, clip: Option<&Clip>, frame: f64, preview: Option<&Preview>) {
    let sk = pose.sk;
    let limbs = sk.tips.len();
    pose.pinned.fill(0.0);
    pose.target_weights.fill(0.0);
    pose.pin_weights.fill(0.0);
    for limb in 0..limbs {
        let index = sk.targets[limb];
        let tip = sk.tips[limb] as usize;
        if !can_solve_limb(sk.parents, pose.local, tip) {
            continue;
        }
        let pin = clip.and_then(|c| c.pin(limb));
        let contacts = clip.map(|c| c.contact(limb));
        let pt = limb * 7;
        if let Some(track) = contacts.filter(|t| !t.is_empty()) {
            pose.pin_weights[limb] =
                sample_contact(track, frame, &mut pose.pin_transforms[pt..pt + 7]);
        }
        let weight = pose.pin_weights[limb];
        if let Some(pin) = pin.filter(|_| weight < 1.0) {
            let transform = &mut pose.pin_transforms[pt..pt + 7];
            if !truthy(weight) {
                transform.copy_from_slice(pin);
            } else {
                for axis in 0..3 {
                    transform[axis] = pin[axis] + weight * (transform[axis] - pin[axis]);
                }
                let blended = blend_rotation(&pin[3..7], &transform[3..7], weight);
                transform[3..7].copy_from_slice(&blended);
            }
        }
        let strength = if pin.is_some() { 1.0 } else { weight };
        pose.pin_weights[limb] = strength;
        if index >= 0 {
            pose.pinned[index as usize] = (strength == 1.0) as u8 as f64;
        }
        let edit = preview.and_then(|p| p.edit(index, 3));
        let channel = clip.and_then(|c| c.control(index));
        let legacy = pose.ik_tip == tip as i32 && strength > 0.0;
        if !truthy(strength) && edit.is_none() && channel.is_none() && !legacy {
            continue;
        }
        let mut target = [
            pose.targets[limb * 3],
            pose.targets[limb * 3 + 1],
            pose.targets[limb * 3 + 2],
        ];
        if let Some(edit) = edit {
            target.copy_from_slice(edit);
        } else if let Some(channel) = channel {
            // An axis with no keys holds where the hand or foot is now, never a value from another solve.
            if channel.is_curves() {
                target = pose.world_point(tip);
            }
            sample_channel(&channel, frame, &mut target, 0, false);
        } else if legacy {
            target = pose.ik_target;
        } else {
            target = pose.world_point(tip);
        }
        if strength > 0.0 {
            let transform = &pose.pin_transforms[pt..pt + 3];
            for axis in 0..3 {
                target[axis] = if strength == 1.0 {
                    transform[axis]
                } else {
                    target[axis] + strength * (transform[axis] - target[axis])
                };
            }
        }
        pose.targets[limb * 3..limb * 3 + 3].copy_from_slice(&target);
        pose.target_weights[limb] = 1.0 + 9_999.0 * (strength * strength);
    }
    if pose.ik_applied && any_weight(pose.target_weights) {
        if let Some(limb) = sk.tips.iter().position(|&t| t == pose.ik_tip) {
            if !truthy(pose.target_weights[limb]) {
                pose.targets[limb * 3..limb * 3 + 3].copy_from_slice(&pose.ik_target);
                pose.target_weights[limb] = 1.0;
            }
        }
    }
    pose.solve_body();
    for limb in 0..limbs {
        let index = sk.targets[limb] as usize;
        let bend_index = sk.bends[limb];
        let tip = sk.tips[limb] as usize;
        let strength = pose.pin_weights[limb];
        let bend_edit = preview.and_then(|p| p.edit(bend_index, 3));
        let bend_channel = clip.and_then(|c| c.control(bend_index));
        let target: V3 = if truthy(pose.target_weights[limb]) {
            [
                pose.targets[limb * 3],
                pose.targets[limb * 3 + 1],
                pose.targets[limb * 3 + 2],
            ]
        } else if pose.ik_tip == tip as i32 {
            pose.ik_target
        } else {
            pose.world_point(tip)
        };
        let mut pole = [0.0; 3];
        if let Some(edit) = bend_edit {
            pole.copy_from_slice(edit);
        } else if let Some(channel) = bend_channel {
            if channel.is_curves() {
                bend_marker(&sk, pose, tip, bend_index as usize * 3);
                let o = bend_index as usize * 3;
                pole.copy_from_slice(&pose.control_positions[o..o + 3]);
            }
            sample_channel(&channel, frame, &mut pole, 0, false);
        }
        let bent = bend_edit.is_some() || bend_channel.is_some();
        if truthy(pose.target_weights[limb]) || bent {
            let mut fk = pose.fk;
            let first = pose.ik_tip == tip as i32;
            let solved = apply_limb(
                sk.parents,
                pose.local,
                pose.world,
                tip,
                target,
                if bent { Some(pole) } else { None },
                if first { Some(&mut fk) } else { None },
            );
            if first {
                pose.fk = fk;
            }
            if strength > 0.0 {
                let rotation = tip * LS + 3;
                let mut ancestor = joint_rotation(sk.parents, pose.local, sk.parents[tip]);
                for v in &mut ancestor[..3] {
                    *v = -*v;
                }
                let pt = limb * 7 + 3;
                let swing = multiply_quaternion(&ancestor, &pose.pin_transforms[pt..pt + 4]);
                let blended = blend_rotation(&pose.local[rotation..rotation + 4], &swing, strength);
                pose.local[rotation..rotation + 4].copy_from_slice(&blended);
            }
            if solved || strength > 0.0 {
                pose.update_world();
            }
        }
        pose.control_positions[index * 3..index * 3 + 3].copy_from_slice(&target);
        if bent {
            let o = bend_index as usize * 3;
            pose.control_positions[o..o + 3].copy_from_slice(&pole);
        } else {
            bend_marker(&sk, pose, tip, bend_index as usize * 3);
        }
    }
    solve_look(pose, clip, frame, preview);
    // Targets and bends sit where they were solved. Every other control sits on its joint.
    for i in 0..sk.controls.len() {
        let kind = sk.kinds[i];
        if kind != TARGET && kind != BEND {
            let point = pose.world_point(sk.controls[i] as usize);
            pose.control_positions[i * 3..i * 3 + 3].copy_from_slice(&point);
        }
    }
}

/// Place the bend handle beyond the middle joint along its current bend direction.
fn bend_marker(sk: &Skeleton, pose: &mut Pose, tip: usize, offset: usize) {
    let middle = sk.parents[tip] as usize;
    let root = sk.parents[middle] as usize;
    let mut upper = pose.world_point(root);
    let mut aim = pose.world_point(tip);
    for i in 0..3 {
        aim[i] -= upper[i];
    }
    let length = hypot(&aim);
    if length > 0.0 {
        for v in &mut aim {
            *v /= length;
        }
    }
    let middle_point = pose.world_point(middle);
    pose.control_positions[offset..offset + 3].copy_from_slice(&middle_point);
    for i in 0..3 {
        upper[i] = middle_point[i] - upper[i];
    }
    let projection = upper[0] * aim[0] + upper[1] * aim[1] + upper[2] * aim[2];
    let upper_length = hypot(&upper);
    for i in 0..3 {
        upper[i] -= aim[i] * projection;
    }
    let mut bend = hypot(&upper);
    if bend <= upper_length * 1e-6 {
        let axis = if aim[2].abs() > 0.9 { 1 } else { 2 };
        for i in 0..3 {
            upper[i] = (i == axis) as u8 as f64 - aim[i] * aim[axis];
        }
        bend = hypot(&upper);
    }
    if bend > 0.0 {
        for i in 0..3 {
            pose.control_positions[offset + i] += upper[i] * ((upper_length * 0.45) / bend);
        }
    }
}

/// Turn the head's forward axis toward the look target, after the body and limbs have solved.
fn solve_look(pose: &mut Pose, clip: Option<&Clip>, frame: f64, preview: Option<&Preview>) {
    let sk = pose.sk;
    pose.misc[13] = 0.0;
    if sk.look < 0 {
        return;
    }
    let head = sk.controls[sk.look as usize];
    let head_at = head as usize;
    pose.misc[14..18].copy_from_slice(&pose.local[head_at * LS + 3..head_at * LS + 7]);
    let neck = sk.parents[head_at];
    let offset = head_at * WS + 12;
    let rotation = joint_rotation(sk.parents, pose.local, head);
    let mut forward: V3 = [sk.look_forward[0], sk.look_forward[1], sk.look_forward[2]];
    rotate(&mut forward, &rotation, 1.0);
    pose.misc[21..24].copy_from_slice(&forward);

    let edit = preview.and_then(|p| p.edit(sk.look, 3));
    let channel = clip.and_then(|c| c.control(sk.look));
    let mut target: V3 = [0.0; 3];
    if let Some(edit) = edit {
        target.copy_from_slice(edit);
    } else {
        let mut reach = 0.0;
        if neck >= 0 {
            let n = neck as usize * WS + 12;
            let axis = [
                pose.world[offset] - pose.world[n],
                pose.world[offset + 1] - pose.world[n + 1],
                pose.world[offset + 2] - pose.world[n + 2],
            ];
            reach = hypot(&axis);
        }
        reach *= LOOK_REACH;
        if !truthy(reach) {
            reach = 0.5;
        }
        for i in 0..3 {
            target[i] = pose.world[offset + i] + forward[i] * reach;
        }
        // An axis with no keys holds where the head faces, like a hand's unkeyed axis.
        if let Some(channel) = channel {
            sample_channel(&channel, frame, &mut target, 0, false);
        }
    }
    let at = sk.look as usize * 3;
    pose.control_positions[at..at + 3].copy_from_slice(&target);
    pose.misc[18..21].copy_from_slice(&target);
    if edit.is_none() && channel.is_none() {
        return;
    }

    let mut weight = 1.0;
    if let Some(value) = clip.and_then(|c| sample_curve(c.look_weight, frame)) {
        weight = clamp(value, 0.0, 1.0);
    }
    pose.misc[13] = weight;
    if !truthy(weight) {
        return;
    }

    let mut axis = [0.0; 3];
    for i in 0..3 {
        axis[i] = target[i] - pose.world[offset + i];
    }
    let distance = hypot(&axis);
    if !(distance > 1e-9) {
        return;
    }
    let cos = clamp(
        (forward[0] * axis[0] + forward[1] * axis[1] + forward[2] * axis[2]) / distance,
        -1.0,
        1.0,
    );
    let angle = cos.acos();
    // The turn axis is forward × aim. A target straight behind turns the head about world up.
    axis = crate::limb::cross(&forward, &axis);
    if hypot(&axis) <= distance * 1e-9 {
        if cos > 0.0 {
            return;
        }
        axis = [
            -forward[1] * forward[0],
            1.0 - forward[1] * forward[1],
            -forward[1] * forward[2],
        ];
        if hypot(&axis) < 1e-9 {
            axis = [1.0, 0.0, 0.0];
        }
    }
    let size = hypot(&axis);
    let span = MAX_LOOK - LOOK_KNEE;
    let turn = weight
        * if angle <= LOOK_KNEE {
            angle
        } else {
            LOOK_KNEE + span * (1.0 - exp((LOOK_KNEE - angle) / span))
        };
    let sin = (turn / 2.0).sin() / size;
    let swing = [
        axis[0] * sin,
        axis[1] * sin,
        axis[2] * sin,
        (turn / 2.0).cos(),
    ];

    // A world turn W on a head under parent P is the local turn P⁻¹ W P.
    let mut parent = if neck >= 0 {
        joint_rotation(sk.parents, pose.local, neck)
    } else {
        [0.0, 0.0, 0.0, 1.0]
    };
    let swing = multiply_quaternion(&swing, &parent);
    for v in &mut parent[..3] {
        *v = -*v;
    }
    let swing = multiply_quaternion(&parent, &swing);
    let local = head_at * LS + 3;
    let turned = multiply_quaternion(&swing, &pose.local[local..local + 4]);
    pose.local[local..local + 4].copy_from_slice(&turned);
    pose.update_world();
}

/// Ranged world compose for the probes of the body solve.
pub fn update_probe(pose: &mut Pose, start: usize, end: usize) {
    compute_world(
        pose.sk.parents,
        pose.local,
        pose.world,
        Some(pose.sk.probe_joints),
        start,
        end,
    );
}

/// `workspace_len` for the skeleton descriptor at `skeleton`.
#[no_mangle]
pub unsafe extern "C" fn workspace_len_of(skeleton: usize) -> usize {
    workspace_len(&Skeleton::read(skeleton))
}

/// Words of one frame's ride block in `solve_range`: a present flag, then the 23 of `solve_pose`.
const RIDE_WORDS: usize = 24;

/// One frame: the clip's solve, then the parent placement and the collisions.
unsafe fn solve_frame(
    sk: Skeleton,
    clip: Option<&Clip>,
    frame: f64,
    preview: Option<&Preview>,
    pose: &mut Pose,
    parent: usize,
    collisions: usize,
    colliders: usize,
) {
    solve(sk, clip, frame, preview, pose);
    if parent != 0 {
        // A block of the parent joint's world matrix and the span's offset, 23 slots.
        let block = f64s(parent as *const f64, 23);
        place_on_parent(block, pose.local, pose.authored, pose.control_local);
        pose.update_world();
    }
    if collisions != 0 {
        // A count, then a descriptor pointer per collision; a collider block per collision.
        let n = f64s(collisions as *const f64, 1)[0] as usize;
        let descriptors = f64s((collisions + 8) as *const f64, n);
        let blocks = f64s(colliders as *const f64, n * COLLIDER_WORDS);
        let mut fk = pose.fk;
        collide(
            sk.parents,
            pose.local,
            pose.world,
            &mut fk,
            pose.ik_tip,
            descriptors,
            frame,
            blocks,
        );
        pose.fk = fk;
        pose.misc[5..13].copy_from_slice(&fk);
    }
}

/// `solvePose`: descriptors for the skeleton, clip (0 for none) and preview (0 for none), a frame
/// and a zeroed workspace of `workspace_len_of` slots, which holds the pose afterwards.
#[no_mangle]
pub unsafe extern "C" fn solve_pose(
    skeleton: usize,
    clip: usize,
    frame: f64,
    preview: usize,
    workspace: usize,
    parent: usize,
    collisions: usize,
    colliders: usize,
) {
    let sk = Skeleton::read(skeleton);
    let clip = if clip == 0 {
        None
    } else {
        Some(Clip::read(clip))
    };
    let preview = if preview == 0 {
        None
    } else {
        Some(Preview::read(preview, sk.count))
    };
    let slab = core::slice::from_raw_parts_mut(workspace as *mut f64, workspace_len(&sk));
    let mut pose = Pose::carve(sk, slab);
    solve_frame(
        sk,
        clip.as_ref(),
        frame,
        preview.as_ref(),
        &mut pose,
        parent,
        collisions,
        colliders,
    );
}

/// Many frames in one call. `frames` holds `count` frame numbers. `rides` (0 for none) holds
/// `RIDE_WORDS` per frame: a flag, then the block `solve_pose` takes as its parent. `colliders`
/// holds one collider block per collision per frame. Per frame `out` gets the world matrix
/// (16 slots) of each of `joint_count` joints listed in `joints` (i32), or only its position
/// (3 slots) when `matrices` is 0. The workspace carries over between frames, as a reused
/// `Pose` does in the TypeScript loop.
#[no_mangle]
pub unsafe extern "C" fn solve_range(
    skeleton: usize,
    clip: usize,
    frames: usize,
    count: usize,
    workspace: usize,
    rides: usize,
    collisions: usize,
    colliders: usize,
    joints: usize,
    joint_count: usize,
    matrices: usize,
    out: usize,
) {
    let sk = Skeleton::read(skeleton);
    let clip = if clip == 0 {
        None
    } else {
        Some(Clip::read(clip))
    };
    let slab = core::slice::from_raw_parts_mut(workspace as *mut f64, workspace_len(&sk));
    let mut pose = Pose::carve(sk, slab);
    let frames = f64s(frames as *const f64, count);
    let joints: &[i32] = raw(joints, joint_count);
    let width = if matrices != 0 { 16 } else { 3 };
    let per_collisions = if collisions != 0 {
        f64s(collisions as *const f64, 1)[0] as usize * COLLIDER_WORDS
    } else {
        0
    };
    let out = core::slice::from_raw_parts_mut(out as *mut f64, count * joint_count * width);
    for (i, &frame) in frames.iter().enumerate() {
        let ride = if rides != 0 && f64s((rides + i * RIDE_WORDS * 8) as *const f64, 1)[0] != 0.0 {
            rides + (i * RIDE_WORDS + 1) * 8
        } else {
            0
        };
        let blocks = if collisions != 0 {
            colliders + i * per_collisions * 8
        } else {
            0
        };
        solve_frame(
            sk,
            clip.as_ref(),
            frame,
            None,
            &mut pose,
            ride,
            collisions,
            blocks,
        );
        for (j, &joint) in joints.iter().enumerate() {
            let w = joint as usize * WS;
            let at = (i * joint_count + j) * width;
            if matrices != 0 {
                out[at..at + 16].copy_from_slice(&pose.world[w..w + 16]);
            } else {
                out[at..at + 3].copy_from_slice(&pose.world[w + 12..w + 15]);
            }
        }
    }
}
