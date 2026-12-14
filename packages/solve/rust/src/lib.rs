//! The pose solve in Rust, compiled to WebAssembly. Every export takes offsets into linear memory
//! and reads or writes f64 slots there, the same flat layout as the TypeScript solve, and
//! allocates nothing: JS owns the memory (see `src/wasm.ts`). A pointer is a byte offset.
//!
//! Each section of the TypeScript solve gets a module here with the same name, and its exports
//! are named like the TypeScript function in snake case.

mod body;
mod collide;
mod contacts;
mod layout;
mod limb;
mod math;
mod parenting;
mod pose;
mod sample;
mod skin;

/// First byte JS may use. Rust's stack and data sit below it.
#[no_mangle]
pub extern "C" fn heap_base() -> usize {
    extern "C" {
        static __heap_base: u8;
    }
    core::ptr::addr_of!(__heap_base) as usize
}

// Slice helpers: a pointer and a length in f64 slots, as JS laid them out.
pub(crate) unsafe fn f64s<'a>(ptr: *const f64, len: usize) -> &'a [f64] {
    core::slice::from_raw_parts(ptr, len)
}
#[allow(dead_code)]
pub(crate) unsafe fn f64s_mut<'a>(ptr: *mut f64, len: usize) -> &'a mut [f64] {
    core::slice::from_raw_parts_mut(ptr, len)
}

/// A typed slice of `len` items at byte offset `ptr` in linear memory.
pub(crate) unsafe fn raw<'a, T>(ptr: usize, len: usize) -> &'a [T] {
    core::slice::from_raw_parts(ptr as *const T, len)
}
