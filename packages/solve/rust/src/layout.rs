//! Buffer layout shared with TypeScript (`skeleton.ts`). `src/wasm.test.ts`-level parity checks
//! compare these against the TypeScript constants, so they cannot drift.
//!
//! Skeleton, clip and pose arrays are copied into wasm memory as they are in TypeScript, and a
//! function takes the byte offset of each array it reads or writes:
//!   rest, local, authored, control_local : count * LOCAL_STRIDE f64
//!   world                                : count * WORLD_STRIDE f64
//!   curve keys                           : keys * CURVE_STRIDE f64
//!   parents, controls, ...               : i32 (Int32Array) / u8 (Uint8Array)

pub const LOCAL_STRIDE: usize = 10;
pub const WORLD_STRIDE: usize = 16;
pub const CURVE_STRIDE: usize = 7;

#[no_mangle]
pub extern "C" fn local_stride() -> usize {
    LOCAL_STRIDE
}
#[no_mangle]
pub extern "C" fn world_stride() -> usize {
    WORLD_STRIDE
}
#[no_mangle]
pub extern "C" fn curve_stride() -> usize {
    CURVE_STRIDE
}

/// Floats per contact in a contact track, and where its blend-in and blend-out lengths sit.
pub const CONTACT_STRIDE: usize = 11;
pub const CONTACT_BLEND_IN: usize = 9;
pub const CONTACT_BLEND_OUT: usize = 10;
