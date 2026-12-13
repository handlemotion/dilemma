// Quaternion and vector helpers on document values: [x, y, z, w] quaternions and 3-vectors.
import type { Quat, Vec3 } from './document.ts'

/** A direction reflected across the plane. */
export function reflectDirection(normal: Vec3, direction: Vec3): Vec3 {
  return sub(direction, scaleVec(normal, 2 * dot(normal, direction)))
}

/** A rotation seen in a mirror: the axis is a pseudovector, so it flips the other way. */
export function reflectRotation(normal: Vec3, [x, y, z, w]: Quat): Quat {
  const [rx, ry, rz] = reflectDirection(normal, [x, y, z])
  return [-rx, -ry, -rz, w]
}

/** The sign of a quaternion nearest `reference`, so a key does not spin the long way. */
export function closest(q: Quat, reference: Quat): Quat {
  const d = q[0] * reference[0] + q[1] * reference[1] + q[2] * reference[2] + q[3] * reference[3]
  return d < 0 ? [-q[0], -q[1], -q[2], -q[3]] : q
}

export function multiply(a: Quat, b: Quat): Quat {
  const [ax, ay, az, aw] = a
  const [bx, by, bz, bw] = b
  return [
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw,
    aw * bw - ax * bx - ay * by - az * bz,
  ]
}

export function conjugate([x, y, z, w]: Quat): Quat {
  return [-x, -y, -z, w]
}

export function normalize(q: Quat): Quat {
  const size = Math.hypot(...q) || 1
  return [q[0] / size, q[1] / size, q[2] / size, q[3] / size]
}

export function rotate(q: Quat, [x, y, z]: Vec3): Vec3 {
  const [rx, ry, rz] = multiply(multiply(q, [x, y, z, 0]), conjugate(q))
  return [rx, ry, rz]
}

export function add(a: Vec3, b: Vec3): Vec3 {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
}

export function sub(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}

export function scaleVec(a: Vec3, s: number): Vec3 {
  return [a[0] * s, a[1] * s, a[2] * s]
}

export function dot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

export function cross(a: Vec3, b: Vec3): Vec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
}

export function length(a: Vec3): number {
  return Math.hypot(a[0], a[1], a[2])
}

export function unit(a: Vec3): Vec3 {
  const l = length(a)
  return l > 0 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 0]
}

/** The rotation that takes the X, Y and Z axes to the orthonormal right-handed basis given. */
export function quatFromBasis(x: Vec3, y: Vec3, z: Vec3): Quat {
  const [m00, m10, m20] = x
  const [m01, m11, m21] = y
  const [m02, m12, m22] = z
  const trace = m00 + m11 + m22
  let q: Quat
  if (trace > 0) {
    const s = 0.5 / Math.sqrt(trace + 1)
    q = [(m21 - m12) * s, (m02 - m20) * s, (m10 - m01) * s, 0.25 / s]
  } else if (m00 > m11 && m00 > m22) {
    const s = 2 * Math.sqrt(1 + m00 - m11 - m22)
    q = [0.25 * s, (m01 + m10) / s, (m02 + m20) / s, (m21 - m12) / s]
  } else if (m11 > m22) {
    const s = 2 * Math.sqrt(1 + m11 - m00 - m22)
    q = [(m01 + m10) / s, 0.25 * s, (m12 + m21) / s, (m02 - m20) / s]
  } else {
    const s = 2 * Math.sqrt(1 + m22 - m00 - m11)
    q = [(m02 + m20) / s, (m12 + m21) / s, 0.25 * s, (m10 - m01) / s]
  }
  return normalize(q)
}
