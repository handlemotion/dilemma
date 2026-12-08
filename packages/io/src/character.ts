import { loadFbx } from './fbx.ts'
import { loadGltf, type ImportedCharacter, type ImportOptions } from './gltf.ts'

/** The character file types the importer reads, by extension. */
export const CHARACTER_EXTENSIONS = ['glb', 'gltf', 'fbx'] as const

/** Loads a glTF or FBX character. `file` is its name or path, which says the format when `url` can't. */
export function loadCharacter(
  url: string,
  file: string,
  options: ImportOptions = {},
): Promise<ImportedCharacter> {
  return /\.fbx$/i.test(file) ? loadFbx(url, options) : loadGltf(url, options)
}
