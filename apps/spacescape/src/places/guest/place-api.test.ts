/**
 * The guest library's quaternion helper, against the engine's own arithmetic.
 *
 * **Two copies of the Euler formula are unavoidable** — the guest cannot import engine code,
 * and the Luau twin cannot import the TypeScript one — so the property worth pinning is that
 * all of them produce the same rotation. This file owns the TypeScript guest half; the Luau
 * half lives in `luau-interpreter.test.ts` and the engine half in `figure.test.ts`.
 */

import { describe, expect, it } from "vitest";

import { rotate } from "@big-mesh-studios/csg";

import { orientationFromEuler } from "../../figures/figure";
import { Quaternion, Vector3 } from "./place-api";

describe("Quaternion", () => {
  it("builds the engine's Y-X-Z rotation from the same three angles", () => {
    const yaw = 0.4;
    const pitch = -0.9;
    const roll = 0.2;

    const guest = Quaternion.fromEuler(yaw, pitch, roll);
    const engine = orientationFromEuler(yaw, pitch, roll);

    expect(guest.x).toBeCloseTo(engine.x, 12);
    expect(guest.y).toBeCloseTo(engine.y, 12);
    expect(guest.z).toBeCloseTo(engine.z, 12);
    expect(guest.w).toBeCloseTo(engine.w, 12);
  });

  it("rotates a vector exactly as the engine rotates a point", () => {
    const q = Quaternion.fromEuler(0.3, -Math.PI / 3, 0.7);
    const v = new Vector3(2, -1, 4);
    const engine = rotate({ x: v.x, y: v.y, z: v.z }, q);

    const turned = q.rotate(v);
    expect(turned.x).toBeCloseTo(engine.x, 12);
    expect(turned.y).toBeCloseTo(engine.y, 12);
    expect(turned.z).toBeCloseTo(engine.z, 12);
  });

  it("reads the three angles back in radians", () => {
    const q = Quaternion.fromEuler(0.4, -0.5, 0.6);
    const { yaw, pitch, roll } = q.toEuler();
    expect(yaw).toBeCloseTo(0.4, 12);
    expect(pitch).toBeCloseTo(-0.5, 12);
    expect(roll).toBeCloseTo(0.6, 12);
  });

  it("composes the way `a after b` says it does", () => {
    // A yaw then a pitch, composed as `multiply(yaw, pitch)`, is the same rotation as the
    // engine's Y-X-Z Euler pair — which is what makes the order meaningful rather than
    // incidental.
    const yaw = 0.5;
    const pitch = -0.8;
    const composed = Quaternion.multiply(
      Quaternion.fromEuler(yaw, 0, 0),
      Quaternion.fromEuler(0, pitch, 0),
    );
    const euler = Quaternion.fromEuler(yaw, pitch, 0);
    expect(composed.x).toBeCloseTo(euler.x, 12);
    expect(composed.y).toBeCloseTo(euler.y, 12);
    expect(composed.z).toBeCloseTo(euler.z, 12);
    expect(composed.w).toBeCloseTo(euler.w, 12);
  });

  it("crosses the boundary as four plain numbers", () => {
    const q = Quaternion.fromEuler(0.1, 0.2, 0.3);
    expect(q.toArray()).toEqual([q.x, q.y, q.z, q.w]);
  });
});
