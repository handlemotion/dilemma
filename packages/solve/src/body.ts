import { hypotInto, limbRoot } from '@dilemma/core'
import { linearInverse, multiplyQuaternion, toParentSpace } from './limb.ts'
import { LOCAL_STRIDE, WORLD_STRIDE, type CompiledSkeleton, type Pose } from './skeleton.ts'

/**
 * Bring the limb roots into reach before the analytic limb pass, by moving the hips and turning
 * the spine and shoulders. A pose whose targets are all in reach keeps its authored body.
 * Otherwise the body takes the least correction from its authored pose that brings the limb
 * roots into reach: the minimum of each limb's weighted squared distance out of reach plus a
 * fixed penalty on each parameter's share of its range. The answer depends only on the
 * constraints and the authored pose, so a pose that already meets them is a fixed point, and a
 * tiny change in the input makes a tiny change in the body.
 *
 * It takes Gauss-Newton steps on the parameters, each in units of its range. Each step linearizes
 * every limb's signed distance out of reach with exact derivatives, which stay smooth across the
 * edge of the reach, solves the penalized step exactly within every parameter's range, and goes
 * as far along it as a blend of trial lengths says. It stops after a step that moves no
 * parameter more than `CONVERGED` of its range, or after `ITERATIONS` steps. Nothing accepts or
 * rejects a step on a measured cost, so rounding in the input never tips a decision.
 */
export function solveBody(skeleton: CompiledSkeleton, pose: Pose, updateWorld: UpdateWorld): void {
  const hips = skeleton.hips < 0 ? -1 : skeleton.controls[skeleton.hips]!
  if (hips < 0 || !anyWeight(pose.targetWeights)) return
  bindLimbScratch(pose)
  reachCost(skeleton, pose, true)
  // Exactly zero, not small: a small error gets a small correction, so the answer stays continuous.
  if (scalars[COST] === 0) return
  measureRanges(skeleton, pose, hips)
  pose.body.parameters.fill(0)
  pushes.fill(0)
  for (let iteration = 0; iteration < ITERATIONS; iteration++) {
    differentiate(skeleton, pose, hips)
    // The first step has no last step's pushes to damp by. It solves undamped, then damped by a
    // share of each answer's pushes in turn, so the pushes it ends with hardly depend on the first.
    for (let pass = iteration ? FIRST_PASSES : 0; pass < FIRST_PASSES; pass++) {
      step(pose)
      for (let limb = 0; limb < pushes.length; limb++) pushes[limb] = pushes[limb]! * FIRST_PUSH
    }
    step(pose)
    search(skeleton, pose, updateWorld, hips)
    if (scalars[MOVED]! <= CONVERGED) break
  }
  // The search only kept the joints the reach cost reads up to date.
  updateWorld(skeleton, pose)
}

/** The most passes a step's box-constrained solve takes, per parameter. */
const PASSES_PER_PARAMETER = 4
/** The most Gauss-Newton steps a solve takes. */
const ITERATIONS = 16
/** A solve stops once a step moves no parameter by more than this share of its range. */
const CONVERGED = 1e-5
/**
 * What moving a parameter through its whole range costs, against a squared distance out of
 * reach measured in limb lengths. Small, so a reachable target is met to well under a
 * micrometer, and still enough to pick one answer among the many ways the redundant joints reach.
 */
const STIFFNESS = 1e-10
/** The hips translation's penalty relative to a spine or shoulder turn's, so the torso leans. */
const HIPS_STIFFNESS = 100
/** The step's damping of a limb root's motion across its aim, per unit of the curvature it adds. */
const DAMPING = 1
/**
 * The share of its own last answer's pushes the first step damps by. Enough to keep a parameter
 * that barely moves any limb from swinging on rounding in its derivative when a target stays out
 * of reach, and little enough that the first step still heads straight for the target.
 */
const FIRST_PUSH = 0.1
/** The answers the first step solves for its pushes before the one it takes. */
const FIRST_PASSES = 2
/**
 * The step's damping of every parameter's move, per unit of the limbs' summed push. While a
 * target stays out of reach its push is large, and a parameter that moves no limb root across its
 * aim is otherwise held only by the penalty, so rounding in its derivative would swing it by the
 * push over the penalty. Near the answer of a reachable target the pushes are as small as the
 * penalty makes them, so this slows a step no more than the penalty does.
 */
const PROXIMAL = 3e-2
/** The step lengths the search tries, as shares of the full step. */
const LENGTHS = Float64Array.of(0.125, 0.25, 0.5, 1)
/** The search's temperature as a share of the predicted decrease. */
const SOFTNESS = 0.01
/** The objective at each trial length. */
const trials = new Float64Array(LENGTHS.length)
/** The furthest a spine or shoulder joint turns about each axis, in radians. */
const TURN_RANGE = 0.28
/** The furthest the hips move along each axis, as a share of the longest held limb. */
const HIPS_RANGE = 0.55

/**
 * Numbers the body solve's helpers hand each other through memory rather than as arguments or
 * results. V8 boxes a double argument or result on the heap for a call it doesn't inline, and
 * the solve calls these hundreds of times.
 */
const scalars = new Float64Array(7)
/** The weighted reach cost `reachCost` last measured. */
const COST = 0
/** A length `hypotInto` worked out. */
const LENGTH = 1
/** The objective, reach cost plus penalty, at the parameters, then at a trial step. */
const OBJECTIVE = 2
/** How much the step's model expects the full step to lower the objective. */
const PREDICTED = 3
/** How far along the step `moveAlong` goes, as a share of it. */
const ALONG = 4
/** The step's damping of every parameter's move, μ. */
const PROXIMITY = 5
/** The furthest any parameter moved in the last search, as a share of its range. */
const MOVED = 6
/** A difference of two points, for its length. */
const difference = new Float64Array(3)
/** Per limb, the vector from its root to its target in its parent's space and in limb lengths. */
let aims: Float64Array = new Float64Array(0)
/** Per limb, the length of its reach, the unit `aims` is in. */
let fars: Float64Array = new Float64Array(0)
/** The inverse of the linear part of a limb root's parent's world matrix, row-major. */
const inverse = new Float64Array(9)
/** The target's motion in world space for a unit move of each of a joint's three parameters. */
const moves = new Float64Array(9)
/** The target in a body joint's own frame, scaled by the joint's scale. */
const turned = new Float64Array(3)
/** The three columns of a turn's right Jacobian. */
const right = new Float64Array(9)
/** Per limb, 1 when its target is measured against the far end of its reach, -1 the near end. */
let sides: Float64Array = new Float64Array(0)
/** The targeted limbs, in order, and how many there are. */
let targeted: Int32Array = new Int32Array(0)
/** The step's complementarity problem over the targeted limbs: its matrix, right side and answers. */
let coupling: Float64Array = new Float64Array(0)
let linearized: Float64Array = new Float64Array(0)
let force: Float64Array = new Float64Array(0)
let best: Float64Array = new Float64Array(0)
/** Each limb's push back into reach in the last step, the damping's estimate of it at the answer. */
let pushes: Float64Array = new Float64Array(0)
let small: Float64Array = new Float64Array(0)
/**
 * Up to this many targeted limbs, a step tries every set of limbs out of reach and keeps the
 * consistent one. Past it, the 2^n sets cost too much, and projected Gauss-Seidel solves the
 * same complementarity problem in SWEEPS passes.
 */
const EXACT_LIMBS = 8
const SWEEPS = 64

/** Point the per-limb scratch above at this pose's, which is sized for its rig's limbs. */
function bindLimbScratch({ body: { limbs } }: Pose): void {
  ;({ aims, fars, sides, targeted, coupling, linearized, force, best, pushes, small } = limbs)
}

/** Whether any limb has a target to reach. A loop, since a callback would allocate per solve. */
export function anyWeight(weights: Float64Array): boolean {
  for (let i = 0; i < weights.length; i++) if (weights[i]! > 0) return true
  return false
}

/** Recompose all world matrices, or only `joints[start..end)`, listed parents first. */
type UpdateWorld = (
  skeleton: CompiledSkeleton,
  pose: Pose,
  joints?: Int32Array,
  start?: number,
  end?: number,
) => void

/**
 * Each parameter's range, 0 for one that can't move. The hips move in their parent's space, so
 * their range is the longest held limb scaled into it.
 */
function measureRanges(skeleton: CompiledSkeleton, pose: Pose, hips: number): void {
  const { errors, limits } = pose.body
  let reach = 0
  for (let limb = 0; limb < errors.length; limb++) {
    if (!pose.targetWeights[limb]) continue
    const tip = skeleton.limbTips[limb]!
    const root = limbRoot(skeleton.parents, tip) * WORLD_STRIDE
    const middle = skeleton.parents[tip]! * WORLD_STRIDE
    const end = tip * WORLD_STRIDE
    segmentLength(pose.world, root, middle)
    const upper = scalars[LENGTH]!
    segmentLength(pose.world, middle, end)
    reach = Math.max(reach, upper + scalars[LENGTH]!)
  }
  const hipParent = skeleton.parents[hips]! * WORLD_STRIDE
  for (let index = 0; index < limits.length; index++) {
    const joint = skeleton.bodyJoints[Math.floor(index / 3)] ?? hips
    if (joint !== hips) {
      limits[index] = TURN_RANGE
      continue
    }
    if (hipParent >= 0) hypotInto(pose.world, hipParent + (index % 3) * 4, 3, scalars, LENGTH)
    const scale = hipParent < 0 ? 1 : scalars[LENGTH]!
    limits[index] = scale > 1e-12 ? (HIPS_RANGE * reach) / scale : 0
  }
}

/**
 * The derivatives of each limb's signed distance out of reach by each parameter, per unit of its
 * range, and of its aim. A parameter moves a limb root's parent space only through the world
 * matrix of that parent, so the derivative of the aim is the target's motion against a joint's
 * turn or the hips' shift, taken back through the parent's inverse. They are exact, so a step's
 * model has no step size to tune and the solve needs no probing.
 */
function differentiate(skeleton: CompiledSkeleton, pose: Pose, hips: number): void {
  const { parents, limbTips, bodyJoints } = skeleton
  const { local, world, targets, body } = pose
  const { parameters, limits, jacobian, aimJacobian, point } = body
  const count = parameters.length
  jacobian.fill(0)
  aimJacobian.fill(0)
  for (let limb = 0; limb < jacobian.length / count; limb++) {
    if (!pose.targetWeights[limb]) continue
    hypotInto(aims, limb * 3, 3, scalars, LENGTH)
    const reach = scalars[LENGTH]!
    const parent = parents[parents[parents[limbTips[limb]!]!]!]!
    if (!(reach > 0) || parent < 0) continue
    if (!linearInverse(world, parent * WORLD_STRIDE, inverse)) continue
    const scale = 1 / fars[limb]!
    const side = sides[limb]!
    for (let slot = 0; slot * 3 < count; slot++) {
      const joint = bodyJoints[slot] ?? hips
      let up = parent
      while (up >= 0 && up !== joint) up = parents[up]!
      if (up < 0) continue
      const o = joint * WORLD_STRIDE
      // The target's motion in world space for a unit move of each of the joint's parameters.
      if (joint === hips) {
        const above = parents[hips]! * WORLD_STRIDE
        for (let axis = 0; axis < 3; axis++)
          for (let k = 0; k < 3; k++)
            moves[axis * 3 + k] = above < 0 ? (k === axis ? 1 : 0) : world[above + axis * 4 + k]!
      } else {
        point.set(targets[limb]!)
        if (!toParentSpace(point, world, o)) continue
        const l = joint * LOCAL_STRIDE + 7
        for (let i = 0; i < 3; i++) turned[i] = local[l + i]! * point[i]!
        rightJacobian(parameters, slot * 3)
        for (let axis = 0; axis < 3; axis++) {
          for (let k = 0; k < 3; k++) moves[axis * 3 + k] = 0
          const a = axis * 3
          const vx = right[a + 1]! * turned[2]! - right[a + 2]! * turned[1]!
          const vy = right[a + 2]! * turned[0]! - right[a]! * turned[2]!
          const vz = right[a]! * turned[1]! - right[a + 1]! * turned[0]!
          for (let i = 0; i < 3; i++) {
            const c = (i === 0 ? vx : i === 1 ? vy : vz) / local[l + i]!
            for (let k = 0; k < 3; k++) moves[a + k] = moves[a + k]! + world[o + i * 4 + k]! * c
          }
        }
      }
      for (let axis = 0; axis < 3; axis++) {
        const index = slot * 3 + axis
        const limit = limits[index]!
        if (!limit) continue
        const a = axis * 3
        let radial = 0
        for (let k = 0; k < 3; k++) {
          const g =
            -(
              inverse[k * 3]! * moves[a]! +
              inverse[k * 3 + 1]! * moves[a + 1]! +
              inverse[k * 3 + 2]! * moves[a + 2]!
            ) *
            scale *
            limit
          aimJacobian[(limb * 3 + k) * count + index] = g
          radial += aims[limb * 3 + k]! * g
        }
        jacobian[limb * count + index] = side * (radial / reach)
      }
    }
  }
}

/**
 * The right Jacobian of the rotation about the vector `p[from..from + 3]`, into `right` as its
 * three columns: for a small turn d, the rotation about p + d is the rotation about p followed
 * by the rotation about J d.
 */
function rightJacobian(p: Float64Array, from: number): void {
  const px = p[from]!
  const py = p[from + 1]!
  const pz = p[from + 2]!
  const t2 = px * px + py * py + pz * pz
  const t = Math.sqrt(t2)
  let a: number
  let b: number
  if (t < 1e-2) {
    const t4 = t2 * t2
    a = 0.5 - t2 / 24 + t4 / 720
    b = 1 / 6 - t2 / 120 + t4 / 5040
  } else {
    a = (1 - Math.cos(t)) / t2
    b = (t - Math.sin(t)) / (t2 * t)
  }
  for (let axis = 0; axis < 3; axis++) {
    // The cross product of p with the axis's unit vector.
    const sx = axis === 0 ? 0 : axis === 1 ? -pz : py
    const sy = axis === 0 ? pz : axis === 1 ? 0 : -px
    const sz = axis === 0 ? -py : axis === 1 ? px : 0
    const pa = axis === 0 ? px : axis === 1 ? py : pz
    right[axis * 3] = (axis === 0 ? 1 : 0) - a * sx + b * (px * pa - t2 * (axis === 0 ? 1 : 0))
    right[axis * 3 + 1] = (axis === 1 ? 1 : 0) - a * sy + b * (py * pa - t2 * (axis === 1 ? 1 : 0))
    right[axis * 3 + 2] = (axis === 2 ? 1 : 0) - a * sz + b * (pz * pa - t2 * (axis === 2 ? 1 : 0))
  }
}

/**
 * One Gauss-Newton step, in units of each parameter's range q. With c + G(x - q) each limb's
 * linearized distance out of reach, it moves q to the x that minimizes
 * Σ w·max(0, c + G(x - q))² + Σ λ·x² + (x - q)ᵀ(S + μI)(x - q), exactly.
 *
 * S is the curvature Gauss-Newton leaves out: each limb's push back into reach in the last step
 * times the curvature of its distance to the target, which damps the limb root's motion across
 * its aim and not along it. Without it a large correction swings back and forth between steps,
 * and a parameter that barely moves any limb swings on rounding in its derivative while a target
 * stays out of reach. Near the answer the push is as small as the penalty λ makes it, so S slows
 * a step no more than λ does, and since it leaves motion along the aim alone, a target out of
 * every reach still pulls the body at full speed. A limb measured against the near end of its
 * reach curves the other way and adds nothing. μ damps every parameter by a share of the summed
 * pushes, for the parameters that move no limb root across its aim.
 *
 * Every x stays within its range, |x| ≤ 1, by a primal active set: each pass solves for the free
 * parameters with the held ones fixed at the end of their range. If that answer leaves a range,
 * the step moves from its last answer toward it until the first parameter reaches the end, and
 * holds it there. Otherwise it releases the held parameter whose derivative pulls back into its
 * range the most, or stops when none does. The objective is strictly convex, so each pass lowers
 * it, no held set comes back, and the passes end at the one minimum within the ranges, well
 * inside the fixed cap on passes. A
 * parameter at the end of its range with no pull either way gives the same answer held or free,
 * so the step stays continuous.
 */
function step(pose: Pose): void {
  const { errors, parameters, limits, aimJacobian, damping, free, delta, feasible } = pose.body
  const count = parameters.length
  const everything = count - 3
  damping.fill(0)
  let pushed = 0
  for (let limb = 0; limb < errors.length; limb++) pushed += pushes[limb]!
  scalars[PROXIMITY] = PROXIMAL * pushed
  for (let limb = 0; limb < errors.length; limb++) {
    if (!(pushes[limb]! > 0) || sides[limb]! < 0) continue
    hypotInto(aims, limb * 3, 3, scalars, LENGTH)
    const reach = scalars[LENGTH]!
    if (!(reach > 0)) continue
    // The Hessian of the distance |a| is (I - n nᵀ)/|a| with n = a/|a|, so the damping is the
    // push over |a| times the aim's derivatives with their part along n taken out.
    const damp = (DAMPING * pushes[limb]!) / reach
    for (let i = 0; i < count; i++) {
      let radialI = 0
      for (let k = 0; k < 3; k++)
        radialI += aims[limb * 3 + k]! * aimJacobian[(limb * 3 + k) * count + i]!
      for (let j = 0; j <= i; j++) {
        let sum = 0
        let radialJ = 0
        for (let k = 0; k < 3; k++) {
          const row = (limb * 3 + k) * count
          sum += aimJacobian[row + i]! * aimJacobian[row + j]!
          radialJ += aims[limb * 3 + k]! * aimJacobian[row + j]!
        }
        sum -= (radialI * radialJ) / (reach * reach)
        damping[i * count + j] = damping[i * count + j]! + damp * sum
        damping[j * count + i] = damping[i * count + j]!
      }
    }
  }
  for (let i = 0; i < count; i++) {
    free[i] = limits[i] ? 1 : 0
    delta[i] = 0
    feasible[i] = limits[i] ? parameters[i]! / limits[i]! : 0
  }
  const passes = count * PASSES_PER_PARAMETER
  for (let pass = 0; pass < passes; pass++) {
    hinge(pose)
    // How far toward the free answer the step gets before a parameter reaches the end of its range.
    let reached = 1
    let blocking = -1
    for (let i = 0; i < count; i++) {
      if (!free[i] || Math.abs(delta[i]!) <= 1) continue
      const end = delta[i]! > 0 ? 1 : -1
      const share = (end - feasible[i]!) / (delta[i]! - feasible[i]!)
      if (share < reached) {
        reached = share
        blocking = i
      }
    }
    if (blocking >= 0) {
      for (let i = 0; i < count; i++) {
        const moved = feasible[i]! + reached * (delta[i]! - feasible[i]!)
        if (free[i]) feasible[i] = Math.max(-1, Math.min(1, moved))
        delta[i] = feasible[i]!
      }
      feasible[blocking] = delta[blocking] = delta[blocking]! > 0 ? 1 : -1
      free[blocking] = 0
      continue
    }
    for (let i = 0; i < count; i++) feasible[i] = delta[i]!
    let most = 0
    let release = -1
    for (let i = 0; i < count; i++) {
      if (free[i] || !limits[i]) continue
      // The objective's derivative by the held parameter: penalty, damping and the limbs' pushes.
      let slope = (i >= everything ? STIFFNESS * HIPS_STIFFNESS : STIFFNESS) * feasible[i]!
      slope += scalars[PROXIMITY]! * (feasible[i]! - parameters[i]! / limits[i]!)
      for (let j = 0; j < count; j++)
        if (limits[j])
          slope += damping[i * count + j]! * (feasible[j]! - parameters[j]! / limits[j]!)
      for (let limb = 0; limb < errors.length; limb++)
        slope += pose.body.jacobian[limb * count + i]! * pushes[limb]!
      const inward = feasible[i]! > 0 ? slope : -slope
      if (inward > most) {
        most = inward
        release = i
      }
    }
    if (release < 0) break
    free[release] = 1
  }
  for (let i = 0; i < count; i++) delta[i] = limits[i] ? Math.max(-1, Math.min(1, feasible[i]!)) : 0
  // How much the model expects the full step to lower the objective, to scale the search by.
  const weights = pose.targetWeights
  let before = 0
  let after = 0
  for (let limb = 0; limb < errors.length; limb++) {
    if (!weights[limb]) continue
    let out = errors[limb]!
    if (out > 0) before += weights[limb]! * out ** 2
    for (let i = 0; i < count; i++)
      if (limits[i])
        out += pose.body.jacobian[limb * count + i]! * (delta[i]! - parameters[i]! / limits[i]!)
    if (out > 0) after += weights[limb]! * out ** 2
  }
  for (let i = 0; i < count; i++) {
    if (!limits[i]) continue
    const stiffness = i >= everything ? STIFFNESS * HIPS_STIFFNESS : STIFFNESS
    before += stiffness * (parameters[i]! / limits[i]!) ** 2
    after += stiffness * delta[i]! ** 2
  }
  scalars[OBJECTIVE] = before
  scalars[PREDICTED] = Math.max(0, before - after)
}

/**
 * Solve the step's penalized least squares for the parameters marked in `free`, with the others
 * held at their values in `delta`, and leave the answer in `delta`. With D = Λ + S + μI over the
 * free parameters, x = D⁻¹((S + μI)q) - D⁻¹Gᵀy, where y is each limb's push back into reach. The
 * pushes solve a complementarity problem over the targeted limbs, at most four, so every set of
 * limbs left out of reach is tried and the consistent one kept. Near a tie the candidates
 * agree, so which one wins doesn't move the answer.
 */
function hinge(pose: Pose): void {
  const { errors, parameters, limits, jacobian, damping, free, delta, normal, gradient, columns } =
    pose.body
  const weights = pose.targetWeights
  const count = parameters.length
  const everything = count - 3
  for (let i = 0; i < count; i++) {
    for (let j = 0; j <= i; j++)
      normal[i * count + j] = free[i] && free[j] ? damping[i * count + j]! : 0
    if (!free[i]) {
      normal[i * count + i] = 1
      gradient[i] = delta[i]!
      continue
    }
    normal[i * count + i] =
      normal[i * count + i]! +
      (i >= everything ? STIFFNESS * HIPS_STIFFNESS : STIFFNESS) +
      scalars[PROXIMITY]!
    let sum = scalars[PROXIMITY]! * (parameters[i]! / limits[i]!)
    for (let j = 0; j < count; j++) {
      if (!limits[j]) continue
      sum += damping[i * count + j]! * (parameters[j]! / limits[j]! - (free[j] ? 0 : delta[j]!))
    }
    gradient[i] = sum
  }
  cholesky(normal, count)
  solve(normal, count, gradient, delta, 0)
  let limbs = 0
  for (let limb = 0; limb < errors.length; limb++) if (weights[limb]! > 0) targeted[limbs++] = limb
  for (let a = 0; a < limbs; a++) {
    const row = targeted[a]! * count
    for (let i = 0; i < count; i++) gradient[i] = free[i] ? jacobian[row + i]! : 0
    solve(normal, count, gradient, columns, a * count)
    // The limb's linearized distance out of reach with no limb pushing.
    let at = errors[targeted[a]!]!
    for (let i = 0; i < count; i++)
      if (limits[i]) at += jacobian[row + i]! * (delta[i]! - parameters[i]! / limits[i]!)
    linearized[a] = at
  }
  for (let a = 0; a < limbs; a++) {
    const row = targeted[a]! * count
    for (let b = 0; b <= a; b++) {
      let sum = 0
      for (let i = 0; i < count; i++)
        if (free[i]) sum += jacobian[row + i]! * columns[b * count + i]!
      coupling[a * limbs + b] = sum
      coupling[b * limbs + a] = sum
    }
  }
  if (limbs > EXACT_LIMBS) {
    gaussSeidel(limbs, weights)
    best.set(force)
  } else enumerate(limbs, weights)
  pushes.fill(0)
  for (let a = 0; a < limbs; a++) {
    pushes[targeted[a]!] = best[a]!
    for (let i = 0; i < count; i++) delta[i] = delta[i]! - best[a]! * columns[a * count + i]!
  }
}

/** Try every set of limbs out of reach, and keep the most consistent answer in `best`. */
function enumerate(limbs: number, weights: Float64Array): void {
  let least = Infinity
  best.fill(0)
  for (let mask = 0; mask < 1 << limbs; mask++) {
    subset(mask, limbs, weights)
    // How far this set's answer is from consistent, in limb lengths: a limb pushed the wrong
    // way, or a limb left out though its linearized distance is still out of reach.
    let violation = 0
    for (let a = 0; a < limbs; a++) {
      let slack = -linearized[a]!
      for (let b = 0; b < limbs; b++) slack += coupling[a * limbs + b]! * force[b]!
      if (mask & (1 << a)) slack = force[a]! / weights[targeted[a]!]!
      violation = Math.max(violation, -slack)
    }
    if (violation < least) {
      least = violation
      best.set(force)
    }
  }
}

/**
 * The pushes for many targeted limbs: projected Gauss-Seidel on the complementarity problem
 * the sets in `enumerate` solve, (W⁻¹ + G D⁻¹ Gᵀ) y ≥ `linearized`, y ≥ 0, one of each tight
 * per limb. The matrix is positive definite, so the sweeps converge, and a fixed number of them
 * keeps the answer deterministic and continuous.
 */
function gaussSeidel(limbs: number, weights: Float64Array): void {
  force.fill(0)
  for (let sweep = 0; sweep < SWEEPS; sweep++) {
    for (let a = 0; a < limbs; a++) {
      const diagonal = coupling[a * limbs + a]! + 1 / weights[targeted[a]!]!
      let residual = -linearized[a]! + force[a]! / weights[targeted[a]!]!
      for (let b = 0; b < limbs; b++) residual += coupling[a * limbs + b]! * force[b]!
      force[a] = Math.max(0, force[a]! - residual / diagonal)
    }
  }
}

/**
 * Move the parameters along the step toward `delta` by a length blended from trial lengths by
 * how low each takes the objective: a softmin whose temperature is a share of the decrease the
 * step's model predicts. A step that would make things worse is never taken in full, so a target
 * out of every reach can't send the body swinging between steps, and near the answer the full
 * step wins outright, so the solve keeps converging at Gauss-Newton's pace. The blend has no
 * branch on a measured cost, so it stays continuous.
 */
function search(
  skeleton: CompiledSkeleton,
  pose: Pose,
  updateWorld: UpdateWorld,
  hips: number,
): void {
  const { parameters, limits, start } = pose.body
  const count = parameters.length
  for (let i = 0; i < count; i++) start[i] = parameters[i]!
  const temperature = SOFTNESS * scalars[PREDICTED]! + Number.MIN_VALUE
  const now = scalars[OBJECTIVE]!
  let least = now
  for (let trial = 0; trial < LENGTHS.length; trial++) {
    scalars[ALONG] = LENGTHS[trial]!
    moveAlong(skeleton, pose, updateWorld, hips)
    trials[trial] = scalars[OBJECTIVE]!
    least = Math.min(least, trials[trial]!)
  }
  // Staying put, a step of length 0, is a candidate too.
  let total = Math.exp((least - now) / temperature)
  let length = 0
  for (let trial = 0; trial < LENGTHS.length; trial++) {
    const share = Math.exp((least - trials[trial]!) / temperature)
    total += share
    length += share * LENGTHS[trial]!
  }
  scalars[ALONG] = length / total
  moveAlong(skeleton, pose, updateWorld, hips)
  let moved = 0
  for (let i = 0; i < count; i++)
    if (limits[i]) moved = Math.max(moved, Math.abs((parameters[i]! - start[i]!) / limits[i]!))
  scalars[MOVED] = moved
}

/**
 * Set the parameters `scalars[ALONG]` of the way from `start` to `delta`, recompose the joints
 * the reach cost reads, and measure the reach errors and the objective into `scalars[OBJECTIVE]`.
 */
function moveAlong(
  skeleton: CompiledSkeleton,
  pose: Pose,
  updateWorld: UpdateWorld,
  hips: number,
): void {
  const { parameters, limits, delta, start } = pose.body
  const count = parameters.length
  const everything = count - 3
  const length = scalars[ALONG]!
  let penalty = 0
  for (let i = 0; i < count; i++) {
    const limit = limits[i]!
    if (!limit) continue
    const share = start[i]! / limit + length * (delta[i]! - start[i]! / limit)
    parameters[i] = share * limit
    penalty += (i >= everything ? STIFFNESS * HIPS_STIFFNESS : STIFFNESS) * share ** 2
  }
  const slots = skeleton.bodyJoints.length
  for (let slot = 0; slot <= slots; slot++) {
    const joint = skeleton.bodyJoints[slot] ?? hips
    if (joint !== hips) applyBodyParameter(pose, joint, hips, slot * 3)
    else for (let axis = 0; axis < 3; axis++) applyBodyParameter(pose, joint, hips, slot * 3 + axis)
  }
  updateWorld(
    skeleton,
    pose,
    skeleton.probeJoints,
    skeleton.probeStarts[slots],
    skeleton.probeStarts[slots + 1],
  )
  reachCost(skeleton, pose, true)
  scalars[OBJECTIVE] = scalars[COST]! + penalty
}

/** Factor the symmetric positive definite matrix in `matrix`'s lower triangle in place, as L Lᵀ. */
function cholesky(matrix: Float64Array, count: number): void {
  for (let j = 0; j < count; j++) {
    let diagonal = matrix[j * count + j]!
    for (let k = 0; k < j; k++) diagonal -= matrix[j * count + k]! ** 2
    const root = Math.sqrt(diagonal)
    matrix[j * count + j] = root
    for (let i = j + 1; i < count; i++) {
      let sum = matrix[i * count + j]!
      for (let k = 0; k < j; k++) sum -= matrix[i * count + k]! * matrix[j * count + k]!
      matrix[i * count + j] = sum / root
    }
  }
}

/** Solve L Lᵀ x = b with the factor from `cholesky`, writing x to `out` from `at`. */
function solve(
  factor: Float64Array,
  count: number,
  b: Float64Array,
  out: Float64Array,
  at: number,
): void {
  for (let i = 0; i < count; i++) {
    let sum = b[i]!
    for (let j = 0; j < i; j++) sum -= factor[i * count + j]! * out[at + j]!
    out[at + i] = sum / factor[i * count + i]!
  }
  for (let i = count - 1; i >= 0; i--) {
    let sum = out[at + i]!
    for (let j = i + 1; j < count; j++) sum -= factor[j * count + i]! * out[at + j]!
    out[at + i] = sum / factor[i * count + i]!
  }
}

/**
 * The pushes `force` for the limbs in `mask` when exactly those are out of reach: solve
 * (W⁻¹ + G D⁻¹ Gᵀ) y = `linearized` over them by Cholesky, with zero for the others.
 */
function subset(mask: number, limbs: number, weights: Float64Array): void {
  force.fill(0)
  for (let a = 0; a < limbs; a++) {
    if (!(mask & (1 << a))) continue
    for (let b = 0; b <= a; b++) {
      if (!(mask & (1 << b))) continue
      let sum = coupling[a * limbs + b]! + (a === b ? 1 / weights[targeted[a]!]! : 0)
      for (let k = 0; k < b; k++)
        if (mask & (1 << k)) sum -= small[a * limbs + k]! * small[b * limbs + k]!
      small[a * limbs + b] = a === b ? Math.sqrt(sum) : sum / small[b * limbs + b]!
    }
  }
  for (let a = 0; a < limbs; a++) {
    if (!(mask & (1 << a))) continue
    let sum = linearized[a]!
    for (let k = 0; k < a; k++) if (mask & (1 << k)) sum -= small[a * limbs + k]! * force[k]!
    force[a] = sum / small[a * limbs + a]!
  }
  for (let a = limbs - 1; a >= 0; a--) {
    if (!(mask & (1 << a))) continue
    let sum = force[a]!
    for (let k = a + 1; k < limbs; k++)
      if (mask & (1 << k)) sum -= small[k * limbs + a]! * force[k]!
    force[a] = sum / small[a * limbs + a]!
  }
}

/** Write the distance between two joints' world positions to `scalars[LENGTH]`. */
function segmentLength(world: Float64Array, from: number, to: number): void {
  for (let i = 0; i < 3; i++) difference[i] = world[from + 12 + i]! - world[to + 12 + i]!
  hypotInto(difference, 0, 3, scalars, LENGTH)
}

function applyBodyParameter(pose: Pose, joint: number, hips: number, index: number): void {
  const {
    controlLocal,
    local,
    body: { parameters, rotation },
  } = pose
  const offset = joint * LOCAL_STRIDE
  const axis = index % 3
  if (joint === hips) {
    local[offset + axis] = controlLocal[offset + axis]! + parameters[index]!
    return
  }
  const x = parameters[index - axis]!
  const y = parameters[index - axis + 1]!
  const z = parameters[index - axis + 2]!
  hypotInto(parameters, index - axis, 3, scalars, LENGTH)
  const angle = scalars[LENGTH]!
  const scale = angle ? Math.sin(angle / 2) / angle : 0
  rotation[0] = x * scale
  rotation[1] = y * scale
  rotation[2] = z * scale
  rotation[3] = Math.cos(angle / 2)
  multiplyQuaternion(local, offset + 3, controlLocal, offset + 3, rotation, 0)
}

/**
 * Write each limb's signed distance out of reach, in limb lengths, to the pose's errors, and the
 * weighted sum of the squared positive ones to `scalars[COST]`. A limb is measured against the
 * end of its reach nearer its target, chosen afresh when `choose` is set and kept when not.
 */
function reachCost(skeleton: CompiledSkeleton, pose: Pose, choose: boolean): void {
  const { parents, limbTips } = skeleton
  const {
    local,
    world,
    body: { point, errors },
  } = pose
  const aim = aims
  let cost = 0
  for (let limb = 0; limb < errors.length; limb++) {
    errors[limb] = 0
    for (let i = 0; i < 3; i++) aim[limb * 3 + i] = 0
    const weight = pose.targetWeights[limb]!
    if (!weight) continue
    const tip = limbTips[limb]!
    const middle = parents[tip]!
    const root = parents[middle]!
    const parent = parents[root]!
    const r = root * LOCAL_STRIDE
    const m = middle * LOCAL_STRIDE
    const t = tip * LOCAL_STRIDE
    point.set(pose.targets[limb]!)
    if (parent >= 0 && !toParentSpace(point, world, parent * WORLD_STRIDE)) continue
    for (let i = 0; i < 3; i++) difference[i] = point[i]! - local[r + i]!
    hypotInto(difference, 0, 3, scalars, LENGTH)
    const distance = scalars[LENGTH]!
    for (let i = 0; i < 3; i++) aim[limb * 3 + i] = difference[i]!
    const scale = local[r + 7]!
    hypotInto(local, m, 3, scalars, LENGTH)
    const upper = scale * scalars[LENGTH]!
    for (let i = 0; i < 3; i++) difference[i] = local[t + i]! * local[m + 7 + i]!
    hypotInto(difference, 0, 3, scalars, LENGTH)
    const lower = scale * scalars[LENGTH]!
    const near = Math.abs(upper - lower)
    const far = upper + lower
    fars[limb] = far
    for (let i = 0; i < 3; i++) aim[limb * 3 + i] = aim[limb * 3 + i]! / far
    if (choose) sides[limb] = distance + distance >= near + far ? 1 : -1
    // Normalize each constraint to its own limb length, including scaled rigs.
    errors[limb] = (sides[limb]! > 0 ? distance - far : near - distance) / far
    if (errors[limb]! > 0) cost += weight * errors[limb]! ** 2
  }
  scalars[COST] = cost
}
