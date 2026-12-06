/**
 * The rules a payload's fields are checked against, and the checker that reads them.
 *
 * ## Why a table rather than a hand-written validator
 *
 * An effect arrives from a script this repository did not write, possibly from a peer, and
 * it is applied to the world. So it has to be validated — and a validator written as
 * twenty `if (typeof x !== "number")` chains is a place where the twenty-first field gets
 * forgotten. The symptom is not a crash: it is a field that is silently trusted, and a
 * peer that sends `"at": {"x": null}` gets an object where a vector should be.
 *
 * So the rules *are* the definition. `effects.ts` declares each tag as a list of fields
 * with a kind and a bound; this file turns that into a check. A tag that is declared is a
 * tag that is validated, because there is no second list to fall out of step with the
 * first. And because the rules are data, the same table is what a generated reference
 * document and the console's completion are read from — so the documentation cannot
 * describe a field the parser does not check, or omit one it does.
 *
 * ## The rules themselves
 *
 * Four ideas, and they are all there is:
 *
 * - **A field is present or absent.** No `undefined` in a payload, and no key that the
 *   rules do not mention — an unknown key is a peer sending something this build does not
 *   know how to validate, and accepting it is how a future field arrives at an old peer
 *   and gets ignored there while meaning something here.
 * - **A kind constrains shape, a bound constrains value.** `vec3` is three finite
 *   numbers; `MAX_COORDINATE` says how far out they may be. Two separate questions.
 * - **Every check is total.** Nothing throws, nothing reads a property it has not checked,
 *   and nothing recurses without a depth limit — a payload is untrusted input and the
 *   checker must survive anything, including a cyclic object, because the thing that
 *   validates a peer's data cannot be what crashes.
 * - **A payload is accepted or rejected whole.** There is no partial application, ever.
 */

import {
  MAX_CAUSE_LENGTH,
  MAX_CAMERA_FOV,
  MAX_CAMERAS,
  MAX_CHANNEL,
  MAX_COORDINATE,
  MAX_DATA_KEY,
  MAX_DATA_KEYS,
  MAX_DATA_STRING,
  MAX_HUD_IMAGE,
  MAX_HUD_IMAGES,
  MAX_MOVEMENT_MULTIPLIER,
  MAX_NAME_LENGTH,
  MAX_OPACITY,
  MAX_PENDING_TIMERS,
  MAX_PHOTO_PIXELS,
  MAX_PHOTO_SIZE,
  MAX_PHOTOS,
  MAX_PLAYERS,
  MAX_PLAYER_ID_LENGTH,
  MAX_SCREENS,
  MAX_SCREEN_SIZE,
  MAX_SHAPE_SIZE,
  MAX_SOFTNESS,
  MAX_TEXT_LENGTH,
  MAX_TIMER_MS,
  MAX_ZONE_NAME_LENGTH,
  MAX_ZONE_SIZE,
  MAX_LIGHT_INTENSITY,
  MAX_LIGHT_RADIUS,
  MAX_LIGHTS,
  MAX_MEDIUM_PUSH,
  MAX_MEDIUM_SPEED_SCALE,
  MAX_MEDIUMS,
  MAX_ZONES,
  MIN_CAMERA_FOV,
  MIN_HUD_IMAGE,
  MIN_PHOTO_SIZE,
  MIN_SCREEN_SIZE,
  MIN_SHAPE_SIZE,
} from "./limits";
import { Combine } from "@big-mesh-studios/csg";
import {
  PRIMITIVES,
  PRIMITIVE_NAMES,
  type PrimitiveParameter,
  type ShapeType,
} from "@big-mesh-studios/sdf";

/** What a field's value has to be, before any bound is applied. */
export type FieldKind =
  /** A name: a map key, bounded in length. */
  | "name"
  /** Free text: a log line, a label. */
  | "text"
  /** A number with an explicit range. */
  | "number"
  /** A multiplier, which is a number from 0 to `MAX_MOVEMENT_MULTIPLIER`. */
  | "multiplier"
  /** A fraction, 0 to 1. */
  | "unit"
  /** An integer count. */
  | "count"
  /** A three-number vector. */
  | "vec3"
  /** A box's two corners, as a pair of `vec3`s. */
  | "box"
  /** A unit quaternion, four numbers in −1…1. */
  | "quat"
  /** `{r, g, b}` with each channel 0…255. */
  | "colour"
  /** One of the CSG combine modes. */
  | "combine"
  /** One of the three primitive shapes, with that shape's own fields. */
  | "shape"
  /** A unit quaternion, four numbers. */
  | "yaw"
  /** One of a fixed set of words. */
  | "enum"
  /** A boolean, and nothing else. Not 1, not "true", not null. */
  | "boolean"
  /**
   * What a screen or a HUD image shows: `{ camera: "id" }` or `{ photo: "id" }`.
   *
   * **One object with one key rather than two optional fields**, because the two are alternatives
   * rather than two things a payload may have. A payload with both would be a screen that shows a
   * camera and a photo, which has no meaning and which `checkPayload` cannot refuse — its rules are
   * per-field and know nothing about each other. As a *kind*, the check owns the choice, and the
   * refusal names the field the caller got wrong.
   */
  | "image-source"
  /**
   * A list of short strings, each bounded.
   *
   * **Added for a dialog's options**, which is the first payload field that is a list of
   * anything. The alternatives were all worse: `text` with a separator breaks on an option that
   * contains the separator, and a repeated field (`option0`, `option1`) is a variable-length
   * payload, which ADR 0017's whole-or-nothing rule cannot check.
   */
  | "text-list";

/** One field of one payload: what it is, what it may be, and whether it must be there. */
export interface FieldRule {
  readonly name: string;
  readonly kind: FieldKind;
  /** Every field is optional unless this says otherwise. */
  readonly required?: boolean;
  /** For `enum`: the words, and only those. */
  readonly values?: readonly string[];
  /** For `count`: the most. Defaults to `MAX_*` for the kind. */
  readonly max?: number;
  /**
   * For `text-list`: how many entries at most.
   *
   * **A separate number from `max`, because `max` is about one entry and this is about how many
   * there are** — and a dialog with eight options of twenty characters and a dialog with eight
   * options of eight thousand words are different problems, bounded in different places.
   */
  readonly maxCount?: number;
  /** For `number`-like kinds: the floor. */
  readonly min?: number;
  /** Documentation, carried so the generated reference can use it. */
  readonly about?: string;
}

/** Why a payload was refused, or `null` when it was not. Read by a test, never shown raw. */
export type Refusal = { readonly field: string; readonly why: string };

/**
 * The deepest an accepted value may nest.
 *
 * Shapes nest one level — a shape is an object of numbers — and that is all. The limit is
 * not about the vocabulary; it is that the checker walks whatever it is given, and a
 * payload from a peer may be arbitrarily deep or cyclic.
 */
const MAX_DEPTH = 4;

/** A plain object, as opposed to an array, a primitive, or null. */
const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** A finite number, which is not what `typeof NaN` and `typeof Infinity` both say. */
const isNumber = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);

/**
 * Checks one field.
 *
 * Returns a `Refusal` naming the field and what was wrong with it, or `null`. A refusal
 * always names a field so the log line a host writes can be read by whoever wrote the
 * script — "shape-add was rejected" is not a bug report, "shape-add was rejected:
 * at.x is not a finite number" is.
 */
export const checkField = (
  rule: FieldRule,
  value: unknown,
  depth = 0,
): Refusal | null => {
  const bad = (why: string): Refusal => ({ field: rule.name, why });
  if (depth > MAX_DEPTH) return bad("nested too deeply");

  switch (rule.kind) {
    case "name":
      if (typeof value !== "string") return bad("is not a string");
      if (value.length === 0) return bad("is empty");
      /**
       * `rule.max` or the kind's default, **and the override is load-bearing.**
       *
       * Two name-ish fields want different bounds — `MAX_NAME_LENGTH` for a shape's id,
       * `MAX_DATA_KEY` for a stored value's key — and the two numbers being equal until
       * somebody raised one is exactly why a field that said "at most 64" in its own
       * description went on accepting 65 after the id limit moved. **A bound the field does
       * not read is a bound the field does not have.**
       *
       * Same shape as the `text` case below, which reads its own `max` for the same reason.
       */
      if (value.length > (rule.max ?? MAX_NAME_LENGTH)) {
        return bad(`is longer than ${rule.max ?? MAX_NAME_LENGTH} characters`);
      }
      return null;

    case "text":
      if (typeof value !== "string") return bad("is not a string");
      // The kind's default, overridable per field — a zone's label is a *name* as well as
      // text, and an identity that may be longer than a name is not one.
      if (value.length > (rule.max ?? MAX_TEXT_LENGTH)) {
        return bad(`is longer than ${rule.max ?? MAX_TEXT_LENGTH} characters`);
      }
      return null;

    case "number":
    case "multiplier":
    case "unit":
    case "count":
      if (!isNumber(value)) return bad("is not a finite number");
      return checkRange(rule, value, bad);

    case "yaw":
      if (!isNumber(value)) return bad("is not a finite number");
      // Not a quaternion: a yaw is one angle in radians, and the host turns it into one.
      if (value < -2 * Math.PI || value > 2 * Math.PI) {
        return bad("is not an angle in radians");
      }
      return null;

    case "quat":
      if (!Array.isArray(value) || value.length !== 4) {
        return bad("is not four numbers");
      }
      for (const part of value) {
        if (!isNumber(part))
          return bad("has a part that is not a finite number");
        if (part < -1 || part > 1) return bad("has a part outside -1 to 1");
      }
      // **A unit quaternion, not just four numbers in range.** A figure's orientation is
      // applied as a rotation, and a non-unit one would scale it — a patient a metre too tall
      // rather than one lying down. The tolerance is loose enough for a rounded literal.
      if (
        Math.abs(Math.hypot(value[0], value[1], value[2], value[3]) - 1) > 1e-3
      ) {
        return bad("is not a unit quaternion");
      }
      return null;

    case "boolean":
      // Strictly a boolean. `1` and `"true"` would both be *accepted* by a truthiness
      // check and then mean something different to the peer that sent them and to the one
      // that did not, and a boolean is the one field type where that is a plausible bug
      // rather than a far-fetched one.
      if (typeof value !== "boolean") return bad("is not a boolean");
      return null;

    case "image-source": {
      // **A source is a camera or a photo, and exactly one of them.** Both is not a screen
      // showing two things; it is a script that meant one and wrote a payload this build cannot
      // read a single meaning out of. Neither is a screen showing nothing.
      if (!isPlainObject(value)) return bad("is not a camera or a photo");
      const keys = Object.keys(value);
      if (keys.length !== 1) {
        return bad("must name exactly one of camera or photo");
      }
      const only = keys[0] as string;
      if (only !== "camera" && only !== "photo") {
        return bad(`names ${only}, which is not camera or photo`);
      }
      const source = value[only];
      if (typeof source !== "string") return bad(`${only} is not a name`);
      if (source.length === 0) return bad(`${only} is empty`);
      if (source.length > MAX_NAME_LENGTH) {
        return bad(`${only} is longer than ${MAX_NAME_LENGTH} characters`);
      }
      return null;
    }

    case "text-list": {
      // **Every entry checked, and the whole list refused if any one fails.** ADR 0017's rule is
      // that a payload is accepted whole or refused whole, and a list where the fifth entry is
      // too long is a list that is not valid rather than a list with five good options.
      if (!Array.isArray(value)) return bad("is not a list of strings");
      if (rule.maxCount !== undefined && value.length > rule.maxCount) {
        return bad(`has more than ${rule.maxCount} entries`);
      }
      for (const entry of value) {
        if (typeof entry !== "string")
          return bad("has an entry that is not a string");
        if (entry.length === 0) return bad("has an empty entry");
        if (rule.max !== undefined && entry.length > rule.max) {
          return bad(`has an entry longer than ${rule.max} characters`);
        }
      }
      return null;
    }

    case "enum": {
      if (typeof value !== "string") return bad("is not a string");
      if (rule.values?.includes(value) !== true) {
        return bad(`is not one of: ${rule.values?.join(", ") ?? "none"}`);
      }
      return null;
    }

    case "combine": {
      if (value !== "Add" && value !== "Subtract" && value !== "Paint") {
        return bad("is not Add, Subtract or Paint");
      }
      return null;
    }

    case "vec3":
      return checkVec3(value, bad, MAX_COORDINATE);

    case "box": {
      if (!Array.isArray(value) || value.length !== 2) {
        return bad("is not a pair of corners");
      }
      for (let i = 0; i < 2; i++) {
        // **A corner is a coordinate, so it is bounded like every other coordinate** —
        // `MAX_COORDINATE`, not the box's own size. Bounding it by `MAX_ZONE_SIZE` was a flat
        // world's assumption, and the world is a sphere: its surface is at `y ≈ 136000`, so a
        // zone two hundred units across had corners a hundred and thirty-six thousand units from
        // the origin and was refused whole. A place on the planet could not have a zone at all.
        const refusal = checkVec3(value[i], bad, MAX_COORDINATE);
        if (refusal !== null) return refusal;
      }
      // **And the extent is what `MAX_ZONE_SIZE` is actually for** — the bound its own comment
      // describes. Corner magnitudes only enforced it by accident, and only for a box near the
      // origin; this enforces it for a box anywhere.
      const min = value[0] as readonly number[];
      const max = value[1] as readonly number[];
      for (let axis = 0; axis < 3; axis += 1) {
        if (Math.abs(max[axis] - min[axis]) > MAX_ZONE_SIZE) {
          return bad(`is more than ${MAX_ZONE_SIZE} units across on one axis`);
        }
      }
      return null;
    }

    case "colour": {
      if (!isPlainObject(value)) return bad("is not an object");
      for (const channel of ["r", "g", "b"] as const) {
        const part = value[channel];
        if (!isNumber(part)) return bad(`${channel} is not a finite number`);
        if (part < 0 || part > MAX_CHANNEL) {
          return bad(`${channel} is outside 0 to ${MAX_CHANNEL}`);
        }
        if (!Number.isInteger(part))
          return bad(`${channel} is not a whole number`);
      }
      return null;
    }

    case "shape":
      return checkShape(value, bad);
  }
};

/** The range check shared by the four numeric kinds, since the bounds differ per kind. */
const checkRange = (
  rule: FieldRule,
  value: number,
  bad: (why: string) => Refusal,
): Refusal | null => {
  // A count is a count: 1.5 zones is not one zone, it is a bug that would be read as "the
  // zone count was 1.5" by whoever tried to work out why the last zone did not appear.
  if (rule.kind === "count" && !Number.isInteger(value)) {
    return bad("is not a whole number");
  }
  const [low, high] = boundsFor(rule);
  if (value < low) return bad(`is below ${low}`);
  if (value > high) return bad(`is above ${high}`);
  return null;
};

/**
 * The range a numeric field may take, from its kind and its own `min`/`max`.
 *
 * **The kind supplies a default and the field may override it.** That ordering is the
 * point: a field that says nothing still gets a bound, so there is no way to write a field
 * with no limit — and a field that needs a different bound than its kind's default can say
 * so. `clock-speed`'s multiplier is a clock multiplier, not a walking speed, and a shared
 * ceiling of ten would have made a hundred-times day unreachable while a `player-speed`
 * field was allowed to go to ninety.
 */
const boundsFor = (rule: FieldRule): [number, number] => {
  switch (rule.kind) {
    case "multiplier":
      return [0, rule.max ?? MAX_MOVEMENT_MULTIPLIER];
    case "unit":
      return [0, rule.max ?? 1];
    case "count":
      // **The floor is the rule's, not zero**, because a count is not always a quantity: a photo's
      // width and a picture's height are counts of pixels, and zero of them is a render target with
      // nothing in it. The kind's default stays zero for the counts that really are quantities.
      return [rule.min ?? 0, rule.max ?? Number.MAX_SAFE_INTEGER];
    default:
      return [rule.min ?? -MAX_COORDINATE, rule.max ?? MAX_COORDINATE];
  }
};

const checkVec3 = (
  value: unknown,
  bad: (why: string) => Refusal,
  limit: number,
): Refusal | null => {
  if (!Array.isArray(value) || value.length !== 3) {
    return bad("is not three numbers");
  }
  for (const part of value) {
    if (!isNumber(part)) return bad("has a part that is not a finite number");
    if (part < -limit || part > limit) {
      return bad(`has a part outside -${limit} to ${limit}`);
    }
  }
  return null;
};

/**
 * Checks a polygon's outline: a list of points, in the shape's own plane.
 *
 * **Three things are refused, and only one of them is about size.** A count outside the
 * table's bounds, a point whose coordinate is not a finite number in range, and **two
 * consecutive vertices at the same place** — which is not a formatting problem but a division by zero:
 * the distance to an edge is found by projecting onto it and dividing by its squared length,
 * so a zero-length edge divides by zero and the whole field becomes NaN. The level reader
 * is the only place that sees this once rather than a million times, so it is where it is
 * caught. (`sdPolygon2D` guards it anyway, because a NaN in a field is unrecoverable and
 * a guard here is not a promise about the other callers.)
 *
 * **The coordinates are bounded by a symmetric signed range and not by `within`,** because
 * `MIN_SHAPE_SIZE` is a floor on a *size* and these are positions: a vertex at the local
 * origin is the centre vertex of a perfectly ordinary square, and refusing it would turn
 * every symmetrically drawn floor away with no error anywhere near the cause.
 */
const checkOutline = (
  given: unknown,
  parameter: Extract<PrimitiveParameter, { readonly arity: "variable" }>,
): string | null => {
  if (!Array.isArray(given)) return `has no ${parameter.name} list`;
  if (
    given.length < parameter.minPoints ||
    given.length > parameter.maxPoints
  ) {
    return `has ${given.length} points, and ${parameter.name} takes ${parameter.minPoints} to ${parameter.maxPoints}`;
  }
  for (let i = 0; i < given.length; i++) {
    const point = given[i];
    if (!isPlainObject(point)) {
      return `has a point at ${i} that is not an object`;
    }
    for (const axis of ["x", "z"] as const) {
      const value = point[axis];
      if (!isNumber(value)) {
        return `has a point at ${i} whose ${axis} is not a finite number`;
      }
      if (value < -MAX_SHAPE_SIZE || value > MAX_SHAPE_SIZE) {
        return `has a point at ${i} whose ${axis} is outside -${MAX_SHAPE_SIZE} to ${MAX_SHAPE_SIZE}`;
      }
    }
    // **The closing edge too, not just the interior ones**: an outline whose first and last
    // points coincide has one, and it is the edge a hand-drawn loop is most likely to
    // produce — the person closed it on the same point on purpose.
    const next = given[(i + 1) % given.length] as Record<string, unknown>;
    if (next["x"] === point["x"] && next["z"] === point["z"]) {
      return `has the same point twice, at ${i} and ${(i + 1) % given.length}`;
    }
  }
  return null;
};

/**
 * Checks a primitive shape, and the fields that belong to that primitive.
 *
 * **The per-shape fields are the part worth reading.** Every primitive carries different
 * numbers: an ellipsoid a radius on each axis, a box a length on each axis, a capsule a
 * length and one radius, a torus a major and a minor radius. A checker that read all of
 * them for every shape would accept a capsule with a `len` object, and then the shape
 * would be built from a field it does not have — which is how a `len` of `undefined`
 * becomes a `NaN` origin three modules away, in the fold.
 *
 * So the shape's own keys are checked against the shape it names, and nothing else is
 * accepted.
 */
const checkShape = (
  value: unknown,
  bad: (why: string) => Refusal,
): Refusal | null => {
  if (!isPlainObject(value)) return bad("is not an object");
  const type = value["type"];
  if (typeof type !== "string" || !isShapeType(type)) {
    return bad(`has no type of ${SHAPE_TYPES.join(", ")}`);
  }

  const within = (n: unknown): boolean =>
    isNumber(n) && n >= MIN_SHAPE_SIZE && n <= MAX_SHAPE_SIZE;

  // **The fields are checked against the primitive table, one entry at a time.**
  //
  // This was a `switch` over three literal shape names, one branch per primitive, each
  // naming its own fields. This file held the sixth copy of that list; the other five
  // are the distance function, the half extents, the file format's read and its write,
  // and the parameter count that decides where they disagree. Every one had to be found
  // and edited to add a primitive, which is why `packages/sdf` now has one table.
  //
  // The property worth keeping is the one the old switch was built around: a shape's
  // keys are checked against the shape it names, and nothing else is accepted. A
  // checker that read every field for every shape would accept a capsule with a `len`
  // object, and the fold would build a shape from a field it does not have — a `NaN`
  // origin three modules away.
  const spec = PRIMITIVES[type];
  for (const parameter of spec.parameters) {
    const given = value[parameter.name];
    if (parameter.arity === 3) {
      if (!isPlainObject(given)) return bad(`has no ${parameter.name} object`);
      for (const axis of ["x", "y", "z"] as const) {
        if (!within(given[axis])) {
          return bad(
            `has a ${parameter.name}.${axis} outside ${MIN_SHAPE_SIZE} to ${MAX_SHAPE_SIZE}`,
          );
        }
      }
    } else if (parameter.arity === "variable") {
      const why = checkOutline(given, parameter);
      if (why !== null) return bad(why);
    } else if (!within(given)) {
      return bad(
        `has a ${parameter.name} outside ${MIN_SHAPE_SIZE} to ${MAX_SHAPE_SIZE}`,
      );
    }
  }

  // **And nothing but its own keys**, which is the other half of the rule. A `radius`
  // on a torus — which has `majorRadius` and `minorRadius` — is a payload this build
  // cannot check, and there is no safe reading of a field nobody validated.
  for (const key of Object.keys(value)) {
    if (key === "type") continue;
    if (!spec.parameters.some((parameter) => parameter.name === key)) {
      return bad(`has a ${key}, which ${type} does not take`);
    }
  }
  return null;
};

/**
 * Checks a whole payload against a list of rules.
 *
 * **A missing required field and an unknown field are both refusals**, and neither is
 * recoverable. The first is a script that did not say what it meant to; the second is a
 * peer sending something this build cannot check, and there is no safe reading of a field
 * nobody validated.
 *
 * Returns the *first* refusal, because a log line naming the first problem is more use
 * than one naming all of them, and because a malformed payload has no defined "rest".
 */
export const checkPayload = (
  rules: readonly FieldRule[],
  payload: unknown,
): Refusal | null => {
  if (!isPlainObject(payload))
    return { field: "", why: "payload is not an object" };

  for (const key of Object.keys(payload)) {
    if (!rules.some((rule) => rule.name === key)) {
      return { field: key, why: "is not a field this build knows" };
    }
  }

  for (const rule of rules) {
    const value = payload[rule.name];
    if (value === undefined) {
      if (rule.required === true) {
        return { field: rule.name, why: "is required and was not given" };
      }
      continue;
    }
    const refusal = checkField(rule, value);
    if (refusal !== null) return refusal;
  }
  return null;
};

/** One effect: its tag and the rules its payload is checked against. */
export interface EffectSpec {
  readonly tag: string;
  readonly fields: readonly FieldRule[];
  /** Documentation, carried so the generated reference can use it. */
  readonly about: string;
}

/**
 * The shape rule, restated so `effects.ts` does not import a CSG type for a *description*.
 *
 * The `shape` kind already carries the validation; this is the tag's own description of
 * which primitives exist, so a reader of `effects.ts` sees the vocabulary without having to
 * open `@big-mesh-studios/sdf`.
 */
export const shapeRule = (about: string): FieldRule => ({
  name: "shape",
  kind: "shape",
  about,
});

/** A name field, declared once because every payload that has one means the same thing. */
export const nameField = (
  name: string,
  required = true,
  about = "a name the caller chose, never generated",
): FieldRule => ({ name, kind: "name", required, about });

/**
 * Limits that are not per-field, re-exported so `effects.ts` reads its bounds from one
 * place rather than following an import chain.
 *
 * `MAX_OPERATIONS_PER_PLACE` is deliberately **not** here: it bounds the registry rather
 * than a payload, and it carries a measurement. It lives beside the code that enforces it.
 */
export const DATA_LIMITS = {
  keys: MAX_DATA_KEYS,
  key: MAX_DATA_KEY,
  value: MAX_DATA_STRING,
} as const;
/** Re-exported for the same reason. */
export const ZONE_LIMITS = {
  count: MAX_ZONES,
  name: MAX_ZONE_NAME_LENGTH,
  size: MAX_ZONE_SIZE,
} as const;

/** Re-exported for the same reason. */
export const MEDIUM_LIMITS = {
  count: MAX_MEDIUMS,
  push: MAX_MEDIUM_PUSH,
  speedScale: MAX_MEDIUM_SPEED_SCALE,
} as const;

/** Re-exported for the same reason. */
export const LIGHT_LIMITS = {
  count: MAX_LIGHTS,
  radius: MAX_LIGHT_RADIUS,
  intensity: MAX_LIGHT_INTENSITY,
} as const;

/** Re-exported for the same reason. */
export const CAMERA_LIMITS = {
  count: MAX_CAMERAS,
  minFov: MIN_CAMERA_FOV,
  maxFov: MAX_CAMERA_FOV,
} as const;

/** Re-exported for the same reason. */
export const SCREEN_LIMITS = {
  count: MAX_SCREENS,
  minSize: MIN_SCREEN_SIZE,
  maxSize: MAX_SCREEN_SIZE,
} as const;

/**
 * Re-exported for the same reason, and `pixels` is the one that needs saying out loud: it bounds a
 * *product* rather than a field, so no rule in `effects.ts` can carry it and the host is what
 * refuses a photo past it.
 */
export const PHOTO_LIMITS = {
  count: MAX_PHOTOS,
  minSize: MIN_PHOTO_SIZE,
  maxSize: MAX_PHOTO_SIZE,
  pixels: MAX_PHOTO_PIXELS,
} as const;

/** Re-exported for the same reason. */
export const HUD_LIMITS = {
  count: MAX_HUD_IMAGES,
  minSize: MIN_HUD_IMAGE,
  maxSize: MAX_HUD_IMAGE,
} as const;

/** Re-exported for the same reason. */
export const TIMER_LIMITS = {
  ms: MAX_TIMER_MS,
  pending: MAX_PENDING_TIMERS,
} as const;
/** Re-exported for the same reason. */
export const PLAYER_LIMITS = {
  count: MAX_PLAYERS,
  id: MAX_PLAYER_ID_LENGTH,
} as const;
/** Re-exported for the same reason. */
export const CAUSE_LIMIT = MAX_CAUSE_LENGTH;
/** Re-exported for the same reason. */
/**
 * Kept because `Operation.opacity` is still carried on the wire.
 *
 * **And nothing offers it.** It was a payload field until the fourth byte of a vertex became a
 * material id (ADR 0048), at which point the only way a script could set it was to write a
 * value nothing read. It stays exported because the operation still carries it and a future soft
 * paint blend will want to bound it; it is no longer reachable from a script, and an export
 * nothing offers would be a field nothing validates.
 */
export const OPACITY_LIMIT = MAX_OPACITY;
/** Re-exported for the same reason. */
export const SOFTNESS_LIMIT = MAX_SOFTNESS;

/** The combine modes, spelled once so a rule and a reader cannot disagree. */
export const COMBINES: readonly Combine[] = ["Add", "Subtract", "Paint"];

/**
 * The primitives a script may ask for, taken from the table.
 *
 * **This was a literal list of three names**, which is the shape the table was meant to
 * remove: a script asking for a `Cone` would have been refused with a message naming a
 * vocabulary this repository's own `sdf` package already had. Read from the table, a
 * primitive added there is available to every place immediately, with no second edit
 * and no way for the two lists to disagree.
 */
export const SHAPE_TYPES: readonly ShapeType[] = PRIMITIVE_NAMES;

/**
 * The materials a surface can wear, in the order that fixes their ids.
 *
 * **Re-exported from `render/material-names.ts` rather than written here**, because that list is
 * the wire's vocabulary and the renderer's implementations of it have to agree with it exactly.
 * Two lists would be two things to update when a material is added, and the failure would be a
 * material that validates and then draws something else.
 */
export { MATERIAL_NAMES } from "../render/material-names";

/** Whether a string names a primitive this build has. */
export const isShapeType = (type: string): type is ShapeType =>
  (PRIMITIVE_NAMES as readonly string[]).includes(type);
