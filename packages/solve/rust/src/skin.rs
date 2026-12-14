//! Linear blend skinning of a mesh's positions, for picking (`packages/view/src/picking.ts`).
//!
//! Same arithmetic as three's `SkinnedMesh.applyBoneTransform` followed by the mesh's world
//! matrix, in f64, with the result stored as f32 like the geometry it replaces.

/// `bones` holds one column-major 4x4 affine matrix per bone (bone world times inverse bind
/// times bind matrix); `after` is the bind inverse times the mesh's world matrix. Positions are
/// `count` xyz f32 triples, skin indices and weights `count` groups of four.
#[no_mangle]
pub unsafe extern "C" fn skin_positions(
    positions: *const f32,
    skin_index: *const u16,
    skin_weight: *const f32,
    count: usize,
    bones: *const f64,
    bone_count: usize,
    after: *const f64,
    out: *mut f32,
) {
    let positions = core::slice::from_raw_parts(positions, count * 3);
    let skin_index = core::slice::from_raw_parts(skin_index, count * 4);
    let skin_weight = core::slice::from_raw_parts(skin_weight, count * 4);
    let bones = crate::f64s(bones, bone_count * 16);
    let after = crate::f64s(after, 16);
    let out = core::slice::from_raw_parts_mut(out, count * 3);
    for i in 0..count {
        let p = [
            positions[i * 3] as f64,
            positions[i * 3 + 1] as f64,
            positions[i * 3 + 2] as f64,
        ];
        let mut s = [0.0f64; 3];
        for k in 0..4 {
            let w = skin_weight[i * 4 + k] as f64;
            let b = skin_index[i * 4 + k] as usize;
            if w == 0.0 || b >= bone_count {
                continue;
            }
            let m = apply(&bones[b * 16..b * 16 + 16], p);
            s[0] += m[0] * w;
            s[1] += m[1] * w;
            s[2] += m[2] * w;
        }
        let r = apply(after, s);
        out[i * 3] = r[0] as f32;
        out[i * 3 + 1] = r[1] as f32;
        out[i * 3 + 2] = r[2] as f32;
    }
}

#[inline]
fn apply(m: &[f64], p: [f64; 3]) -> [f64; 3] {
    [
        m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12],
        m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13],
        m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14],
    ]
}
