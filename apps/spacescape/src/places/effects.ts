/**
 * The effects: everything a place script can ask the host to do.
 *
 * ## What an effect is
 *
 * A script cannot touch the world. It can only **ask**, and an ask is a `(tag, payload)`
 * pair where the tag is one of the words below and the payload is a plain object checked
 * against that tag's fields. The host decides whether to carry it out.
 *
 * That indirection is the whole security model, and it is worth being blunt about why it
 * is shaped this way rather than being a function call. Under the multiplayer model every
 * peer runs every place — and a peer sends its peers *effects*, not operations. So the
 * thing arriving here is untrusted input from a machine the host has never verified, and
 * the only thing standing between it and the fold is this file.
 *
 * ## The three rules
 *
 * 1. **Nothing crosses as an object** (ADR 0015). A payload arrives as JSON text, and
 *    `parseEffect` is the function that turns it into something trusted.
 * 2. **Accepted whole or refused whole.** `parseEffect` returns `null` for anything
 *    malformed, and the caller drops it. There is no partial application, ever, because a
 *    half-applied shape is a shape in the wrong place that nobody can explain, and
 *    "the script was rejected" is a bug report a person can act on.
 * 3. **Every field is declared, and every declared field is bounded** — by `fields.ts`,
 *    from a table rather than by hand, so a tag cannot exist without being validated.
 *
 * ## What is here, and what is not
 *
 * This is the whole vocabulary for a place that builds a world: geometry, zones, the
 * clock, the player, the camera, text, timers, and key/value state. Not figures, scripted
 * UI, items, dialog trees, pathfinding or cutscenes — each is a real system this engine
 * does not have yet, and each would have meant a tag whose host side is a stub. ADR 0017
 * records the omissions and what would unlock them.
 *
 * Nothing here *applies* anything. The applier is Phase D's host; this file is the
 * vocabulary it will switch on.
 */

import {
  CAUSE_LIMIT,
  CAMERA_LIMITS,
  COMBINES,
  DATA_LIMITS,
  HUD_LIMITS,
  LIGHT_LIMITS,
  MATERIAL_NAMES,
  MEDIUM_LIMITS,
  PHOTO_LIMITS,
  PLAYER_LIMITS,
  SCREEN_LIMITS,
  SOFTNESS_LIMIT,
  TIMER_LIMITS,
  ZONE_LIMITS,
  checkPayload,
  nameField,
  shapeRule,
  SHAPE_TYPES,
  type EffectSpec,
  type FieldRule,
} from "./fields";
import {
  MAX_CLOCK_MULTIPLIER,
  MAX_DIALOG_OPTIONS,
  MAX_DIALOG_PROMPT,
  MAX_ENDING_TEXT,
  MAX_ENDING_TITLE,
  MAX_ITEM_COUNT,
  MAX_NAME_LENGTH,
  MAX_HUD_PANEL_LABEL,
  MAX_HUD_PANEL_VALUE,
  MAX_NARRATION,
  MAX_OPTION_LABEL,
} from "./limits";
import { MAX_OPERATIONS_PER_PLACE } from "./place-registry";

/**
 * The two kinds of figure, as the wire names them.
 *
 * **A closed list of two rather than a boolean**, because "is this a prop" is not a thing a
 * payload can answer badly — it can only answer it wrongly in one direction, and the direction
 * that matters is a prop arriving as a character, which the crosshair would then offer to talk
 * to. A name the reader can refuse is a name the reader can refuse.
 */
const ENTITY_KINDS = ["prop", "npc"] as const;
const PARTICLE_KINDS = ["spark", "flame", "smoke", "dust"] as const;

/**
 * Where a HUD image may sit, as the wire names the corners.
 *
 * **Four words rather than two fractions**, because a corner is what somebody placing a feed is
 * thinking about and `{x: 0.02, y: 0.98}` is a number they would have to work out from the size of
 * something they cannot see. The overlay turns one of these into the inset it draws.
 */
export const HUD_CORNERS = [
  "top-left",
  "top-right",
  "bottom-left",
  "bottom-right",
] as const;

/**
 * How small and how large a figure may be scaled.
 *
 * **Small, and derived from what a scale is for.** A figure's shape is baked into a model at a
 * real size, so `scale` is there for a place that wants a small copy of a thing rather than for
 * a place resizing its own art. A tenth of a unit is already below what the mesher resolves —
 * `meshRegion` puts a model's samples a whole voxel apart, so a figure scaled past about a
 * voxel is coarser than its own mesh — and a hundred is past the point where a figure is a thing
 * in the world rather than a piece of landscape.
 */
const MIN_ENTITY_SCALE = 0.1;
const MAX_ENTITY_SCALE = 100;

/**
 * How coarse or fine a figure's own mesh may be asked to be, in world units per sample.
 *
 * **A quality override, not a size.** A model is meshed at its own default resolution unless an
 * instance names one (`FigureModel.resolution`), and the two bounds are here for the same reason
 * every other payload field has them: a number that becomes a sampling grid is peer-supplied, and
 * zero or `Infinity` is not a voxel size. The floor is below the finest resolution `sdf-modeller`
 * offers; the ceiling is coarser than anything a person would choose and is a bound rather than a
 * recommendation.
 */
export const MIN_ENTITY_MESH_RESOLUTION = 0.01;
export const MAX_ENTITY_MESH_RESOLUTION = 10;

/**
 * Every tag. The union of these words is what `EffectTag` is, derived from the table
 * rather than written beside it, so a tag added to the table and a tag offered to a script
 * are the same set by construction.
 */
export const EFFECT_TAGS = [
  // Geometry — the reason a place exists.
  "shape-add",
  "shape-remove",
  "place-remove",
  "place-clear",
  // Triggers. A world-building place needs volumes that report the player entering them.
  "zone-add",
  "zone-remove",
  // Figures — the props and the characters standing in the world, in one vocabulary. See the
  // note on `entity-add` below for why there is one and not two.
  "entity-add",
  "entity-remove",
  "entity-move",
  "entity-orient",
  "entity-use-duration",
  // Light. The first effect that is not geometry and not text — it changes how the world is lit
  // rather than what is in it, which is why it is a separate pair rather than a shape with a
  // colour on it.
  "light-add",
  "light-remove",
  "sound",
  "sound-stop",
  "beam",
  "beam-remove",
  "particle",
  "particle-remove",
  // Fields the player is inside. A medium is a box that moves whoever stands in it — a conveyor,
  // a current, quicksand — and it is the one effect family that changes physics rather than what
  // the world looks like.
  "medium-add",
  "medium-remove",
  // The clock. `world/day-night-controller.ts` already has the methods these call.
  "clock-set",
  "clock-speed",
  // The player. Three of these map onto fields `src/player/player.ts` has and no caller.
  "player-place",
  "player-speed",
  "player-jump",
  "player-fly",
  // The camera.
  "camera-look",
  "camera-clear",
  // Virtual cameras: where a place keeps a viewpoint, and which one the player is behind.
  "camera-add",
  "camera-move",
  "camera-remove",
  "camera-watch",
  // Photos. The one effect family whose result never leaves this machine.
  "photo-take",
  "photo-remove",
  // Screens and HUD images: the two surfaces a camera or a photo can be shown on.
  "screen-add",
  "screen-move",
  "screen-remove",
  "image-show",
  "image-hide",
  "hud-meter",
  "hud-meter-remove",
  "hud-label",
  "hud-label-remove",
  "hud-panel",
  "hud-panel-remove",
  // Text out.
  "log",
  "toast",
  // Scheduling. A timer is an effect that comes back as an event, which is the only way
  // anything here is deferred: there are no guest promises and no `await` (ADR 0015).
  "timer",
  // What a place says and shows. One dialog at a time and one ending, because a place is
  // talking to the one player this build runs.
  "narrate",
  "dialog",
  "dialog-close",
  "ending",
  // What the player is carrying and what they have in their hands.
  "item-define",
  "item-give",
  "item-take",
  "item-hold",
  // State a place keeps between visits.
  "data-set",
  "data-delete",
] as const;

/** Every tag, as a type. */
export type EffectTag = (typeof EFFECT_TAGS)[number];

/** The optional player field: omitted means "the player this peer is running". */
const OPTIONAL_PLAYER = nameField(
  "player",
  false,
  "which player; omitted means the local one",
);

/** The optional player id bound, restated as a field rule so the bound is the kind's. */
const playerField = (): FieldRule => ({
  ...OPTIONAL_PLAYER,
  about: `which player, at most ${PLAYER_LIMITS.id} characters; omitted means the local one`,
});

/** Milliseconds, for the timer. */
const afterMsField = (): FieldRule => ({
  name: "afterMs",
  kind: "number",
  min: 0,
  max: TIMER_LIMITS.ms,
  required: true,
  about: `how long to wait, at most ${TIMER_LIMITS.ms} ms`,
});

/**
 * The whole table.
 *
 * One entry per tag, in the order the tags are declared above, each field carrying its own
 * bound. **This is the definition**: `parseEffect` is a function over it, and a generated
 * reference document would be a function over it, so the three cannot disagree.
 */
export const EFFECTS: Readonly<Record<EffectTag, EffectSpec>> = {
  "shape-add": {
    tag: "shape-add",
    about:
      "Adds one operation to a place under an id the script chose. Creates the place if " +
      "it does not exist. Refused once the place holds MAX_OPERATIONS_PER_PLACE.",
    fields: [
      nameField("place"),
      nameField(
        "id",
        true,
        "an id for this shape within the place, never reused",
      ),
      { name: "at", kind: "vec3", required: true, about: "the shape's origin" },
      // **The description is generated from the table, like the validation is.**
      // It was the string "a primitive: Ellipsoid, Box or Capsule", which was true
      // when written and stopped being true the moment the table gained six entries —
      // in the one place a place author actually reads: the generated reference. A
      // hand-written list of primitive names is exactly what ADR 0025 removed, and it
      // survived in prose because prose is not a compiler.
      shapeRule(`a primitive: ${SHAPE_TYPES.join(", ")}`),
      {
        name: "combine",
        kind: "combine",
        required: true,
        about: `one of ${COMBINES.join(", ")}`,
      },
      {
        name: "softness",
        kind: "number",
        min: 0,
        max: SOFTNESS_LIMIT,
        about:
          "how far the edge blends; above this the stored box is too small",
      },
      { name: "orientation", kind: "quat", about: "a unit quaternion" },
      { name: "colour", kind: "colour", about: "r, g and b, 0 to 255" },
      {
        name: "material",
        kind: "enum",
        values: MATERIAL_NAMES,
        about:
          `a procedural pattern for the surface, evaluated in the fragment ` +
          `shader from world position: one of ${MATERIAL_NAMES.join(", ")}`,
      },
    ],
  },

  "shape-remove": {
    tag: "shape-remove",
    about:
      "Takes one shape out of a place by id. The operation's index is not reused and " +
      "nothing else moves.",
    fields: [nameField("place"), nameField("id")],
  },

  "place-remove": {
    tag: "place-remove",
    about:
      "Removes a whole place, its shapes with it. Nothing it added is left in the undo " +
      "history, so there is nothing to undo.",
    fields: [nameField("place")],
  },

  "place-clear": {
    tag: "place-clear",
    about:
      "Empties a place but leaves the place itself, so its id stays valid.",
    fields: [nameField("place")],
  },

  "zone-add": {
    tag: "zone-add",
    about:
      "A box that reports the player entering and leaving it. The player is tested " +
      "against every zone once a frame, which is why there is a cap on how many there " +
      "can be.",
    fields: [
      nameField("id"),
      {
        name: "label",
        kind: "text",
        max: ZONE_LIMITS.name,
        about: `what to call it, at most ${ZONE_LIMITS.name} characters`,
      },
      {
        name: "box",
        kind: "box",
        required: true,
        about: `two opposite corners, no more than ${ZONE_LIMITS.size} units apart on any axis`,
      },
    ],
  },

  "zone-remove": {
    tag: "zone-remove",
    about: "Removes a zone by id.",
    fields: [nameField("id")],
  },

  /**
   * Puts something in the world, and it is the **one** tag for both a prop and a character.
   *
   * **One id space, one tag, and a `kind` field to say which.** The alternative is `prop-add` and
   * `npc-add`, and the reason it was rejected is that they would not differ in any of their
   * fields except one: an NPC has a name. Everything else — an id, a model, a position, a turn, a
   * size — is the same, and the crosshair reports one event for both. Two tags would be two
   * places for the same field list to live and two places for it to differ by accident.
   *
   * **The guest library still offers `createProp` and `createNpc` separately**, because that is
   * where the difference is expressible: `createNpc` requires a `name` and `createProp` does not
   * offer one. The wire has one tag; the script-facing vocabulary keeps the distinction that the
   * script can actually be held to. That is the same split ADR 0017 draws between a payload's
   * fields and a call's arguments.
   *
   * **A model is named, not attached.** It has to be one of the place's `manifest.models`, and a
   * name that is not among them is refused here rather than standing an empty space where a
   * fridge was asked for.
   */
  "entity-add": {
    tag: "entity-add",
    about:
      "Stands something in the world under an id, from one of the place's attached " +
      "models. One id space for every figure, so an id is taken by whatever was put there " +
      "first.",
    fields: [
      nameField("id"),
      nameField("model", true, "the name of an attached model"),
      {
        name: "kind",
        kind: "enum",
        values: ENTITY_KINDS,
        required: true,
        about: `one of ${ENTITY_KINDS.join(", ")}`,
      },
      { name: "at", kind: "vec3", required: true, about: "its own origin" },
      { name: "yaw", kind: "yaw", about: "a turn about up, in radians" },
      {
        name: "orientation",
        kind: "quat",
        about: "a unit quaternion, instead of a yaw; the general form",
      },
      {
        name: "scale",
        kind: "number",
        min: MIN_ENTITY_SCALE,
        max: MAX_ENTITY_SCALE,
        about: `uniform, about its own origin; between ${MIN_ENTITY_SCALE} and ${MAX_ENTITY_SCALE}`,
      },
      {
        name: "meshResolution",
        kind: "number",
        min: MIN_ENTITY_MESH_RESOLUTION,
        max: MAX_ENTITY_MESH_RESOLUTION,
        about: `voxel size to mesh this instance at, in world units; between ${MIN_ENTITY_MESH_RESOLUTION} and ${MAX_ENTITY_MESH_RESOLUTION}, omitted for the model's own`,
      },
      {
        name: "solid",
        kind: "boolean",
        about: "whether the player walks into it; a pickup would say false",
      },
      nameField("name", false, "what to call it; what a prop is asked at"),
    ],
  },

  "entity-remove": {
    tag: "entity-remove",
    about:
      "Takes something out of the world by id. Its id is not reused, so a place that " +
      "stands the same thing again has to use a new one.",
    fields: [nameField("id")],
  },

  "entity-move": {
    tag: "entity-move",
    about:
      "Moves something to a new position, and optionally a new turn. This is a " +
      "transform and not a rebuild, which is the whole reason a figure is its own " +
      "mesh rather than part of the world (ADR 0047).",
    fields: [
      nameField("id"),
      {
        name: "at",
        kind: "vec3",
        required: true,
        about: "its own origin, now",
      },
      {
        name: "yaw",
        kind: "yaw",
        about: "a turn about up, in radians; omitted keeps the old one",
      },
    ],
  },

  "entity-orient": {
    tag: "entity-orient",
    about:
      "Turns something in place. A figure's placement is a quaternion, so this is how a " +
      "prop is tipped onto its side or a patient is laid in a bed without moving it.",
    fields: [
      nameField("id"),
      {
        name: "orientation",
        kind: "quat",
        required: true,
        about: "a unit quaternion",
      },
    ],
  },

  "entity-use-duration": {
    tag: "entity-use-duration",
    about:
      "Sets how long the player must hold use on an entity before its use completes; zero is instant.",
    fields: [
      nameField("id"),
      {
        name: "seconds",
        kind: "number",
        min: 0,
        max: 120,
        required: true,
        about: "hold duration in seconds, from 0 to 120",
      },
    ],
  },
  "light-add": {
    tag: "light-add",
    about:
      "Puts a light somewhere. Intensity is how bright it is at the edge of its own " +
      "radius, so reach and brightness are one number to tune rather than two to " +
      "reconcile with the distance to whatever it lands on.",
    fields: [
      nameField("id"),
      {
        name: "at",
        kind: "vec3",
        required: true,
        about: "where the light is, in world units",
      },
      {
        name: "colour",
        kind: "colour",
        required: true,
        about: "its colour, each channel 0 to 255",
      },
      {
        name: "radius",
        kind: "number",
        min: 0,
        max: LIGHT_LIMITS.radius,
        required: true,
        about: `how far it reaches, at most ${LIGHT_LIMITS.radius} units`,
      },
      {
        name: "intensity",
        kind: "number",
        min: 0,
        max: LIGHT_LIMITS.intensity,
        required: true,
        about: `how bright, up to ${LIGHT_LIMITS.intensity}`,
      },
    ],
  },

  "light-remove": {
    tag: "light-remove",
    about: "Removes a light by id.",
    fields: [nameField("id")],
  },
  sound: {
    tag: "sound",
    about: "Plays a sound included with this place.",
    fields: [
      {
        name: "name",
        kind: "text",
        max: 240,
        about: "the path of a sound listed by the place manifest",
      },
      nameField("player", false),
      nameField("id", false),
      {
        name: "volume",
        kind: "number",
        min: 0,
        max: 1,
        about: "the playback volume",
      },
      {
        name: "pitch",
        kind: "number",
        min: 0.25,
        max: 4,
        about: "the playback rate",
      },
      {
        name: "loop",
        kind: "boolean",
        about: "whether playback repeats until stopped",
      },
    ],
  },
  "sound-stop": {
    tag: "sound-stop",
    about: "Stops a named sound playback.",
    fields: [nameField("id"), nameField("player", false)],
  },

  beam: {
    tag: "beam",
    about: "Draws a line between world points or place entities.",
    fields: [
      nameField("id"),
      nameField("fromEntity", false),
      { name: "from", kind: "vec3", about: "the world point at the start" },
      nameField("toEntity", false),
      { name: "to", kind: "vec3", about: "the world point at the end" },
      { name: "colour", kind: "colour", about: "r, g and b, 0 to 255" },
      {
        name: "width",
        kind: "number",
        min: 0.02,
        max: 1,
        about: "the beam width",
      },
    ],
  },
  "beam-remove": {
    tag: "beam-remove",
    about: "Removes a beam by id.",
    fields: [nameField("id")],
  },
  particle: {
    tag: "particle",
    about: "Runs a particle emitter at a point or attached to a place entity.",
    fields: [
      nameField("id"),
      nameField("entityId", false),
      {
        name: "x",
        kind: "number",
        about: "the world-space emitter x position",
      },
      {
        name: "y",
        kind: "number",
        about: "the world-space emitter y position",
      },
      {
        name: "z",
        kind: "number",
        about: "the world-space emitter z position",
      },
      {
        name: "kind",
        kind: "enum",
        values: PARTICLE_KINDS,
        about: "the particle effect kind",
      },
      { name: "colour", kind: "colour", about: "r, g and b, 0 to 255" },
      {
        name: "size",
        kind: "number",
        min: 0.02,
        max: 4,
        about: "the base particle size",
      },
      {
        name: "spread",
        kind: "number",
        min: 0,
        max: 32,
        about: "the emitter spread",
      },
      {
        name: "lifeMs",
        kind: "number",
        min: 50,
        max: 30_000,
        about: "the particle lifetime in milliseconds",
      },
      {
        name: "loop",
        kind: "boolean",
        about: "whether the emitter keeps producing particles",
      },
    ],
  },
  "particle-remove": {
    tag: "particle-remove",
    about: "Stops a particle emitter by id.",
    fields: [nameField("id")],
  },

  "medium-add": {
    tag: "medium-add",
    about:
      "A box the player is inside that moves them: a conveyor pushes them, quicksand slows " +
      "them, a current carries them. Where two boxes overlap, the one added first wins.",
    fields: [
      nameField("id"),
      {
        name: "box",
        kind: "box",
        required: true,
        about: `two opposite corners, no more than ${ZONE_LIMITS.size} units apart on any axis`,
      },
      {
        name: "pushVx",
        kind: "number",
        min: -MEDIUM_LIMITS.push,
        max: MEDIUM_LIMITS.push,
        required: true,
        about: `a sideways pull in units per second, up to ${MEDIUM_LIMITS.push}`,
      },
      {
        name: "pushVz",
        kind: "number",
        min: -MEDIUM_LIMITS.push,
        max: MEDIUM_LIMITS.push,
        required: true,
        about: `a forward pull in units per second, up to ${MEDIUM_LIMITS.push}`,
      },
      {
        name: "pushVy",
        kind: "number",
        min: -MEDIUM_LIMITS.push,
        max: MEDIUM_LIMITS.push,
        about:
          "upward pull, positive is up. Left out, the field does not touch falling at all.",
      },
      {
        name: "speedScale",
        kind: "number",
        min: 0,
        max: MEDIUM_LIMITS.speedScale,
        required: true,
        about: `what walking speed becomes, up to ${MEDIUM_LIMITS.speedScale}; 0 is quicksand`,
      },
      {
        name: "sink",
        kind: "number",
        min: 0,
        max: MEDIUM_LIMITS.push,
        about: `the fastest this field lets a player fall, up to ${MEDIUM_LIMITS.push}; 0 does not hold them down`,
      },
    ],
  },

  "medium-remove": {
    tag: "medium-remove",
    about: "Removes a medium by id.",
    fields: [nameField("id")],
  },

  "clock-set": {
    tag: "clock-set",
    about:
      "Jumps the clock to an elapsed-seconds mark. The cycle is 1,200 seconds.",
    fields: [
      {
        name: "seconds",
        kind: "number",
        min: 0,
        max: 1_200,
        required: true,
        about: "seconds into the cycle",
      },
    ],
  },

  "clock-speed": {
    tag: "clock-speed",
    about: "Scales how fast the cycle runs. Zero stops time.",
    fields: [
      {
        name: "multiplier",
        kind: "multiplier",
        max: MAX_CLOCK_MULTIPLIER,
        required: true,
        about: "0 stops the clock; 1 is real time",
      },
    ],
  },

  "player-place": {
    tag: "player-place",
    about: "Puts a player somewhere, facing a direction.",
    fields: [
      playerField(),
      { name: "at", kind: "vec3", required: true, about: "where to put them" },
      { name: "yaw", kind: "yaw", about: "facing, in radians" },
    ],
  },

  "player-speed": {
    tag: "player-speed",
    about: "Overrides how fast a player walks.",
    fields: [
      playerField(),
      {
        name: "multiplier",
        kind: "multiplier",
        required: true,
        about: "0 to 10, on top of the player's own speed",
      },
    ],
  },

  "player-jump": {
    tag: "player-jump",
    about: "Overrides how high a player jumps.",
    fields: [
      playerField(),
      {
        name: "multiplier",
        kind: "multiplier",
        required: true,
        about: "0 to 10, on top of the player's own jump",
      },
    ],
  },

  "player-fly": {
    tag: "player-fly",
    about:
      "Turns flight on or off. Flying discards the fall, the way the console's " +
      "`/player:fly` does, so a player is not dropped when it is switched on.",
    fields: [
      playerField(),
      {
        name: "on",
        kind: "boolean",
        required: true,
        about: "true to fly, false to fall",
      },
    ],
  },

  "camera-look": {
    tag: "camera-look",
    about: "Points the camera at a place in the world.",
    fields: [
      { name: "at", kind: "vec3", required: true, about: "what to look at" },
      {
        name: "fov",
        kind: "number",
        min: 1,
        max: 179,
        about: "field of view in degrees, if it should change",
      },
    ],
  },

  "camera-clear": {
    tag: "camera-clear",
    about: "Gives the camera back to the player.",
    fields: [],
  },

  "camera-add": {
    tag: "camera-add",
    about:
      "Places a virtual camera looking at a point. Nothing looks through it until something " +
      "watches it or a screen shows it, so a place can declare one per room and pay only for " +
      "the ones being drawn.",
    fields: [
      nameField("id"),
      {
        name: "at",
        kind: "vec3",
        required: true,
        about: "where the camera is",
      },
      {
        name: "target",
        kind: "vec3",
        required: true,
        about: "the point it looks at",
      },
      {
        name: "fov",
        kind: "number",
        min: CAMERA_LIMITS.minFov,
        max: CAMERA_LIMITS.maxFov,
        about: `field of view in degrees, ${CAMERA_LIMITS.minFov} to ${CAMERA_LIMITS.maxFov}; omitted uses the player's`,
      },
    ],
  },

  "camera-move": {
    tag: "camera-move",
    about:
      "Moves a virtual camera. Any field left out keeps the value it had, so panning a " +
      "camera is one field rather than a full definition repeated.",
    fields: [
      nameField("id"),
      { name: "at", kind: "vec3", about: "its new position" },
      { name: "target", kind: "vec3", about: "its new look-at point" },
      {
        name: "fov",
        kind: "number",
        min: CAMERA_LIMITS.minFov,
        max: CAMERA_LIMITS.maxFov,
        about: `a new field of view, ${CAMERA_LIMITS.minFov} to ${CAMERA_LIMITS.maxFov}`,
      },
    ],
  },

  "camera-remove": {
    tag: "camera-remove",
    about:
      "Removes a virtual camera by id, and anything that was showing it. A screen or HUD " +
      "image whose camera is gone has no picture and no way to get one, so it goes too.",
    fields: [nameField("id")],
  },

  "camera-watch": {
    tag: "camera-watch",
    about:
      "Puts the player's own view at a virtual camera until `clearCamera` gives it back. " +
      "This player only: two peers watching the same camera are two cameras, not one.",
    fields: [nameField("id")],
  },

  "photo-take": {
    tag: "photo-take",
    about:
      "Renders one frame and keeps it under an id the script chose. The pixels arrive a " +
      "frame or two later; showing the id before then shows nothing. The picture is of the " +
      "world, so it never contains the crosshair, a dialog or the HUD.",
    fields: [
      nameField("id"),
      nameField(
        "camera",
        false,
        "which virtual camera to take it from; omitted means the player's own view",
      ),
      {
        name: "width",
        kind: "count",
        min: PHOTO_LIMITS.minSize,
        max: PHOTO_LIMITS.maxSize,
        about: `how wide in pixels, ${PHOTO_LIMITS.minSize} to ${PHOTO_LIMITS.maxSize}; omitted is 1280`,
      },
      {
        name: "height",
        kind: "count",
        min: PHOTO_LIMITS.minSize,
        max: PHOTO_LIMITS.maxSize,
        about: `how tall in pixels, ${PHOTO_LIMITS.minSize} to ${PHOTO_LIMITS.maxSize}; omitted is 720`,
      },
    ],
  },

  "photo-remove": {
    tag: "photo-remove",
    about:
      "Forgets a photo by id, freeing its pixels, and removes anything that was showing it.",
    fields: [nameField("id")],
  },

  "screen-add": {
    tag: "screen-add",
    about:
      "Puts a screen in the world showing a camera or a photo. Its resolution follows its " +
      "size on screen rather than being chosen, and only the screens nearest the player are " +
      "redrawn in a frame.",
    fields: [
      nameField("id"),
      {
        name: "source",
        kind: "image-source",
        required: true,
        about: "what it shows: {camera} for a live feed, {photo} for a still",
      },
      {
        name: "at",
        kind: "vec3",
        required: true,
        about: "the centre of the screen, in world units",
      },
      {
        name: "yaw",
        kind: "yaw",
        required: true,
        about: "which way it faces, in radians",
      },
      {
        name: "width",
        kind: "number",
        min: SCREEN_LIMITS.minSize,
        max: SCREEN_LIMITS.maxSize,
        required: true,
        about: `how wide, ${SCREEN_LIMITS.minSize} to ${SCREEN_LIMITS.maxSize} world units`,
      },
      {
        name: "height",
        kind: "number",
        min: SCREEN_LIMITS.minSize,
        max: SCREEN_LIMITS.maxSize,
        required: true,
        about: `how tall, ${SCREEN_LIMITS.minSize} to ${SCREEN_LIMITS.maxSize} world units`,
      },
    ],
  },

  "screen-move": {
    tag: "screen-move",
    about:
      "Moves or resizes a screen, or changes what it shows. Any field left out keeps its " +
      "value.",
    fields: [
      nameField("id"),
      {
        name: "source",
        kind: "image-source",
        about: "what it shows from now on",
      },
      { name: "at", kind: "vec3", about: "its new centre" },
      { name: "yaw", kind: "yaw", about: "its new facing" },
      {
        name: "width",
        kind: "number",
        min: SCREEN_LIMITS.minSize,
        max: SCREEN_LIMITS.maxSize,
        about: "its new width",
      },
      {
        name: "height",
        kind: "number",
        min: SCREEN_LIMITS.minSize,
        max: SCREEN_LIMITS.maxSize,
        about: "its new height",
      },
    ],
  },

  "screen-remove": {
    tag: "screen-remove",
    about: "Removes a screen by id.",
    fields: [nameField("id")],
  },

  "image-show": {
    tag: "image-show",
    about:
      "Shows a camera or a photo on this player's screen, in a corner. This player only: a " +
      "HUD is what one person sees, not something the world has in it.",
    fields: [
      nameField("id"),
      {
        name: "source",
        kind: "image-source",
        required: true,
        about: "what it shows",
      },
      {
        name: "corner",
        kind: "enum",
        values: HUD_CORNERS,
        about: `which corner, one of ${HUD_CORNERS.join(", ")}; omitted is top-right`,
      },
      {
        name: "width",
        kind: "count",
        min: HUD_LIMITS.minSize,
        max: HUD_LIMITS.maxSize,
        required: true,
        about: `how wide in CSS pixels, ${HUD_LIMITS.minSize} to ${HUD_LIMITS.maxSize}`,
      },
      {
        name: "height",
        kind: "count",
        min: HUD_LIMITS.minSize,
        max: HUD_LIMITS.maxSize,
        required: true,
        about: `how tall in CSS pixels, ${HUD_LIMITS.minSize} to ${HUD_LIMITS.maxSize}`,
      },
    ],
  },

  "image-hide": {
    tag: "image-hide",
    about: "Takes a HUD image away by id.",
    fields: [nameField("id")],
  },

  "hud-meter": {
    tag: "hud-meter",
    about: "Creates or updates a labelled value bar on the player's HUD.",
    fields: [
      nameField("id"),
      { name: "label", kind: "text", required: true, about: "meter label" },
      {
        name: "value",
        kind: "number",
        min: 0,
        required: true,
        about: "current value",
      },
      {
        name: "max",
        kind: "number",
        min: 0.000001,
        required: true,
        about: "full value",
      },
    ],
  },

  "hud-meter-remove": {
    tag: "hud-meter-remove",
    about: "Removes a HUD meter by id.",
    fields: [nameField("id")],
  },

  "hud-label": {
    tag: "hud-label",
    about: "Creates or updates a line of text on the player's HUD.",
    fields: [
      nameField("id"),
      { name: "text", kind: "text", required: true, about: "label text" },
    ],
  },

  "hud-label-remove": {
    tag: "hud-label-remove",
    about: "Removes a HUD label by id.",
    fields: [nameField("id")],
  },

  "hud-panel": {
    tag: "hud-panel",
    about:
      "Creates or updates a world-space text and progress panel, optionally attached to an entity.",
    fields: [
      nameField("id"),
      nameField(
        "entityId",
        false,
        "an entity to attach to; omitted for a free panel",
      ),
      {
        name: "position",
        kind: "vec3",
        required: true,
        about: "world position, or local offset when attached",
      },
      {
        name: "yaw",
        kind: "yaw",
        about: "world turn, or local turn when attached",
      },
      {
        name: "pitch",
        kind: "yaw",
        about: "tilt from upright; zero is upright, a quarter turn is face-up",
      },
      {
        name: "width",
        kind: "number",
        min: SCREEN_LIMITS.minSize,
        max: SCREEN_LIMITS.maxSize,
        required: true,
        about: "panel width in world units",
      },
      {
        name: "height",
        kind: "number",
        min: SCREEN_LIMITS.minSize,
        max: SCREEN_LIMITS.maxSize,
        required: true,
        about: "panel height in world units",
      },
      {
        name: "label",
        kind: "text",
        max: MAX_HUD_PANEL_LABEL,
        required: true,
        about: `panel label, at most ${MAX_HUD_PANEL_LABEL} characters`,
      },
      {
        name: "value",
        kind: "number",
        min: 0,
        max: MAX_HUD_PANEL_VALUE,
        required: true,
        about: "current progress",
      },
      {
        name: "max",
        kind: "number",
        min: 0.000001,
        max: MAX_HUD_PANEL_VALUE,
        required: true,
        about: "full progress value",
      },
    ],
  },

  "hud-panel-remove": {
    tag: "hud-panel-remove",
    about: "Removes a world-space HUD panel by id.",
    fields: [nameField("id")],
  },

  log: {
    tag: "log",
    about: "Writes a line to the console scrollback.",
    fields: [
      {
        name: "text",
        kind: "text",
        required: true,
        about: "the line to write",
      },
    ],
  },

  toast: {
    tag: "toast",
    about: "Shows a line of text on a player's screen.",
    fields: [
      playerField(),
      {
        name: "text",
        kind: "text",
        required: true,
        about: "the line to show them",
      },
    ],
  },

  timer: {
    tag: "timer",
    about:
      "Schedules a `timer` event after a delay. The id is the script's, and timers fire " +
      "in sorted id order so two peers agree on which came first.",
    fields: [nameField("id"), afterMsField()],
  },

  /**
   * Puts something in the player's hands, or empties them.
   *
   * **The only way a place says what is held**, and `Game` reads it back to decide whether a
   * crosshair on a character is a conversation or a use. Empty hands is an **absent** `item`,
   * which is the rule every other name in this vocabulary follows and the one `entity-used`
   * quotes: a second way to say "nothing" would be a second answer for the same state.
   *
   * **It is an effect rather than a field on `entity-used` being filled in by the host** because
   * what a player is holding is the place's own bookkeeping — the same thing that decides what
   * a `prop-add` is solid or how big it is — and a host that knew it would be a host that could
   * be wrong about it.
   */
  /**
   * Declares an item, which is what makes it possible to hand one out.
   *
   * **A declaration and not a definition: nothing about the item is set here**, because there is
   * nothing to set — an item in this engine is a name and a count. What it buys is the refusal
   * that matters, and that is the whole reason this tag exists: **`item-give` of a name the
   * place has not declared is refused.** In the shop this was built for, the difference between
   * "the player has a cola" and "the player has a cloa" is the entire puzzle, and a typo that
   * quietly created a junk item would stay invisible until the player could not buy anything
   * with it.
   *
   * **Declaring the same item twice is not an error**, so a place that declares from a loop
   * reloading it is not a failure.
   */
  /**
   * Says a line, attributed to somebody.
   *
   * **A name and not just text, because a line with no speaker is a line nobody acts on.** The
   * name is what the panel draws above the text and what makes "Dad: go to bed. Now." different
   * from the same words said by a vending machine — which is the whole difference between a
   * character and a piece of scenery that happens to talk.
   *
   * **The panel fades it, and the place does not decide when.** A narration is a thing that has
   * just been said; leaving its lifetime to the script would mean a place whose narration never
   * went away was one bug away from covering the crosshair for the rest of the session.
   */
  narrate: {
    tag: "narrate",
    about:
      "Says a line, with a name to attribute it to. It fades on its own after a few " +
      "seconds; a place does not decide when.",
    fields: [
      nameField("who", true, "who is speaking"),
      {
        name: "text",
        kind: "text",
        max: MAX_NARRATION,
        required: true,
        about: `what they say, at most ${MAX_NARRATION} characters`,
      },
    ],
  },

  /**
   * As a question and offers answers to click.
   *
   * **One dialog at a time, and opening a second replaces the first.** A place that opened a
   * dialog on top of a dialog would leave the player looking at one and unable to reach the other,
   * and the only way out would be whichever one the place happened to remember to close.
   *
   * **The options are text rather than numbers**, because a place author writing
   * `["Buy it. ($20)", "Not right now."]` can read it and a place author writing `[0, 1]` cannot.
   * The index is what comes back on `npc-choose`, and it counts from zero.
   */
  dialog: {
    tag: "dialog",
    about:
      "As the player a question with answers to click, and takes the pointer lock " +
      "while it is open. Opening a second dialog replaces the first.",
    fields: [
      nameField("entityId", true, "who is asking"),
      {
        name: "prompt",
        kind: "text",
        max: MAX_DIALOG_PROMPT,
        required: true,
        about: `the question, at most ${MAX_DIALOG_PROMPT} characters`,
      },
      {
        name: "options",
        kind: "text-list",
        max: MAX_OPTION_LABEL,
        maxCount: MAX_DIALOG_OPTIONS,
        required: true,
        about: `up to ${MAX_DIALOG_OPTIONS} answers, each at most ${MAX_OPTION_LABEL} characters`,
      },
    ],
  },

  "dialog-close": {
    tag: "dialog-close",
    about:
      "Closes the dialog. A no-op when there is none, so a place can close on the way " +
      "out of a conversation without having to know whether one was open.",
    fields: [],
  },

  /**
   * Ends the place, with a title and a card.
   *
   * **There is no `ending-cancel`.** An ending is a statement about the run that just finished,
   * and a place that could take it back would be a place whose end could be undone — which is
   * the one thing an ending is for. The panel's only way out is to play again.
   */
  ending: {
    tag: "ending",
    about:
      "Ends the place with a title and a card. There is no way to take it back, " +
      "which is what makes it an ending.",
    fields: [
      {
        name: "title",
        kind: "text",
        max: MAX_ENDING_TITLE,
        required: true,
        about: `what to call it, at most ${MAX_ENDING_TITLE} characters`,
      },
      {
        name: "text",
        kind: "text",
        max: MAX_ENDING_TEXT,
        required: true,
        about: `what to say about it, at most ${MAX_ENDING_TEXT} characters`,
      },
    ],
  },

  "item-define": {
    tag: "item-define",
    about:
      "Declares an item, so the place can hand it out. Declaring the same item again " +
      "changes nothing and is not an error.",
    fields: [
      nameField("item", true, "the name the rest of the place will use for it"),
    ],
  },

  /**
   * Puts items in the player's hands' inventory.
   *
   * **A refusal when the item was never declared**, which is the whole value of declaring it
   * first and the reason this is not a free-for-all. The count is capped and a count that would
   * carry past the cap is refused rather than clamped, so a place multiplying its way to a
   * million learns that it has.
   */
  "item-give": {
    tag: "item-give",
    about:
      "Puts items in what the player is carrying. The item must have been declared " +
      "with `item-define`.",
    fields: [
      nameField("item"),
      {
        name: "count",
        kind: "count",
        about: `how many; at most ${MAX_ITEM_COUNT}`,
      },
    ],
  },

  /**
   * Takes items out of what the player is carrying.
   *
   * **Best-effort, and never refused** — removing something the player does not have is an
   * ordinary state rather than a failure, and a script that treated it as one would crash on the
   * ordinary path. A held item whose count reaches zero is dropped from the hands, because a hand
   * holding something the inventory says is gone is a hand the crosshair reads as occupied.
   */
  "item-take": {
    tag: "item-take",
    about:
      "Takes items out, up to the count asked for, and takes whatever is there if " +
      "that is fewer. A held item that runs out is dropped.",
    fields: [
      nameField("item"),
      {
        name: "count",
        kind: "count",
        about: `the most to take; at most ${MAX_ITEM_COUNT}`,
      },
    ],
  },

  "item-hold": {
    tag: "item-hold",
    about:
      "Puts an item in the player's hands. Omit it and the hands are empty, which is " +
      "what makes a crosshair on a character a conversation rather than a use.",
    fields: [
      {
        name: "item",
        kind: "name",
        about: `what to hold, at most ${MAX_NAME_LENGTH} characters; omitted means empty hands`,
      },
    ],
  },

  "data-set": {
    tag: "data-set",
    about: "Writes a value the place can read on a later visit.",
    fields: [
      {
        name: "scope",
        kind: "enum",
        values: ["global", "player"],
        required: true,
        about: "whose it is; there are no accounts yet, so not `account`",
      },
      playerField(),
      {
        name: "key",
        kind: "name",
        required: true,
        // **Stated, not inherited.** The `name` kind defaults to `MAX_NAME_LENGTH`, and this
        // field is not that: a stored key is not a shape's id, it is a map key on data a
        // place holds, and it is bounded by `MAX_DATA_KEY`. Reading the default would make
        // the two numbers drift the moment either one moved, and this field's own `about`
        // would go on saying one thing while it did another.
        max: DATA_LIMITS.key,
        about: `what to call it, at most ${DATA_LIMITS.key} characters`,
      },
      {
        name: "value",
        kind: "text",
        required: true,
        about: `the text to store, at most ${DATA_LIMITS.value} characters`,
      },
    ],
  },

  "data-delete": {
    tag: "data-delete",
    about: "Removes a stored value.",
    fields: [
      {
        name: "scope",
        kind: "enum",
        values: ["global", "player"],
        required: true,
        about: "whose it is",
      },
      playerField(),
      {
        name: "key",
        kind: "name",
        required: true,
        // **Stated, not inherited.** The `name` kind defaults to `MAX_NAME_LENGTH`, and this
        // field is not that: a stored key is not a shape's id, it is a map key on data a
        // place holds, and it is bounded by `MAX_DATA_KEY`. Reading the default would make
        // the two numbers drift the moment either one moved, and this field's own `about`
        // would go on saying one thing while it did another.
        max: DATA_LIMITS.key,
        about: `what to call it, at most ${DATA_LIMITS.key} characters`,
      },
    ],
  },
};

/**
 * Whether `tag` is one this build offers.
 *
 * A `Set` rather than `EFFECT_TAGS.includes`, because this is called once per effect per
 * step and the array is nineteen entries deep. The set is built from the array, so adding
 * a tag to `EFFECTS` is enough.
 */
const KNOWN_TAGS = new Set<string>(EFFECT_TAGS);

/** Every tag, for a caller that wants to enumerate — a completion list, a document. */
export const effectTags = (): readonly EffectTag[] => EFFECT_TAGS;

/** The fields a tag's payload is checked against, or undefined for an unknown tag. */
export const fieldsFor = (tag: string): readonly FieldRule[] | undefined =>
  KNOWN_TAGS.has(tag) ? EFFECTS[tag as EffectTag].fields : undefined;

/** What went wrong with a refused effect, for a log line somebody can act on. */
export interface EffectRefusal {
  readonly tag: string;
  readonly reason: string;
}

/**
 * Checks a payload against a tag.
 *
 * The whole trust boundary, in one function. **Returns a `ParsedEffect` or `null`, never a
 * partial one** — and the second is the part that matters. A payload that is nine-tenths
 * valid is refused, because applying the nine tenths puts a shape somewhere its author did
 * not ask for and leaves no record that anything was wrong.
 *
 * `tag` is compared against the table rather than looked up, so a tag from a future build
 * is refused by an old one — which is what makes the wire format safe to extend.
 */
/**
 * The result of checking one effect: it was good, or here is why it was not.
 *
 * **A union rather than a value-or-null, and the reason is a log line.** A host told only
 * "no" can say "a peer sent an effect this build refused", which is a fact nobody can act on.
 * Told the reason, it can say which field and what was wrong with it — which is a bug report.
 * `parseEffect` below is this function with the reason thrown away, for the callers that
 * genuinely do not care.
 */
export type InspectedEffect =
  { readonly effect: ParsedEffect } | { readonly refusal: EffectRefusal };

/**
 * Checks a payload against a tag, and says what it found.
 *
 * The whole trust boundary, in one function. **A payload that is nine-tenths valid is refused
 * whole**, because applying the nine tenths puts a shape somewhere its author did not ask for
 * and leaves no record that anything was wrong. There is no partial result and no way to ask
 * for one.
 *
 * `tag` is compared against the table rather than looked up, so a tag from a future build is
 * refused by an old one — which is what makes the wire format safe to extend, and which is
 * also why an unknown tag is a *refusal with a reason* rather than a silent null.
 */
export const inspectEffect = (
  tag: unknown,
  payload: unknown,
): InspectedEffect => {
  if (typeof tag !== "string") {
    return {
      refusal: { tag: `${typeof tag}`, reason: "the tag is not a string" },
    };
  }
  const fields = fieldsFor(tag);
  if (fields === undefined) {
    return { refusal: { tag, reason: "is not an effect this build knows" } };
  }

  const refusal = checkPayload(fields, payload);
  if (refusal !== null) {
    return {
      refusal: {
        tag,
        reason:
          refusal.field === ""
            ? refusal.why
            : `${refusal.field} ${refusal.why}`,
      },
    };
  }

  // The field table checks individual values. These placement modes are relations
  // between fields, so enforce them once after those checks have passed.
  if (
    payload !== null &&
    typeof payload === "object" &&
    !Array.isArray(payload)
  ) {
    const values = payload as Record<string, unknown>;
    if (tag === "sound" && values.name === "") {
      return { refusal: { tag, reason: "name is empty" } };
    }
    if (tag === "sound" && values.loop === true && values.id === undefined) {
      return { refusal: { tag, reason: "id is required for a looping sound" } };
    }
    if (
      tag === "beam" &&
      ((values.fromEntity === undefined) === (values.from === undefined) ||
        (values.toEntity === undefined) === (values.to === undefined))
    ) {
      return {
        refusal: {
          tag,
          reason:
            "each beam endpoint needs exactly one of its entity or point fields",
        },
      };
    }
    if (
      tag === "particle" &&
      values.entityId === undefined &&
      (values.x === undefined || values.z === undefined)
    ) {
      return {
        refusal: { tag, reason: "x and z are required without entityId" },
      };
    }
  }

  // The assertion, and what makes it honest: `EFFECTS[tag].fields` is the *definition* of each
  // payload, `checkPayload` is the checker for that definition, and this line runs only once
  // that checker has passed. There is no second list of required fields that could fall out of
  // step with the first — that is the whole reason the vocabulary is a table rather than a
  // `switch`.
  return { effect: { tag, payload } as ParsedEffect };
};

/**
 * The same, keeping only the good ones. See `inspectEffect` for why a host should not use this.
 */
export const parseEffect = (
  tag: unknown,
  payload: unknown,
): ParsedEffect | null => {
  const inspected = inspectEffect(tag, payload);
  return "effect" in inspected ? inspected.effect : null;
};

/**
 * The same, from the JSON text a payload actually arrives as.
 *
 * **A separate function because `JSON.parse` can throw**, and because a host should not
 * have to wrap every call in a `try` to be safe from a peer's bytes. A truncated payload —
 * which is what a connection cut mid-message looks like — is refused here rather than
 * thrown, because refusing it is exactly right.
 */
export const parseEffectJson = (
  tag: unknown,
  json: unknown,
): ParsedEffect | null => {
  if (typeof json !== "string") return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    return null;
  }
  return parseEffect(tag, parsed);
};

/** A tag and a payload that has been checked. The only shape a host will act on. */
export type ParsedEffect =
  | { readonly tag: "shape-add"; readonly payload: ShapeAdd }
  | { readonly tag: "shape-remove"; readonly payload: PlaceById }
  | { readonly tag: "place-remove"; readonly payload: PlaceOnly }
  | { readonly tag: "place-clear"; readonly payload: PlaceOnly }
  | { readonly tag: "zone-add"; readonly payload: ZoneAdd }
  | { readonly tag: "zone-remove"; readonly payload: IdOnly }
  | { readonly tag: "entity-add"; readonly payload: EntityAdd }
  | { readonly tag: "entity-remove"; readonly payload: IdOnly }
  | { readonly tag: "entity-move"; readonly payload: EntityMove }
  | { readonly tag: "entity-orient"; readonly payload: EntityOrient }
  | {
      readonly tag: "entity-use-duration";
      readonly payload: IdOnly & { readonly seconds: number };
    }
  | { readonly tag: "light-add"; readonly payload: LightAdd }
  | { readonly tag: "light-remove"; readonly payload: IdOnly }
  | { readonly tag: "sound"; readonly payload: SoundEffect }
  | { readonly tag: "sound-stop"; readonly payload: SoundStopEffect }
  | { readonly tag: "beam"; readonly payload: BeamEffect }
  | { readonly tag: "beam-remove"; readonly payload: IdOnly }
  | { readonly tag: "particle"; readonly payload: ParticleEffect }
  | { readonly tag: "particle-remove"; readonly payload: IdOnly }
  | { readonly tag: "medium-add"; readonly payload: MediumAdd }
  | { readonly tag: "medium-remove"; readonly payload: IdOnly }
  | { readonly tag: "clock-set"; readonly payload: ClockSet }
  | { readonly tag: "clock-speed"; readonly payload: ClockSpeed }
  | { readonly tag: "player-place"; readonly payload: PlayerPlace }
  | { readonly tag: "player-speed"; readonly payload: PlayerSpeed }
  | { readonly tag: "player-jump"; readonly payload: PlayerSpeed }
  | { readonly tag: "player-fly"; readonly payload: PlayerFly }
  | { readonly tag: "camera-look"; readonly payload: CameraLook }
  | { readonly tag: "camera-clear"; readonly payload: EmptyPayload }
  | { readonly tag: "camera-add"; readonly payload: CameraAdd }
  | { readonly tag: "camera-move"; readonly payload: CameraMove }
  | { readonly tag: "camera-remove"; readonly payload: IdOnly }
  | { readonly tag: "camera-watch"; readonly payload: IdOnly }
  | { readonly tag: "photo-take"; readonly payload: PhotoTake }
  | { readonly tag: "photo-remove"; readonly payload: IdOnly }
  | { readonly tag: "screen-add"; readonly payload: ScreenAdd }
  | { readonly tag: "screen-move"; readonly payload: ScreenMove }
  | { readonly tag: "screen-remove"; readonly payload: IdOnly }
  | { readonly tag: "image-show"; readonly payload: ImageShow }
  | { readonly tag: "image-hide"; readonly payload: IdOnly }
  | { readonly tag: "hud-meter"; readonly payload: HudMeterEffect }
  | { readonly tag: "hud-meter-remove"; readonly payload: IdOnly }
  | { readonly tag: "hud-label"; readonly payload: HudLabelEffect }
  | { readonly tag: "hud-label-remove"; readonly payload: IdOnly }
  | { readonly tag: "hud-panel"; readonly payload: HudPanelEffect }
  | { readonly tag: "hud-panel-remove"; readonly payload: IdOnly }
  | { readonly tag: "log"; readonly payload: Text }
  | { readonly tag: "toast"; readonly payload: Toast }
  | { readonly tag: "timer"; readonly payload: Timer }
  | { readonly tag: "narrate"; readonly payload: Narration }
  | { readonly tag: "dialog"; readonly payload: DialogOpen }
  | { readonly tag: "dialog-close"; readonly payload: EmptyPayload }
  | { readonly tag: "ending"; readonly payload: Ending }
  | { readonly tag: "item-define"; readonly payload: IdOnly }
  | { readonly tag: "item-give"; readonly payload: ItemCount }
  | { readonly tag: "item-take"; readonly payload: ItemCount }
  | { readonly tag: "item-hold"; readonly payload: ItemHold }
  | { readonly tag: "data-set"; readonly payload: DataSet }
  | { readonly tag: "data-delete"; readonly payload: DataDelete };

/** A payload with nothing in it, which is still checked rather than assumed. */
export type EmptyPayload = Record<string, never>;

/**
 * `entity-add`.
 *
 * **`kind` is a string and not a union on purpose**, because the host reads it and the guest
 * library never writes the other one — `createProp` sends `"prop"` and `createNpc` sends
 * `"npc"`, and the pair of them is where the distinction is enforceable. Typing it here as a
 * union would be a promise the wire does not keep.
 */
export interface EntityAdd {
  readonly id: string;
  readonly model: string;
  readonly kind: string;
  readonly at: readonly [number, number, number];
  readonly yaw?: number;
  /**
   * The general form, and mutually exclusive with `yaw`.
   *
   * **A unit quaternion rather than three angles**, because a layout that walks and turns needs
   * only a yaw and a layout that lays a patient down needs more. The guest library builds this
   * from `pitch`/`roll` when a script says so; the wire carries one rotation, not two.
   */
  readonly orientation?: readonly [number, number, number, number];
  readonly scale?: number;
  readonly solid?: boolean;
  readonly name?: string;
}

/**
 * `entity-move`.
 *
 * **`yaw` is optional and means "keep the turn it had"**, which is why a move is not two
 * required fields. A character walking across a room does not have a heading to supply every
 * step.
 */
export interface EntityMove {
  readonly id: string;
  readonly at: readonly [number, number, number];
  readonly yaw?: number;
}

/**
 * `entity-orient`.
 *
 * **A turn without a position**, which is the difference between this and `entity-move`. A
 * script that has just walked a character to a bed and now lays it down has not moved it.
 */
export interface EntityOrient {
  readonly id: string;
  readonly orientation: readonly [number, number, number, number];
}

/**
 * `item-hold`.
 *
 * **`item` is optional and its absence means empty hands**, which is the whole rule. There is
 * deliberately no way to say "holding the empty string": a name is a non-empty string everywhere
 * in this vocabulary, and a second way to say nothing would be a second answer for one state.
 */
/**
 * `item-give`, `item-take`.
 *
 * **`count` is optional and its absence means one**, because a place that wanted a count would
 * say a count and a place that did not was asking for the ordinary case. Zero is legal and means
 * nothing: a `give` of none and a `take` of none are both no-ops a script can reach without a
 * branch.
 */
export interface Narration {
  readonly who: string;
  readonly text: string;
}

/**
 * `dialog`.
 *
 * **`options` is a list of strings on the wire and a tuple in the type**, because JSON has no
 * tuple and a place author writing `["Buy it.", "No."]` should not have to cast. The host checks
 * the length itself rather than trusting a rule about "a list of at most eight", which is the one
 * shape the field table cannot express.
 */
export interface DialogOpen {
  readonly entityId: string;
  readonly prompt: string;
  readonly options: readonly string[];
}

export interface Ending {
  readonly title: string;
  readonly text: string;
}

export interface ItemCount {
  readonly item: string;
  readonly count?: number;
}

export interface ItemHold {
  readonly item?: string;
}

/** `place-remove`, `place-clear`. */
export interface PlaceOnly {
  readonly place: string;
}
/** `shape-remove`, `zone-remove`. */
export interface PlaceById {
  readonly place: string;
  readonly id: string;
}
/** `zone-remove`, on its own. */
export interface IdOnly {
  readonly id: string;
}
/** A request to play one named sound. */
export interface SoundEffect {
  readonly name: string;
  readonly player?: string;
  readonly id?: string;
  readonly volume?: number;
  readonly pitch?: number;
  readonly loop?: boolean;
}
/** A request to stop one named playback. */
export interface SoundStopEffect extends IdOnly {
  readonly player?: string;
}
/** A beam effect, with endpoints resolved against the host's entity set. */
export interface BeamEffect extends IdOnly {
  readonly fromEntity?: string;
  readonly from?: readonly [number, number, number];
  readonly toEntity?: string;
  readonly to?: readonly [number, number, number];
  readonly colour?: {
    readonly r: number;
    readonly g: number;
    readonly b: number;
  };
  readonly width?: number;
}
/** A particle effect in the shared Voxelscape-compatible wire shape. */
export interface ParticleEffect extends IdOnly {
  readonly entityId?: string;
  readonly x?: number;
  readonly y?: number;
  readonly z?: number;
  readonly kind?: (typeof PARTICLE_KINDS)[number];
  readonly colour?: {
    readonly r: number;
    readonly g: number;
    readonly b: number;
  };
  readonly size?: number;
  readonly spread?: number;
  readonly lifeMs?: number;
  readonly loop?: boolean;
}
/** `shape-add`. */
export interface ShapeAdd {
  readonly place: string;
  readonly id: string;
  readonly at: readonly [number, number, number];
  readonly shape: unknown;
  readonly combine: unknown;
  readonly softness?: number;
  readonly orientation?: readonly [number, number, number, number];
  readonly colour?: {
    readonly r: number;
    readonly g: number;
    readonly b: number;
  };
  /**
   * The procedural material, by name.
   *
   * **A string here and an integer on the wire**, and the host is where the two meet: the field
   * table refuses a name that is not one of `MATERIAL_NAMES`, and `apply` turns the one it got
   * into the id the mesher writes into a vertex. A script that never names a material gets zero,
   * which means the plain vertex colour and nothing else.
   */
  readonly material?: string;
}
/**
 * `light-add`.
 *
 * **Intensity means "bright at the edge of my own radius"**, and that is worth saying in the type
 * as well as in the rule: it is the one field whose units are not their name. A caller who reads
 * `intensity: 1` as "one unit of candela" would get a light a hundred times too dim and no
 * explanation. The reasoning is in `render/point-lights.ts`.
 */
export interface LightAdd {
  readonly id: string;
  readonly at: readonly [number, number, number];
  /** Each channel 0 to 255, as everywhere else a place speaks of colour. */
  readonly colour: {
    readonly r: number;
    readonly g: number;
    readonly b: number;
  };
  readonly radius: number;
  readonly intensity: number;
}

/**
 * `medium-add`.
 *
 * **`pushVy` and `sink` are absent rather than null**, and a field that omits both is one that
 * does not touch falling. Making them null-on-the-wire would mean every payload has to spell out
 * "none" for two of its six fields, and a field's job is to say what it does.
 */
export interface MediumAdd {
  readonly id: string;
  readonly box: readonly [
    readonly [number, number, number],
    readonly [number, number, number],
  ];
  readonly pushVx: number;
  readonly pushVz: number;
  readonly pushVy?: number;
  readonly speedScale: number;
  readonly sink?: number;
}

/** `zone-add`. */
export interface ZoneAdd {
  readonly id: string;
  readonly label?: string;
  readonly box: readonly [
    readonly [number, number, number],
    readonly [number, number, number],
  ];
}
/** `clock-set`. */
export interface ClockSet {
  readonly seconds: number;
}
/** `clock-speed`. */
export interface ClockSpeed {
  readonly multiplier: number;
}
/** `player-place`. */
export interface PlayerPlace {
  readonly player?: string;
  readonly at: readonly [number, number, number];
  readonly yaw?: number;
}
/** `player-speed`, `player-jump`. */
export interface PlayerSpeed {
  readonly player?: string;
  readonly multiplier: number;
}
/** `player-fly`. */
export interface PlayerFly {
  readonly player?: string;
  readonly on: boolean;
}
/** `camera-look`. */
export interface CameraLook {
  readonly at: readonly [number, number, number];
  readonly fov?: number;
}

/** `camera-add`. */
export interface CameraAdd {
  readonly id: string;
  readonly at: readonly [number, number, number];
  readonly target: readonly [number, number, number];
  readonly fov?: number;
}

/** `camera-move`. Every field but the id is optional, and one that is absent is unchanged. */
export interface CameraMove {
  readonly id: string;
  readonly at?: readonly [number, number, number];
  readonly target?: readonly [number, number, number];
  readonly fov?: number;
}

/**
 * What a screen or a HUD image shows: a camera, or a photo.
 *
 * **A union of two one-key objects, which is what the `image-source` kind checks.** Written as a
 * union rather than two optional fields so a reader of the type cannot construct the shape the
 * checker refuses.
 */
export type ImageSourcePayload =
  { readonly camera: string } | { readonly photo: string };

/** `photo-take`. The camera is absent when the picture is of the player's own view. */
export interface PhotoTake {
  readonly id: string;
  readonly camera?: string;
  readonly width?: number;
  readonly height?: number;
}

/** `screen-add`. */
export interface ScreenAdd {
  readonly id: string;
  readonly source: ImageSourcePayload;
  readonly at: readonly [number, number, number];
  readonly yaw: number;
  readonly width: number;
  readonly height: number;
}

/** `screen-move`. Every field but the id is optional, and one that is absent is unchanged. */
export interface ScreenMove {
  readonly id: string;
  readonly source?: ImageSourcePayload;
  readonly at?: readonly [number, number, number];
  readonly yaw?: number;
  readonly width?: number;
  readonly height?: number;
}

/** `image-show`. */
export interface ImageShow {
  readonly id: string;
  readonly source: ImageSourcePayload;
  readonly corner?: string;
  readonly width: number;
  readonly height: number;
}

/** A labelled value bar shown in the HUD. */
export interface HudMeterEffect extends IdOnly {
  readonly label: string;
  readonly value: number;
  readonly max: number;
}

/** A line of text in the HUD. */
export interface HudLabelEffect extends IdOnly {
  readonly text: string;
}

/** A labelled progress panel attached to an entity or placed at a world position. */
export interface HudPanelEffect extends IdOnly {
  readonly entityId?: string;
  readonly position: readonly [number, number, number];
  readonly yaw?: number;
  readonly pitch?: number;
  readonly width: number;
  readonly height: number;
  readonly label: string;
  readonly value: number;
  readonly max: number;
}
/** `log`. */
export interface Text {
  readonly text: string;
}
/** `toast`. */
export interface Toast {
  readonly player?: string;
  readonly text: string;
}
/** `timer`. */
export interface Timer {
  readonly id: string;
  readonly afterMs: number;
}
/** `data-set`. */
export interface DataSet {
  readonly scope: string;
  readonly player?: string;
  readonly key: string;
  readonly value: string;
}
/** `data-delete`. */
export interface DataDelete {
  readonly scope: string;
  readonly player?: string;
  readonly key: string;
}

/**
 * The limits a host needs in order to apply effects, gathered so it reads its bounds from
 * one import rather than following a chain.
 *
 * `shapesPerPlace` is `MAX_OPERATIONS_PER_PLACE`, imported rather than re-declared: it is
 * enforced by `PlaceRegistry` and carries a measurement, so there is exactly one number and
 * the host is told where it came from.
 */
export const EFFECT_LIMITS = {
  data: DATA_LIMITS,
  zones: ZONE_LIMITS,
  lights: LIGHT_LIMITS,
  mediums: MEDIUM_LIMITS,
  timers: TIMER_LIMITS,
  players: PLAYER_LIMITS,
  cause: CAUSE_LIMIT,
  shapesPerPlace: MAX_OPERATIONS_PER_PLACE,
} as const;
