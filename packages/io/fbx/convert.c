// FBX to GLB for Dilemma's importer, on ufbx (vendored next to this file).
// The output is a binary glTF in meters, Y up, with every bone of the file in
// each skin, so the glTF importer reads FBX characters the same way it reads glTF.
#include "ufbx.h"
#include <math.h>
#include <stdarg.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#define EXPORT(name) __attribute__((export_name(#name)))

typedef struct {
  char *data;
  size_t size, cap;
} Buf;

static int buf_reserve(Buf *b, size_t extra) {
  if (b->size + extra <= b->cap) return 1;
  size_t cap = b->cap ? b->cap : 4096;
  while (cap < b->size + extra) cap *= 2;
  char *data = realloc(b->data, cap);
  if (!data) return 0;
  b->data = data;
  b->cap = cap;
  return 1;
}

static int failed;

static void put(Buf *b, const void *data, size_t size) {
  if (!buf_reserve(b, size)) {
    failed = 1;
    return;
  }
  memcpy(b->data + b->size, data, size);
  b->size += size;
}

static void putf(Buf *b, const char *fmt, ...) {
  char tmp[512];
  va_list args;
  va_start(args, fmt);
  int n = vsnprintf(tmp, sizeof(tmp), fmt, args);
  va_end(args);
  if (n < 0) return;
  if ((size_t)n < sizeof(tmp)) {
    put(b, tmp, (size_t)n);
    return;
  }
  if (!buf_reserve(b, (size_t)n + 1)) {
    failed = 1;
    return;
  }
  va_start(args, fmt);
  vsnprintf(b->data + b->size, (size_t)n + 1, fmt, args);
  va_end(args);
  b->size += (size_t)n;
}

static void put_string(Buf *b, const char *s, size_t len) {
  put(b, "\"", 1);
  for (size_t i = 0; i < len; i++) {
    unsigned char c = (unsigned char)s[i];
    if (c == '"' || c == '\\') {
      char e[2] = {'\\', (char)c};
      put(b, e, 2);
    } else if (c < 0x20) {
      putf(b, "\\u%04x", c);
    } else {
      put(b, &s[i], 1);
    }
  }
  put(b, "\"", 1);
}

static void put_num(Buf *b, double v) {
  if (!isfinite(v)) v = 0;
  putf(b, "%.9g", v);
}

// --- Binary chunk: buffer views and accessors -------------------------------

static Buf bin, views, accessors;
static int num_views, num_accessors;

static int add_view(const void *data, size_t size, int target) {
  while (bin.size % 4) put(&bin, "", 1);
  if (num_views) put(&views, ",", 1);
  putf(&views, "{\"buffer\":0,\"byteOffset\":%zu,\"byteLength\":%zu", bin.size, size);
  if (target) putf(&views, ",\"target\":%d", target);
  put(&views, "}", 1);
  put(&bin, data, size);
  return num_views++;
}

// Component types.
#define FLOAT 5126
#define USHORT 5123
#define UINT 5125

static int add_accessor(const void *data, size_t count, int component, const char *type,
                        int width, int target, int with_bounds) {
  size_t component_size = component == USHORT ? 2 : 4;
  int view = add_view(data, count * width * component_size, target);
  if (num_accessors) put(&accessors, ",", 1);
  putf(&accessors, "{\"bufferView\":%d,\"componentType\":%d,\"count\":%zu,\"type\":\"%s\"", view,
       component, count, type);
  if (with_bounds && component == FLOAT && count) {
    const float *f = data;
    double lo[4], hi[4];
    for (int k = 0; k < width; k++) lo[k] = hi[k] = f[k];
    for (size_t i = 1; i < count; i++)
      for (int k = 0; k < width; k++) {
        double v = f[i * width + k];
        if (v < lo[k]) lo[k] = v;
        if (v > hi[k]) hi[k] = v;
      }
    put(&accessors, ",\"min\":[", 8);
    for (int k = 0; k < width; k++) {
      if (k) put(&accessors, ",", 1);
      put_num(&accessors, lo[k]);
    }
    put(&accessors, "],\"max\":[", 9);
    for (int k = 0; k < width; k++) {
      if (k) put(&accessors, ",", 1);
      put_num(&accessors, hi[k]);
    }
    put(&accessors, "]", 1);
  }
  put(&accessors, "}", 1);
  return num_accessors++;
}

// --- Scene -------------------------------------------------------------------

typedef struct {
  float position[3];
  float normal[3];
  float uv[2];
  uint16_t joints[4];
  float weights[4];
  uint32_t vertex; // index into ufbx_mesh.vertices, for blend shapes
} Vertex;

static ufbx_scene *scene;
// Every bone in the file, in node order. Each skin lists all of them.
static ufbx_node **joints;
static size_t num_joints;
static int32_t *joint_of_node; // node typed_id to joint index, or -1

static Buf meshes, materials, textures, images, animations;
static int num_meshes, num_materials, num_textures;
static int32_t *texture_of; // ufbx texture typed_id to glTF texture, or -1 (not yet), -2 (none)
static int32_t *material_of; // ufbx material typed_id to glTF material, or -1

static int is_joint_node(const ufbx_node *node) {
  return node->attrib_type == UFBX_ELEMENT_BONE;
}

static void collect_joints(void) {
  size_t count = scene->nodes.count;
  joint_of_node = malloc(count * sizeof(int32_t));
  joints = malloc(count * sizeof(ufbx_node *));
  for (size_t i = 0; i < count; i++) joint_of_node[i] = -1;
  // Bones, and any node a skin cluster binds to, whatever its type.
  uint8_t *mark = calloc(count, 1);
  for (size_t i = 0; i < count; i++)
    if (is_joint_node(scene->nodes.data[i])) mark[i] = 1;
  for (size_t i = 0; i < scene->skin_clusters.count; i++) {
    ufbx_node *bone = scene->skin_clusters.data[i]->bone_node;
    if (bone) mark[bone->typed_id] = 1;
  }
  // A file with no bones, such as a prop or a rigid mechanical rig, poses every node.
  int any = 0;
  for (size_t i = 0; i < count; i++) any |= mark[i];
  if (!any)
    for (size_t i = 0; i < count; i++) mark[i] = !scene->nodes.data[i]->is_root;
  num_joints = 0;
  for (size_t i = 0; i < count; i++) {
    if (!mark[i]) continue;
    joint_of_node[i] = (int32_t)num_joints;
    joints[num_joints++] = scene->nodes.data[i];
  }
  free(mark);
}

/** Whether a node and everything above it are visible. Hidden meshes, such as sculpt targets, don't import. */
static int shown(const ufbx_node *node) {
  for (const ufbx_node *n = node; n; n = n->parent)
    if (!n->visible && !n->is_root) return 0;
  return 1;
}

/** The joint a rigid mesh moves with: its node, or the nearest joint above it. */
static int32_t rigid_joint(const ufbx_node *node) {
  for (const ufbx_node *n = node; n; n = n->parent)
    if (joint_of_node[n->typed_id] >= 0) return joint_of_node[n->typed_id];
  return -1;
}

static const char *mime_of(const char *name, size_t len) {
  const char *dot = NULL;
  for (size_t i = 0; i < len; i++)
    if (name[i] == '.') dot = name + i;
  if (!dot) return NULL;
  size_t n = len - (size_t)(dot - name);
  char ext[8] = {0};
  if (n >= sizeof(ext)) return NULL;
  for (size_t i = 0; i < n; i++) {
    char c = dot[i];
    ext[i] = (char)(c >= 'A' && c <= 'Z' ? c + 32 : c);
  }
  if (!strcmp(ext, ".png")) return "image/png";
  if (!strcmp(ext, ".jpg") || !strcmp(ext, ".jpeg")) return "image/jpeg";
  if (!strcmp(ext, ".webp")) return "image/webp";
  return NULL;
}

/** The image type of embedded bytes, by their signature. */
static const char *mime_of_content(ufbx_blob content) {
  const unsigned char *b = content.data;
  if (content.size >= 8 && !memcmp(b, "\x89PNG\r\n\x1a\n", 8)) return "image/png";
  if (content.size >= 3 && b[0] == 0xFF && b[1] == 0xD8 && b[2] == 0xFF) return "image/jpeg";
  if (content.size >= 12 && !memcmp(b, "RIFF", 4) && !memcmp(b + 8, "WEBP", 4)) return "image/webp";
  return NULL;
}

static int texture_index(const ufbx_texture *texture) {
  if (!texture) return -1;
  // Layered and procedural textures point at the file textures they use.
  if (texture->type != UFBX_TEXTURE_FILE && texture->file_textures.count)
    texture = texture->file_textures.data[0];
  if (texture->type != UFBX_TEXTURE_FILE) return -1;
  int32_t *slot = &texture_of[texture->typed_id];
  if (*slot != -1) return *slot >= 0 ? *slot : -1;
  ufbx_string path = texture->relative_filename.length ? texture->relative_filename
                                                        : texture->filename;
  const char *mime = texture->content.size ? mime_of_content(texture->content)
                                           : mime_of(path.data, path.length);
  if (!mime) {
    *slot = -2;
    return -1;
  }
  if (num_textures) put(&images, ",", 1);
  if (texture->content.size) {
    int view = add_view(texture->content.data, texture->content.size, 0);
    putf(&images, "{\"bufferView\":%d,\"mimeType\":\"%s\"}", view, mime);
  } else {
    // A relative URI, resolved against the FBX's folder. Percent-encode what a URI can't hold.
    put(&images, "{\"uri\":\"", 8);
    for (size_t i = 0; i < path.length; i++) {
      unsigned char c = (unsigned char)path.data[i];
      if (c == '\\') c = '/';
      if ((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') ||
          strchr("-_.~/", c))
        put(&images, &c, 1);
      else
        putf(&images, "%%%02X", c);
    }
    put(&images, "\"}", 2);
  }
  if (num_textures) put(&textures, ",", 1);
  putf(&textures, "{\"source\":%d}", num_textures);
  *slot = num_textures;
  return num_textures++;
}

static double clamp01(double v) { return v < 0 ? 0 : v > 1 ? 1 : v; }

static int material_index(const ufbx_material *material) {
  if (!material) return -1;
  int32_t *slot = &material_of[material->typed_id];
  if (*slot >= 0) return *slot;
  const ufbx_material_map *base = &material->pbr.base_color;
  double factor = material->pbr.base_factor.has_value ? material->pbr.base_factor.value_real : 1;
  double r = 0.8, g = 0.8, b = 0.8, a = 1;
  if (base->has_value) {
    r = base->value_vec4.x * factor;
    g = base->value_vec4.y * factor;
    b = base->value_vec4.z * factor;
    if (base->value_components >= 4) a = base->value_vec4.w;
  }
  if (material->pbr.opacity.has_value) a = material->pbr.opacity.value_real;
  int color_texture = texture_index(base->texture_enabled ? base->texture : NULL);
  if (color_texture < 0 && material->fbx.diffuse_color.texture_enabled)
    color_texture = texture_index(material->fbx.diffuse_color.texture);
  int normal_texture = texture_index(material->pbr.normal_map.texture_enabled
                                         ? material->pbr.normal_map.texture
                                         : NULL);
  double roughness =
      material->pbr.roughness.has_value ? clamp01(material->pbr.roughness.value_real) : 0.8;
  double metalness =
      material->pbr.metalness.has_value ? clamp01(material->pbr.metalness.value_real) : 0;

  if (num_materials) put(&materials, ",", 1);
  put(&materials, "{\"name\":", 8);
  put_string(&materials, material->name.data, material->name.length);
  put(&materials, ",\"pbrMetallicRoughness\":{\"baseColorFactor\":[", 44);
  put_num(&materials, clamp01(r));
  put(&materials, ",", 1);
  put_num(&materials, clamp01(g));
  put(&materials, ",", 1);
  put_num(&materials, clamp01(b));
  put(&materials, ",", 1);
  put_num(&materials, clamp01(a));
  put(&materials, "],\"metallicFactor\":", 19);
  put_num(&materials, metalness);
  put(&materials, ",\"roughnessFactor\":", 19);
  put_num(&materials, roughness);
  if (color_texture >= 0) putf(&materials, ",\"baseColorTexture\":{\"index\":%d}", color_texture);
  put(&materials, "}", 1);
  if (normal_texture >= 0) putf(&materials, ",\"normalTexture\":{\"index\":%d}", normal_texture);
  if (a < 1) put(&materials, ",\"alphaMode\":\"BLEND\"", 20);
  put(&materials, "}", 1);
  *slot = num_materials;
  return num_materials++;
}

static void gltf_matrix(float *out, const ufbx_matrix *m) {
  // glTF matrices are column major 4x4.
  float values[16] = {
      (float)m->m00, (float)m->m10, (float)m->m20, 0, (float)m->m01, (float)m->m11,
      (float)m->m21, 0, (float)m->m02, (float)m->m12, (float)m->m22, 0,
      (float)m->m03, (float)m->m13, (float)m->m23, 1,
  };
  memcpy(out, values, sizeof(values));
}

typedef struct {
  uint32_t cluster;
  float weight;
} Influence;

/** Top four influences of a vertex, as joint indices with weights that sum to one. */
static void skin_vertex(const ufbx_skin_deformer *skin, uint32_t vertex, uint16_t *out_joints,
                        float *out_weights) {
  Influence top[4] = {{0, 0}, {0, 0}, {0, 0}, {0, 0}};
  int n = 0;
  if (vertex < skin->vertices.count) {
    ufbx_skin_vertex sv = skin->vertices.data[vertex];
    for (uint32_t i = 0; i < sv.num_weights; i++) {
      ufbx_skin_weight w = skin->weights.data[sv.weight_begin + i];
      ufbx_node *bone = skin->clusters.data[w.cluster_index]->bone_node;
      if (!bone || w.weight <= 0) continue;
      Influence in = {(uint32_t)joint_of_node[bone->typed_id], (float)w.weight};
      // Insert sorted by weight, keeping the four largest.
      int at = n < 4 ? n : 4;
      while (at > 0 && top[at - 1].weight < in.weight) {
        if (at < 4) top[at] = top[at - 1];
        at--;
      }
      if (at < 4) top[at] = in;
      if (n < 4) n++;
    }
  }
  float total = 0;
  for (int k = 0; k < n; k++) total += top[k].weight;
  for (int k = 0; k < 4; k++) {
    out_joints[k] = k < n ? (uint16_t)top[k].cluster : 0;
    out_weights[k] = k < n && total > 0 ? top[k].weight / total : 0;
  }
}

/**
 * Writes one glTF mesh for a node's mesh, one primitive per material, skinned to
 * every joint. A mesh with no skin of its own moves rigidly with its joint.
 * Returns the skin's inverse bind matrices accessor through out_ibm, or -1.
 */
static int write_mesh(const ufbx_node *node, int *out_ibm) {
  const ufbx_mesh *mesh = node->mesh;
  const ufbx_skin_deformer *skin = mesh->skin_deformers.count ? mesh->skin_deformers.data[0] : NULL;
  int32_t rigid = skin ? -1 : rigid_joint(node);
  int skinned = skin != NULL || rigid >= 0;
  *out_ibm = -1;

  if (skinned) {
    // The mesh node sits at the scene root with no transform, and its vertices are moved to
    // world space. Inverse bind matrices take them back to geometry space, then into each
    // joint's space as the skin bound them.
    ufbx_matrix world_to_geometry = ufbx_matrix_invert(&node->geometry_to_world);
    float *ibm = malloc(num_joints * 16 * sizeof(float));
    for (size_t j = 0; j < num_joints; j++) {
      ufbx_matrix to_bone;
      int bound = 0;
      if (skin)
        for (size_t c = 0; c < skin->clusters.count; c++) {
          const ufbx_skin_cluster *cluster = skin->clusters.data[c];
          if (cluster->bone_node == joints[j]) {
            to_bone = ufbx_matrix_mul(&cluster->geometry_to_bone, &world_to_geometry);
            bound = 1;
            break;
          }
        }
      if (!bound) to_bone = ufbx_matrix_invert(&joints[j]->node_to_world);
      gltf_matrix(ibm + j * 16, &to_bone);
    }
    *out_ibm = add_accessor(ibm, num_joints, FLOAT, "MAT4", 16, 0, 0);
    free(ibm);
  }

  // Skinned meshes sit at the scene root, so their geometry goes to world space.
  // Others stay under their node, in node space.
  const ufbx_matrix *to_space = skinned ? &node->geometry_to_world : &node->geometry_to_node;
  ufbx_matrix normal_matrix = ufbx_matrix_for_normals(to_space);
  // A mirroring transform turns faces inside out once it's baked in. Swapping two
  // corners of each triangle turns them back.
  int mirrored = ufbx_matrix_determinant(to_space) < 0;
  size_t max_tri = mesh->max_face_triangles * 3;
  uint32_t *tri = malloc((max_tri ? max_tri : 3) * sizeof(uint32_t));
  ufbx_mesh_part whole = {0};
  size_t num_parts = mesh->material_parts.count;
  const ufbx_mesh_part *parts = mesh->material_parts.data;
  uint32_t *all_faces = NULL;
  if (!num_parts) {
    all_faces = malloc((mesh->num_faces ? mesh->num_faces : 1) * sizeof(uint32_t));
    for (size_t i = 0; i < mesh->num_faces; i++) all_faces[i] = (uint32_t)i;
    whole.num_faces = mesh->num_faces;
    whole.num_triangles = mesh->num_triangles;
    whole.face_indices.data = all_faces;
    whole.face_indices.count = mesh->num_faces;
    parts = &whole;
    num_parts = 1;
  }

  // Blend shapes: the full-weight shape of each channel.
  size_t num_shapes = 0;
  const ufbx_blend_shape *shapes[256];
  const char *shape_names[256];
  size_t shape_name_lengths[256];
  double shape_weights[256];
  for (size_t d = 0; d < mesh->blend_deformers.count; d++) {
    const ufbx_blend_deformer *deformer = mesh->blend_deformers.data[d];
    for (size_t c = 0; c < deformer->channels.count && num_shapes < 256; c++) {
      const ufbx_blend_channel *channel = deformer->channels.data[c];
      const ufbx_blend_shape *shape = channel->target_shape;
      if (!shape && channel->keyframes.count)
        shape = channel->keyframes.data[channel->keyframes.count - 1].shape;
      if (!shape) continue;
      shapes[num_shapes] = shape;
      shape_names[num_shapes] = channel->name.data;
      shape_name_lengths[num_shapes] = channel->name.length;
      shape_weights[num_shapes] = channel->weight;
      num_shapes++;
    }
  }

  Buf prims = {0};
  int num_prims = 0;
  for (size_t p = 0; p < num_parts; p++) {
    const ufbx_mesh_part *part = &parts[p];
    if (!part->num_triangles) continue;
    size_t count = part->num_triangles * 3;
    Vertex *verts = calloc(count, sizeof(Vertex));
    size_t n = 0;
    for (size_t f = 0; f < part->face_indices.count; f++) {
      ufbx_face face = mesh->faces.data[part->face_indices.data[f]];
      uint32_t tris = ufbx_triangulate_face(tri, max_tri, mesh, face);
      for (uint32_t k = 0; k < tris * 3; k++) {
        uint32_t corner = k % 3;
        uint32_t ix = tri[mirrored && corner ? k - corner + 3 - corner : k];
        Vertex *v = &verts[n++];
        ufbx_vec3 pos = ufbx_transform_position(to_space, ufbx_get_vertex_vec3(&mesh->vertex_position, ix));
        v->position[0] = (float)pos.x;
        v->position[1] = (float)pos.y;
        v->position[2] = (float)pos.z;
        if (mesh->vertex_normal.exists) {
          ufbx_vec3 nor =
              ufbx_transform_direction(&normal_matrix, ufbx_get_vertex_vec3(&mesh->vertex_normal, ix));
          double len = sqrt(nor.x * nor.x + nor.y * nor.y + nor.z * nor.z);
          if (len > 0) {
            v->normal[0] = (float)(nor.x / len);
            v->normal[1] = (float)(nor.y / len);
            v->normal[2] = (float)(nor.z / len);
          }
        }
        if (mesh->vertex_uv.exists) {
          ufbx_vec2 uv = ufbx_get_vertex_vec2(&mesh->vertex_uv, ix);
          v->uv[0] = (float)uv.x;
          v->uv[1] = (float)(1.0 - uv.y);
        }
        v->vertex = mesh->vertex_indices.data[ix];
        if (skin) {
          skin_vertex(skin, v->vertex, v->joints, v->weights);
        } else if (rigid >= 0) {
          v->joints[0] = (uint16_t)rigid;
          v->weights[0] = 1;
        }
      }
    }
    uint32_t *indices = malloc(n * sizeof(uint32_t));
    ufbx_vertex_stream stream = {verts, n, sizeof(Vertex)};
    ufbx_error error;
    size_t unique = ufbx_generate_indices(&stream, 1, indices, n, NULL, &error);
    if (error.type != UFBX_ERROR_NONE) {
      free(verts);
      free(indices);
      continue;
    }

    // Split the interleaved vertices into one array per attribute.
    float *positions = malloc(unique * 3 * sizeof(float));
    float *normals = malloc(unique * 3 * sizeof(float));
    float *uvs = malloc(unique * 2 * sizeof(float));
    uint16_t *joint_ids = malloc(unique * 4 * sizeof(uint16_t));
    float *weights = malloc(unique * 4 * sizeof(float));
    for (size_t i = 0; i < unique; i++) {
      memcpy(positions + i * 3, verts[i].position, 12);
      memcpy(normals + i * 3, verts[i].normal, 12);
      memcpy(uvs + i * 2, verts[i].uv, 8);
      memcpy(joint_ids + i * 4, verts[i].joints, 8);
      memcpy(weights + i * 4, verts[i].weights, 16);
    }
    int a_pos = add_accessor(positions, unique, FLOAT, "VEC3", 3, 34962, 1);
    int a_nor = mesh->vertex_normal.exists ? add_accessor(normals, unique, FLOAT, "VEC3", 3, 34962, 0) : -1;
    int a_uv = mesh->vertex_uv.exists ? add_accessor(uvs, unique, FLOAT, "VEC2", 2, 34962, 0) : -1;
    int a_joints = skinned ? add_accessor(joint_ids, unique, USHORT, "VEC4", 4, 34962, 0) : -1;
    int a_weights = skinned ? add_accessor(weights, unique, FLOAT, "VEC4", 4, 34962, 0) : -1;
    int a_index = add_accessor(indices, n, UINT, "SCALAR", 1, 34963, 0);

    const ufbx_material *material = NULL;
    if (part->index < node->materials.count) material = node->materials.data[part->index];
    else if (part->index < mesh->materials.count) material = mesh->materials.data[part->index];
    int mat = material_index(material);

    if (num_prims) put(&prims, ",", 1);
    putf(&prims, "{\"attributes\":{\"POSITION\":%d", a_pos);
    if (a_nor >= 0) putf(&prims, ",\"NORMAL\":%d", a_nor);
    if (a_uv >= 0) putf(&prims, ",\"TEXCOORD_0\":%d", a_uv);
    if (a_joints >= 0) putf(&prims, ",\"JOINTS_0\":%d,\"WEIGHTS_0\":%d", a_joints, a_weights);
    putf(&prims, "},\"indices\":%d", a_index);
    if (mat >= 0) putf(&prims, ",\"material\":%d", mat);
    if (num_shapes) {
      put(&prims, ",\"targets\":[", 12);
      float *deltas = malloc(unique * 3 * sizeof(float));
      for (size_t s = 0; s < num_shapes; s++) {
        for (size_t i = 0; i < unique; i++) {
          ufbx_vec3 d = ufbx_get_blend_shape_vertex_offset(shapes[s], verts[i].vertex);
          d = ufbx_transform_direction(to_space, d);
          deltas[i * 3 + 0] = (float)d.x;
          deltas[i * 3 + 1] = (float)d.y;
          deltas[i * 3 + 2] = (float)d.z;
        }
        int a_delta = add_accessor(deltas, unique, FLOAT, "VEC3", 3, 34962, 1);
        putf(&prims, "%s{\"POSITION\":%d}", s ? "," : "", a_delta);
      }
      free(deltas);
      put(&prims, "]", 1);
    }
    put(&prims, "}", 1);
    num_prims++;

    free(positions);
    free(normals);
    free(uvs);
    free(joint_ids);
    free(weights);
    free(indices);
    free(verts);
  }
  free(tri);
  free(all_faces);

  if (!num_prims) {
    free(prims.data);
    return -1;
  }
  if (num_meshes) put(&meshes, ",", 1);
  put(&meshes, "{\"name\":", 8);
  put_string(&meshes, mesh->name.length ? mesh->name.data : node->name.data,
             mesh->name.length ? mesh->name.length : node->name.length);
  put(&meshes, ",\"primitives\":[", 15);
  put(&meshes, prims.data, prims.size);
  put(&meshes, "]", 1);
  if (num_shapes) {
    put(&meshes, ",\"weights\":[", 12);
    for (size_t s = 0; s < num_shapes; s++) {
      if (s) put(&meshes, ",", 1);
      put_num(&meshes, shape_weights[s]);
    }
    put(&meshes, "],\"extras\":{\"targetNames\":[", 27);
    for (size_t s = 0; s < num_shapes; s++) {
      if (s) put(&meshes, ",", 1);
      put_string(&meshes, shape_names[s], shape_name_lengths[s]);
    }
    put(&meshes, "]}", 2);
  }
  put(&meshes, "}", 1);
  free(prims.data);
  return num_meshes++;
}

static void put_transform(Buf *b, const ufbx_transform *t) {
  put(b, ",\"translation\":[", 16);
  put_num(b, t->translation.x);
  put(b, ",", 1);
  put_num(b, t->translation.y);
  put(b, ",", 1);
  put_num(b, t->translation.z);
  put(b, "],\"rotation\":[", 14);
  put_num(b, t->rotation.x);
  put(b, ",", 1);
  put_num(b, t->rotation.y);
  put(b, ",", 1);
  put_num(b, t->rotation.z);
  put(b, ",", 1);
  put_num(b, t->rotation.w);
  put(b, "],\"scale\":[", 11);
  put_num(b, t->scale.x);
  put(b, ",", 1);
  put_num(b, t->scale.y);
  put(b, ",", 1);
  put_num(b, t->scale.z);
  put(b, "]", 1);
}

static int differs(const float *a, const float *b, int n, float eps) {
  for (int i = 0; i < n; i++)
    if (fabsf(a[i] - b[i]) > eps) return 1;
  return 0;
}

/** Samples every node on every frame of each take. Only channels that move or leave rest are kept. */
static void write_animations(double fps, int *num_out) {
  size_t count = scene->nodes.count;
  int written = 0;
  for (size_t s = 0; s < scene->anim_stacks.count; s++) {
    const ufbx_anim_stack *stack = scene->anim_stacks.data[s];
    double span = stack->time_end - stack->time_begin;
    if (!(span >= 0) || span * fps > 1e6) continue;
    size_t frames = (size_t)llround(span * fps) + 1;
    float *times = malloc(frames * sizeof(float));
    for (size_t f = 0; f < frames; f++) times[f] = (float)(f / fps);
    float *t = malloc(frames * 3 * sizeof(float));
    float *r = malloc(frames * 4 * sizeof(float));
    float *sc = malloc(frames * 3 * sizeof(float));
    int a_time = -1;
    Buf samplers = {0}, channels = {0};
    int num_samplers = 0;
    for (size_t i = 0; i < count; i++) {
      const ufbx_node *node = scene->nodes.data[i];
      if (node->is_root) continue;
      for (size_t f = 0; f < frames; f++) {
        ufbx_transform x = ufbx_evaluate_transform(stack->anim, node, stack->time_begin + f / fps);
        t[f * 3 + 0] = (float)x.translation.x;
        t[f * 3 + 1] = (float)x.translation.y;
        t[f * 3 + 2] = (float)x.translation.z;
        r[f * 4 + 0] = (float)x.rotation.x;
        r[f * 4 + 1] = (float)x.rotation.y;
        r[f * 4 + 2] = (float)x.rotation.z;
        r[f * 4 + 3] = (float)x.rotation.w;
        sc[f * 3 + 0] = (float)x.scale.x;
        sc[f * 3 + 1] = (float)x.scale.y;
        sc[f * 3 + 2] = (float)x.scale.z;
        // Keep neighboring quaternions on one hemisphere.
        if (f > 0) {
          float *p = r + (f - 1) * 4, *q = r + f * 4;
          if (p[0] * q[0] + p[1] * q[1] + p[2] * q[2] + p[3] * q[3] < 0)
            for (int k = 0; k < 4; k++) q[k] = -q[k];
        }
      }
      const ufbx_transform *rest = &node->local_transform;
      float rest_t[3] = {(float)rest->translation.x, (float)rest->translation.y,
                         (float)rest->translation.z};
      float rest_r[4] = {(float)rest->rotation.x, (float)rest->rotation.y,
                         (float)rest->rotation.z, (float)rest->rotation.w};
      float neg_r[4] = {-rest_r[0], -rest_r[1], -rest_r[2], -rest_r[3]};
      float rest_s[3] = {(float)rest->scale.x, (float)rest->scale.y, (float)rest->scale.z};
      int moves_t = 0, moves_r = 0, moves_s = 0;
      for (size_t f = 0; f < frames; f++) {
        moves_t |= differs(t + f * 3, rest_t, 3, 1e-6f);
        moves_r |= differs(r + f * 4, rest_r, 4, 1e-6f) && differs(r + f * 4, neg_r, 4, 1e-6f);
        moves_s |= differs(sc + f * 3, rest_s, 3, 1e-6f);
      }
      if (!moves_t && !moves_r && !moves_s) continue;
      if (a_time < 0) a_time = add_accessor(times, frames, FLOAT, "SCALAR", 1, 0, 1);
      const char *paths[3] = {"translation", "rotation", "scale"};
      float *data[3] = {t, r, sc};
      int moves[3] = {moves_t, moves_r, moves_s};
      for (int k = 0; k < 3; k++) {
        if (!moves[k]) continue;
        int width = k == 1 ? 4 : 3;
        int a_out = add_accessor(data[k], frames, FLOAT, k == 1 ? "VEC4" : "VEC3", width, 0, 0);
        if (num_samplers) {
          put(&samplers, ",", 1);
          put(&channels, ",", 1);
        }
        putf(&samplers, "{\"input\":%d,\"output\":%d,\"interpolation\":\"LINEAR\"}", a_time, a_out);
        putf(&channels, "{\"sampler\":%d,\"target\":{\"node\":%zu,\"path\":\"%s\"}}", num_samplers,
             i, paths[k]);
        num_samplers++;
      }
    }
    if (num_samplers) {
      if (written) put(&animations, ",", 1);
      put(&animations, "{\"name\":", 8);
      put_string(&animations, stack->name.data, stack->name.length);
      put(&animations, ",\"samplers\":[", 13);
      put(&animations, samplers.data, samplers.size);
      put(&animations, "],\"channels\":[", 14);
      put(&animations, channels.data, channels.size);
      put(&animations, "]}", 2);
      written++;
    }
    free(samplers.data);
    free(channels.data);
    free(times);
    free(t);
    free(r);
    free(sc);
  }
  *num_out = written;
}

static void reset(void) {
  Buf *all[] = {&bin, &views, &accessors, &meshes, &materials, &textures, &images,
                &animations};
  for (size_t i = 0; i < sizeof(all) / sizeof(all[0]); i++) {
    free(all[i]->data);
    *all[i] = (Buf){0};
  }
  num_views = num_accessors = num_meshes = num_materials = num_textures = 0;
  free(joints);
  free(joint_of_node);
  free(texture_of);
  free(material_of);
  joints = NULL;
  joint_of_node = texture_of = material_of = NULL;
  num_joints = 0;
  failed = 0;
}

static char message[1024];
static Buf output;

EXPORT(fbx_alloc) void *fbx_alloc(size_t size) { return malloc(size); }
EXPORT(fbx_free) void fbx_free(void *ptr) { free(ptr); }
EXPORT(fbx_output) const char *fbx_output(void) { return output.data; }
EXPORT(fbx_output_size) size_t fbx_output_size(void) { return output.size; }
EXPORT(fbx_message) const char *fbx_message(void) { return message; }

/**
 * Converts an FBX file in memory to a GLB. Returns 0 on success, with the GLB at
 * fbx_output(). Otherwise fbx_message() says why. With animations 0, takes are skipped.
 */
EXPORT(fbx_convert) int fbx_convert(const void *data, size_t size, int with_animations) {
  reset();
  free(output.data);
  output = (Buf){0};
  message[0] = 0;

  ufbx_load_opts opts = {0};
  opts.target_axes = ufbx_axes_right_handed_y_up;
  opts.target_unit_meters = 1.0;
  opts.space_conversion = UFBX_SPACE_CONVERSION_MODIFY_GEOMETRY;
  opts.geometry_transform_handling = UFBX_GEOMETRY_TRANSFORM_HANDLING_MODIFY_GEOMETRY;
  opts.inherit_mode_handling = UFBX_INHERIT_MODE_HANDLING_COMPENSATE;
  opts.pivot_handling = UFBX_PIVOT_HANDLING_ADJUST_TO_ROTATION_PIVOT;
  opts.pivot_handling_retain_empties = true;
  opts.generate_missing_normals = true;
  opts.clean_skin_weights = true;
  opts.ignore_animation = !with_animations;
  ufbx_error error;
  scene = ufbx_load_memory(data, size, &opts, &error);
  if (!scene) {
    ufbx_format_error(message, sizeof(message), &error);
    return 1;
  }

  collect_joints();
  if (!num_joints) {
    snprintf(message, sizeof(message), "This file has no skeleton.");
    ufbx_free_scene(scene);
    scene = NULL;
    return 2;
  }
  texture_of = malloc((scene->textures.count + 1) * sizeof(int32_t));
  for (size_t i = 0; i < scene->textures.count; i++) texture_of[i] = -1;
  material_of = malloc((scene->materials.count + 1) * sizeof(int32_t));
  for (size_t i = 0; i < scene->materials.count; i++) material_of[i] = -1;

  size_t count = scene->nodes.count;
  Buf nodes = {0}, skins = {0}, scene_nodes = {0};
  int num_skins = 0, num_scene_nodes = 0;

  // Each mesh gets a node of its own, after the file's nodes. Skinned meshes sit at
  // the scene root, where the skin places them. A mesh with no joint to move with
  // stays under its node.
  int32_t *child_mesh = malloc(count * sizeof(int32_t));
  for (size_t i = 0; i < count; i++) child_mesh[i] = -1;
  Buf mesh_nodes = {0};
  size_t next = count;
  for (size_t i = 0; i < count; i++) {
    const ufbx_node *node = scene->nodes.data[i];
    if (!node->mesh || !shown(node)) continue;
    int ibm = -1;
    int mesh = write_mesh(node, &ibm);
    if (mesh < 0) continue;
    // Named after the mesh, so the joint keeps the node's name.
    put(&mesh_nodes, ",{\"name\":", 9);
    if (node->mesh->name.length && strcmp(node->mesh->name.data, node->name.data))
      put_string(&mesh_nodes, node->mesh->name.data, node->mesh->name.length);
    else {
      char name[256];
      int n = snprintf(name, sizeof(name), "%.*s mesh", (int)node->name.length, node->name.data);
      put_string(&mesh_nodes, name, n < (int)sizeof(name) ? (size_t)n : sizeof(name) - 1);
    }

    putf(&mesh_nodes, ",\"mesh\":%d", mesh);
    if (ibm >= 0) {
      putf(&mesh_nodes, ",\"skin\":%d", num_skins);
      if (num_skins) put(&skins, ",", 1);
      putf(&skins, "{\"inverseBindMatrices\":%d,\"joints\":[", ibm);
      for (size_t j = 0; j < num_joints; j++)
        putf(&skins, "%s%u", j ? "," : "", joints[j]->typed_id);
      put(&skins, "]}", 2);
      num_skins++;
      putf(&scene_nodes, "%s%zu", num_scene_nodes ? "," : "", next);
      num_scene_nodes++;
    } else {
      child_mesh[i] = (int32_t)next;
    }
    put(&mesh_nodes, "}", 1);
    next++;
  }

  // Node i in glTF is node i in ufbx.
  for (size_t i = 0; i < count; i++) {
    const ufbx_node *node = scene->nodes.data[i];
    if (i) put(&nodes, ",", 1);
    put(&nodes, "{\"name\":", 8);
    if (node->is_root) put_string(&nodes, "RootNode", 8);
    else put_string(&nodes, node->name.data, node->name.length);
    put_transform(&nodes, &node->local_transform);
    // Marks joints, so a skeleton with no mesh still imports.
    if (joint_of_node[i] >= 0) put(&nodes, ",\"extras\":{\"dilemmaJoint\":true}", 31);
    if (node->children.count || child_mesh[i] >= 0) {
      put(&nodes, ",\"children\":[", 13);
      for (size_t c = 0; c < node->children.count; c++)
        putf(&nodes, "%s%u", c ? "," : "", node->children.data[c]->typed_id);
      if (child_mesh[i] >= 0) putf(&nodes, "%s%d", node->children.count ? "," : "", child_mesh[i]);
      put(&nodes, "]", 1);
    }
    put(&nodes, "}", 1);
    if (!node->parent) {
      putf(&scene_nodes, "%s%zu", num_scene_nodes ? "," : "", i);
      num_scene_nodes++;
    }
  }
  put(&nodes, mesh_nodes.data, mesh_nodes.size);
  free(mesh_nodes.data);
  free(child_mesh);

  int num_animations = 0;
  double fps = scene->settings.frames_per_second > 0 ? scene->settings.frames_per_second : 30;
  if (with_animations) write_animations(fps, &num_animations);

  Buf json = {0};
  putf(&json, "{\"asset\":{\"version\":\"2.0\",\"generator\":\"Dilemma FBX import (ufbx)\",\"extras\":{\"fps\":");
  put_num(&json, fps);
  putf(&json, "}},\"scene\":0,\"scenes\":[{\"nodes\":[");
  put(&json, scene_nodes.data, scene_nodes.size);
  put(&json, "]}],\"nodes\":[", 13);
  put(&json, nodes.data, nodes.size);
  put(&json, "]", 1);
  if (num_meshes) {
    put(&json, ",\"meshes\":[", 11);
    put(&json, meshes.data, meshes.size);
    put(&json, "]", 1);
  }
  if (num_skins) {
    put(&json, ",\"skins\":[", 10);
    put(&json, skins.data, skins.size);
    put(&json, "]", 1);
  }
  if (num_materials) {
    put(&json, ",\"materials\":[", 14);
    put(&json, materials.data, materials.size);
    put(&json, "]", 1);
  }
  if (num_textures) {
    put(&json, ",\"textures\":[", 13);
    put(&json, textures.data, textures.size);
    put(&json, "],\"images\":[", 12);
    put(&json, images.data, images.size);
    put(&json, "]", 1);
  }
  if (num_animations) {
    put(&json, ",\"animations\":[", 15);
    put(&json, animations.data, animations.size);
    put(&json, "]", 1);
  }
  while (bin.size % 4) put(&bin, "", 1);
  if (num_accessors) {
    put(&json, ",\"accessors\":[", 14);
    put(&json, accessors.data, accessors.size);
    put(&json, "],\"bufferViews\":[", 17);
    put(&json, views.data, views.size);
    putf(&json, "],\"buffers\":[{\"byteLength\":%zu}]", bin.size);
  }
  put(&json, "}", 1);
  while (json.size % 4) put(&json, " ", 1);

  uint32_t total = 12 + 8 + (uint32_t)json.size + (bin.size ? 8 + (uint32_t)bin.size : 0);
  uint32_t header[3] = {0x46546C67u, 2, total};
  put(&output, header, 12);
  uint32_t json_chunk[2] = {(uint32_t)json.size, 0x4E4F534Au};
  put(&output, json_chunk, 8);
  put(&output, json.data, json.size);
  if (bin.size) {
    uint32_t bin_chunk[2] = {(uint32_t)bin.size, 0x004E4942u};
    put(&output, bin_chunk, 8);
    put(&output, bin.data, bin.size);
  }

  free(json.data);
  free(nodes.data);
  free(skins.data);
  free(scene_nodes.data);
  ufbx_free_scene(scene);
  scene = NULL;
  int out_of_memory = failed;
  reset();
  if (out_of_memory) {
    snprintf(message, sizeof(message), "Ran out of memory while converting the FBX.");
    return 3;
  }
  return 0;
}
