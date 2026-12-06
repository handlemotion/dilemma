import {
  Color,
  DataTexture,
  Mesh,
  OrthographicCamera,
  PlaneGeometry,
  RedFormat,
  Scene,
  ShaderMaterial,
  SkinnedMesh,
  UnsignedByteType,
  Vector2,
  WebGLRenderTarget,
  type Camera,
  type Object3D,
  type WebGLRenderer,
} from 'three'

/** The selection color, shared with the selected control curve. */
export const SELECTION_COLOR = '#ff9a1f'

const RADIUS = 3

/**
 * Draws a Blender-style outline around the part of a character's mesh that a
 * set of joints moves. A vertex belongs to the part when most of its skin
 * weight is on those joints, so the outline follows the deformed surface.
 */
export class SelectionOutline {
  private maskScene = new Scene()
  private parts: { mesh: SkinnedMesh; mask: SkinnedMesh; texture: DataTexture; bones: number[] }[] =
    []
  private target = new WebGLRenderTarget(1, 1)
  private quadCamera = new OrthographicCamera(-1, 1, 1, -1, 0, 1)
  private quadScene = new Scene()
  private edge = new ShaderMaterial({
    uniforms: {
      mask: { value: this.target.texture },
      texel: { value: new Vector2() },
      color: { value: new Color(SELECTION_COLOR) },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = vec4(position.xy, 0.0, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D mask;
      uniform vec2 texel;
      uniform vec3 color;
      varying vec2 vUv;
      void main() {
        if (texture2D(mask, vUv).r > 0.5) discard;
        float near = 0.0;
        for (int x = -${RADIUS}; x <= ${RADIUS}; x++) {
          for (int y = -${RADIUS}; y <= ${RADIUS}; y++) {
            if (float(x * x + y * y) > ${RADIUS * RADIUS + 1}.0) continue;
            near = max(near, texture2D(mask, vUv + vec2(float(x), float(y)) * texel).r);
          }
        }
        if (near < 0.5) discard;
        gl_FragColor = vec4(color, 1.0);
      }
    `,
    depthTest: false,
    depthWrite: false,
  })
  private size = new Vector2()
  private active = false

  constructor() {
    this.maskScene.background = new Color(0, 0, 0)
    this.quadScene.add(new Mesh(new PlaneGeometry(2, 2), this.edge))
  }

  /** Builds mask copies of a character's skinned meshes. `bones` are its joints, in joint order. */
  add(root: Object3D, bones: readonly Object3D[]): void {
    root.traverse((object) => {
      const mesh = object as SkinnedMesh
      if (!mesh.isSkinnedMesh) return
      const count = mesh.skeleton.bones.length
      const texture = new DataTexture(new Uint8Array(count), count, 1, RedFormat, UnsignedByteType)
      texture.needsUpdate = true
      const mask = new SkinnedMesh(mesh.geometry, maskMaterial(texture, count))
      mask.bind(mesh.skeleton, mesh.bindMatrix)
      mask.matrixAutoUpdate = false
      mask.frustumCulled = false
      mask.visible = false
      this.maskScene.add(mask)
      this.parts.push({
        mesh,
        mask,
        texture,
        bones: mesh.skeleton.bones.map((bone) => bones.indexOf(bone)),
      })
    })
  }

  remove(root: Object3D): void {
    this.parts = this.parts.filter((part) => {
      let inside = false
      root.traverse((object) => {
        if (object === part.mesh) inside = true
      })
      if (!inside) return true
      this.maskScene.remove(part.mask)
      ;(part.mask.material as ShaderMaterial).dispose()
      part.texture.dispose()
      return false
    })
  }

  /** Outlines the joints in `joints` on the meshes under `root`; an empty set clears them. */
  select(root: Object3D, joints: ReadonlySet<number>): void {
    for (const part of this.parts) {
      let inside = false
      root.traverse((object) => {
        if (object === part.mesh) inside = true
      })
      if (!inside) continue
      const data = part.texture.image.data as Uint8Array
      let any = false
      part.bones.forEach((joint, bone) => {
        data[bone] = joints.has(joint) ? 255 : 0
        any ||= joints.has(joint)
      })
      part.texture.needsUpdate = true
      part.mask.visible = any
    }
    this.active = this.parts.some((part) => part.mask.visible)
  }

  render(renderer: WebGLRenderer, camera: Camera): void {
    if (!this.active) return
    renderer.getDrawingBufferSize(this.size)
    if (this.target.width !== this.size.x || this.target.height !== this.size.y) {
      this.target.setSize(this.size.x, this.size.y)
    }
    this.edge.uniforms.texel!.value.set(1 / this.size.x, 1 / this.size.y)
    for (const part of this.parts) {
      if (part.mask.visible) part.mask.matrixWorld.copy(part.mesh.matrixWorld)
    }
    renderer.setRenderTarget(this.target)
    renderer.render(this.maskScene, camera)
    renderer.setRenderTarget(null)
    const autoClear = renderer.autoClear
    renderer.autoClear = false
    renderer.render(this.quadScene, this.quadCamera)
    renderer.autoClear = autoClear
  }

  dispose(): void {
    for (const part of this.parts) {
      ;(part.mask.material as ShaderMaterial).dispose()
      part.texture.dispose()
    }
    this.parts = []
    this.target.dispose()
    this.edge.dispose()
  }
}

function maskMaterial(selection: DataTexture, count: number): ShaderMaterial {
  return new ShaderMaterial({
    uniforms: { selection: { value: selection }, count: { value: count } },
    vertexShader: /* glsl */ `
      #include <common>
      #include <skinning_pars_vertex>
      uniform sampler2D selection;
      uniform float count;
      varying float part;
      float picked(float bone) {
        return texture2D(selection, vec2((bone + 0.5) / count, 0.5)).r;
      }
      void main() {
        #include <skinbase_vertex>
        #include <begin_vertex>
        #include <skinning_vertex>
        #include <project_vertex>
        part = picked(skinIndex.x) * skinWeight.x + picked(skinIndex.y) * skinWeight.y +
          picked(skinIndex.z) * skinWeight.z + picked(skinIndex.w) * skinWeight.w;
      }
    `,
    fragmentShader: /* glsl */ `
      varying float part;
      void main() {
        if (part < 0.5) discard;
        gl_FragColor = vec4(1.0);
      }
    `,
  })
}
