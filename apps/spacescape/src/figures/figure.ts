/**
 * Where a figure is, and how its world is turned into its own.
 *
 * ## Why this is a file of arithmetic and nothing else
 *
 * **Three things have to agree about a figure's placement — what is drawn, what the player
 * walks into, and what the cursor picks — and the only way three of them can agree is if they
 * are the same arithmetic.** So the placement is a value, the two directions out of it are
 * functions here, and the collider and the picker both use them. A second copy of "rotate the
 * point back by the yaw" would eventually be a sign error, and the symptom would be a figure
 * whose collision box rotated the other way from its mesh — which is the sort of bug that is
 * invisible until somebody walks into the corner of a car.
 *
 * ## A full orientation and a uniform scale, and why nothing else
 *
 * **Because that is what a place script can express, and because `Operation` has no scale.**
 * The model is a list of primitives with fixed sizes; a placement scales that list and turns it,
 * and there is no other transform in this engine's vocabulary — not on a mesh, not on an
 * operation. A figure's turn is a quaternion because a patient has to be laid in a bed and a
 * prop has to be tipped onto its side, and yaw alone cannot say either. Non-uniform scale would
 * break normals and mean nothing to a place author who cannot see it.
 *
 * **Non-uniform scale is refused rather than ignored**, at the effect layer, so a script that
 * asks for it is told rather than given something subtly wrong.
 *
 * The quaternion arithmetic is the CSG fold's own (`rotate` and `conjugate`), rather than a
 * second copy here, because the collider, the picker and the renderer have to agree about a
 * figure's frame in the same way the fold agrees with itself.
 */

import { conjugate, rotate } from "@big-mesh-studios/csg";
import type { Quat, Vec3 } from "@big-mesh-studios/core";

/**
 * A figure's placement, in world units.
 *
 * **`at` is the figure's own origin**, which is the model's origin, not its centre and not its
 * feet. A model is authored wherever its author put it and `boundsOf` says where that is; a
 * place author positions by that same origin, so a model sitting on its own origin stands where
 * it was drawn and one floating a unit above the floor floats a unit above the floor.
 */
export interface FigureTransform {
  /**
   * The figure's origin in world space.
   *
   * **Mutable, and the only reason is that moving a figure writes three numbers.** A frozen
   * placement would mean a new object per step for something that is read by the collider every
   * frame and by the renderer every frame; the alternative is an allocation on the frame an NPC
   * takes a step, which is the hot path this whole file exists to keep cheap. Nothing else
   * mutates one — `FigureSet.add` builds a fresh transform rather than sharing.
   */
  at: Vec3;
  /** The figure's frame in the world, as a unit quaternion. */
  orientation: Quat;
  /** Uniform scale about the figure's own origin. */
  scale: number;
}

/** The identity rotation, named because every yaw-only turn is built from it. */
export const IDENTITY_ORIENTATION: Quat = Object.freeze({
  x: 0,
  y: 0,
  z: 0,
  w: 1,
});

/**
 * An identity placement.
 *
 * **Frozen**, because a shared constant with writable fields is a constant somebody writes to,
 * and the first thing a test would do with it is put a figure somewhere.
 */
export const IDENTICAL_TRANSFORM: Readonly<FigureTransform> = Object.freeze({
  at: Object.freeze({ x: 0, y: 0, z: 0 }) as Vec3,
  orientation: IDENTITY_ORIENTATION,
  scale: 1,
});

/**
 * A world point as the figure sees it: turned back by the orientation and scaled down.
 *
 * **The inverse of `toWorld`, and the reason it exists as a separate function is that the two
 * have to be inverses.** Everything downstream — the solid test, the pick — works in the figure's
 * own frame, because that is where the model's box is axis-aligned and where `sdBox` is cheap.
 */
export const toLocal = (t: FigureTransform, p: Vec3): Vec3 => {
  const turned = rotate(
    { x: p.x - t.at.x, y: p.y - t.at.y, z: p.z - t.at.z },
    conjugate(t.orientation),
  );
  return {
    x: turned.x / t.scale,
    y: turned.y / t.scale,
    z: turned.z / t.scale,
  };
};

/** A point in the figure's own frame as a world point. */
export const toWorld = (t: FigureTransform, v: Vec3): Vec3 => {
  const turned = rotate(
    { x: v.x * t.scale, y: v.y * t.scale, z: v.z * t.scale },
    t.orientation,
  );
  return {
    x: t.at.x + turned.x,
    y: t.at.y + turned.y,
    z: t.at.z + turned.z,
  };
};

/** The yaw a full orientation still has, for a panel or a prompt that stays upright. */
export const yawOf = (t: FigureTransform): number => {
  const { x, y, z, w } = t.orientation;
  return Math.atan2(2 * (w * y + x * z), 1 - 2 * (x * x + y * y));
};

/** A turn about `+Y` in radians, as a quaternion. */
export const orientationFromYaw = (yaw: number): Quat => {
  const h = yaw / 2;
  return { x: 0, y: Math.sin(h), z: 0, w: Math.cos(h) };
};

/**
 * Euler angles in radians, as Y-then-X-then-Z.
 *
 * **The order is the one the level editor's transform panel shows**, so a figure authored by a
 * panel and one authored by a script reproduce each other. The guest libraries carry the same
 * expansion — they cannot import this file — and a test pins all three to the same numbers.
 */
export const orientationFromEuler = (
  yaw: number,
  pitch: number,
  roll: number,
): Quat => {
  const cy = Math.cos(yaw / 2);
  const sy = Math.sin(yaw / 2);
  const cp = Math.cos(pitch / 2);
  const sp = Math.sin(pitch / 2);
  const cr = Math.cos(roll / 2);
  const sr = Math.sin(roll / 2);
  return {
    x: sp * cy * cr + cp * sy * sr,
    y: cp * sy * cr - sp * cy * sr,
    z: cp * cy * sr - sp * sy * cr,
    w: cp * cy * cr + sp * sy * sr,
  };
};

/**
 * The distance from a world point to a figure's collision box.
 *
 * **A rotation-aligned box and not the model's field, and this is the decision ADR 0047 records.**
 * `getSolidAt` runs several times a frame per player corner; a field trace per figure per call
 * does not fit in a frame, and a box is three subtractions after the rotation. What it costs is
 * that a figure's holes are solid — you cannot stand in the gap in a bench — which is the
 * conservative direction and is the same answer the player sees standing in front of it.
 *
 * **Exact, not a bound**, so it is safe to step by as well as to test a sign against: the
 * figure's transform is a rotation and a uniform scale, both of which preserve distances up to
 * the scale, so the distance this returns is the true distance to the box and a trace along it
 * converges.
 */
export const figureDistance = (
  t: FigureTransform,
  half: Vec3,
  p: Vec3,
): number => {
  const q = toLocal(t, p);
  const dx = Math.abs(q.x) - half.x;
  const dy = Math.abs(q.y) - half.y;
  const dz = Math.abs(q.z) - half.z;
  const outside = Math.hypot(Math.max(dx, 0), Math.max(dy, 0), Math.max(dz, 0));
  const inside = Math.min(Math.max(dx, Math.max(dy, dz)), 0);
  return (outside + inside) * t.scale;
};

/**
 * The distance from a world point to the nearest solid figure, or `undefined` when there are
 * none at all.
 *
 * **`undefined` only for "this world has no figures".** That is the same distinction
 * `GameWorld.getMediumAt` draws — a world with no figures and a world with figures that are
 * all a long way away are different claims, and the caller that pays for the check should be
 * the one that knows it is worth it. A figure being *far* is not that claim: it is a large
 * number, and the surface search in `getGroundDistanceAt` marches a point by whatever this
 * returns, so returning nothing for it would mean an unbounded step.
 *
 * ## The reject bounds rather than excludes
 *
 * **A figure whose reach sphere does not contain the point is at least `distance − reach` away,
 * and that is the number used.** Dropping it instead would be wrong in the way that matters:
 * `getSolidAt` would still read the sign correctly, but `getGroundDistanceAt` is a march, and a
 * march handed nothing steps by everything and lands inside the far side of a car. Taking the
 * minimum of a bound and an exact answer is exact where it is close enough to matter and
 * conservative where it is not, and it keeps the trigonometry out of the frame's critical path
 * for the figures the player is not standing next to.
 */
export const nearestFigureDistance = (
  figures: readonly {
    readonly transform: FigureTransform;
    readonly half: Vec3;
  }[],
): ((p: Vec3) => number | undefined) => {
  if (figures.length === 0) return () => undefined;

  return (p: Vec3): number => {
    let nearest = Infinity;
    for (const figure of figures) {
      const reach = figureReach(figure.transform, figure.half);
      const dx = p.x - figure.transform.at.x;
      const dy = p.y - figure.transform.at.y;
      const dz = p.z - figure.transform.at.z;
      const away = Math.hypot(dx, dy, dz);

      const distance =
        away > reach
          ? // **The bound, not a skip.** See the note above; a march needs a number.
            away - reach
          : figureDistance(figure.transform, figure.half, p);

      if (distance < nearest) nearest = distance;
    }
    return nearest;
  };
};

/**
 * How far from its origin a figure's box can possibly reach.
 *
 * **The half-diagonal, and it is the whole-diagonal in every case**: a point further than this
 * from the origin is outside the box whatever the box is turned to do, which is exactly what a
 * rejection test wants and is why it is not the largest half-extent.
 */
export const figureReach = (t: FigureTransform, half: Vec3): number =>
  Math.hypot(half.x, half.y, half.z) * Math.max(t.scale, 1e-6);
