import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { fromGltf, type ImportedCharacter, type ImportOptions } from './gltf.ts'

/**
 * FBX import. ufbx, compiled to WebAssembly from `packages/io/fbx`, reads the
 * file and writes a GLB in meters with Y up, with pivots, geometric transforms
 * and inherit modes resolved. The glTF importer reads that GLB, so FBX and glTF
 * characters come in the same way.
 */

interface Exports {
  memory: WebAssembly.Memory
  _initialize(): void
  fbx_alloc(size: number): number
  fbx_free(pointer: number): void
  fbx_convert(pointer: number, size: number, withAnimations: number): number
  fbx_output(): number
  fbx_output_size(): number
  fbx_message(): number
}

let converter: Promise<Exports> | undefined

// The converter never touches files. It only links these from the C library.
const unsupported = () => 52

function instantiate(): Promise<Exports> {
  converter ??= (async () => {
    const { default: base64 } = await import('./fbx-wasm.ts')
    const binary = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0))
    let memory: WebAssembly.Memory | undefined
    const wasi = {
      fd_close: unsupported,
      fd_seek: unsupported,
      fd_write: unsupported,
      random_get(pointer: number, length: number) {
        new Uint8Array(memory!.buffer, pointer, length).fill(0)
        return 0
      },
    }
    const { instance } = await WebAssembly.instantiate(binary, { wasi_snapshot_preview1: wasi })
    const exports = instance.exports as unknown as Exports
    memory = exports.memory
    exports['_initialize']()
    return exports
  })()
  return converter
}

function cString(memory: WebAssembly.Memory, pointer: number): string {
  const bytes = new Uint8Array(memory.buffer)
  let end = pointer
  while (bytes[end]) end++
  return new TextDecoder().decode(bytes.subarray(pointer, end))
}

/** Converts an FBX file, binary or ASCII, to a GLB. */
export async function fbxToGlb(data: ArrayBuffer, withAnimations = true): Promise<ArrayBuffer> {
  const wasm = await instantiate()
  const pointer = wasm.fbx_alloc(data.byteLength)
  if (!pointer) throw new Error('This FBX file is too large to open.')
  try {
    new Uint8Array(wasm.memory.buffer, pointer, data.byteLength).set(new Uint8Array(data))
    if (wasm.fbx_convert(pointer, data.byteLength, withAnimations ? 1 : 0) !== 0) {
      throw new Error(`Could not read this FBX file. ${cString(wasm.memory, wasm.fbx_message())}`)
    }
    const start = wasm.fbx_output()
    return wasm.memory.buffer.slice(start, start + wasm.fbx_output_size())
  } finally {
    wasm.fbx_free(pointer)
  }
}

const loader = new GLTFLoader()

/** Parse an FBX file. `resourcePath` resolves external textures, usually the file's folder. */
export async function parseFbx(
  data: ArrayBuffer,
  uri: string,
  resourcePath = '',
  options: ImportOptions = {},
): Promise<ImportedCharacter> {
  const glb = await fbxToGlb(data, !options.skipAnimations)
  const gltf = await loader.parseAsync(glb, resourcePath)
  const extras = gltf.asset['extras'] as { fps?: unknown } | undefined
  const fps = typeof extras?.fps === 'number' && extras.fps > 0 ? extras.fps : undefined
  return fromGltf(gltf, uri, { ...(fps ? { fps } : {}), ...options })
}

export async function loadFbx(
  url: string,
  options: ImportOptions = {},
): Promise<ImportedCharacter> {
  const response = await fetch(url)
  if (!response.ok) throw new Error(`Could not read ${url}: ${response.status}`)
  return parseFbx(
    await response.arrayBuffer(),
    url,
    url.slice(0, url.lastIndexOf('/') + 1),
    options,
  )
}
