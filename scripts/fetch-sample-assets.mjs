// Downloads the test characters the import tests use: skinned glTF models from
// the Khronos glTF Sample Assets into fixtures/khronos/, and FBX files from
// ufbx's test data into fixtures/ufbx/, each with its license file. Tests that
// need them skip when they are missing. Check the licenses before reuse.
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'

const KHRONOS = 'https://raw.githubusercontent.com/KhronosGroup/glTF-Sample-Assets/main/Models'
const MODELS = [
  { name: 'CesiumMan', file: 'glTF-Binary/CesiumMan.glb' },
  { name: 'RiggedFigure', file: 'glTF-Binary/RiggedFigure.glb' },
  { name: 'Fox', file: 'glTF-Binary/Fox.glb' },
]

// Pinned to the ufbx release whose source is in packages/io/fbx.
const UFBX = 'https://raw.githubusercontent.com/ufbx/ufbx/v0.24.0'
const UFBX_FILES = [
  'blender_279_sausage_7400_binary.fbx',
  'blender_279_sausage_base_0.obj',
  'blender_279_sausage_spin_15.obj',
  'maya_game_sausage_7500_binary_wiggle.fbx',
  'max_transformed_skin_7500_binary.fbx',
  'maya_character_7500_binary.fbx',
  'maya_character_6100_ascii.fbx',
  'maya_blend_shape_cube_7700_binary.fbx',
  'blender_340_mirrored_normals_7400_binary.fbx',
]

const fixtures = path.resolve(import.meta.dirname, '..', 'fixtures')

async function download(url, file) {
  const response = await fetch(url)
  if (!response.ok) throw new Error(`${url}: ${response.status}`)
  await writeFile(file, Buffer.from(await response.arrayBuffer()))
}

for (const model of MODELS) {
  const dir = path.join(fixtures, 'khronos', model.name)
  await mkdir(dir, { recursive: true })
  for (const file of [model.file, 'LICENSE.md']) {
    await download(`${KHRONOS}/${model.name}/${file}`, path.join(dir, path.basename(file)))
  }
  console.log(`fetched ${model.name}`)
}

const ufbx = path.join(fixtures, 'ufbx')
await mkdir(ufbx, { recursive: true })
await download(`${UFBX}/LICENSE`, path.join(ufbx, 'LICENSE'))
for (const file of UFBX_FILES) await download(`${UFBX}/data/${file}`, path.join(ufbx, file))
console.log(`fetched ${UFBX_FILES.length} ufbx test files`)
