/**
 * The top of a place zip: `manifest.json`, the file that says what the place is and which of
 * its files are the program.
 *
 * ## Why a manifest at all
 *
 * **The zip's own contents cannot answer the question.** A directory of `.ts` files says what
 * is in a place and nothing about which file runs, what it is called, or what world it belongs
 * to — and a place with two entries needs an answer to the first of those from somewhere that
 * is not "whichever file sorts first". So the manifest is the one file that is not part of the
 * program, and a zip without one is not a place.
 *
 * It is checked **before a byte of it goes anywhere**, which is the same gate
 * `big-mesh-studios`'s `readPlaceZip` puts in front of the same file. A place is a program that
 * runs in an interpreter, and the cheapest place to refuse one is before it is compiled.
 *
 * ## What this takes from the reference, and what it leaves
 *
 * voxelscape's `PlaceManifest` has one field this does not copy:
 *
 * - **`mode`** — `solo` / `multi` / `:edit`, which decides both whether a place starts
 *   multiplayer and whether its blocks may be edited. Multiplayer is not built (see the README's
 *   remaining work), so two of the four values would be switches wired to nothing.
 *
 * **What this has instead is `editable`**, the half of `mode` that means something here: one
 * boolean saying whether the player may dig and place while the place runs. A place that says
 * nothing stays editable, so every place written before the field existed keeps working — and a
 * place that says `false` is locked without claiming anything about multiplayer.
 *
 * A field this did not enforce would be **a promise nothing keeps**, which is why the validator
 * below refuses a non-boolean rather than coercing it. `levels` was the other half of this
 * story: it is here now, and the promise is kept — see `load-place.ts` for the one line that
 * decides whether a declared level is actually read or silently dropped.
 *
 * ## And the one field this has that the reference does not, and the one it has differently
 *
 * **`entry`.** voxelscape's manifest names `scripts[]` and lets its runtime decide which one is
 * the program; `PlaceHost` is handed an explicit `entry` and refuses one that is not among the
 * place's files. Keeping that means the entry is stated in the artefact rather than inferred,
 * and that `/place:list` can say what a place runs without opening it.
 *
 * **`models`, carrying the reference's name but not its meaning.** voxelscape's models are
 * rm-stacker `.zip` figures attached to NPCs, and this is the field that names them — which is
 * why it was left out while there were no figures. It is here now for a narrower reason: **a
 * manifest's job is to say what a place's files are**, and a project may carry files that are not
 * part of its program. `manifest.json` is itself such a file — described, carried, and run by
 * nothing — and an attachment is the same case.
 *
 * What that does **not** do is promise a figure system. These bytes are read out of the zip and
 * carried, and nothing decodes them, because nothing can attach one to anything yet. A field that
 * promised a renderer would be the thing this file's rules exist to prevent.
 */

/**
 * `world` is a re-export rather than a second vocabulary.
 *
 * **A place's manifest and the console's command name the same two worlds**, and they are
 * decided in `world/world-geometry.ts`. A copy of the pair here would be a place format that
 * could drift from the engine's — and it would drift silently, because a manifest naming a
 * third shape would be refused here and there would be no test connecting the two lists.
 */
export { WORLD_SHAPES, isWorldShape } from "../world/world-geometry";
export type { WorldShape } from "../world/world-geometry";

import { isMeshResolution, type MeshSettings } from "../mesh/mesh-resolution";
import { isWorldShape, type WorldShape } from "../world/world-geometry";

/** The file inside a zip that carries a place's manifest. */
export const PLACE_MANIFEST_FILE = "manifest.json";

/** The media type a place zip is written under, and what a file picker should accept. */
export const PLACE_MIME_TYPE = "application/zip";

/**
 * The most script files one place may name.
 *
 * **Sixty-four, and the number is the reference's.** Two places are close to useless — one
 * program that does everything, and one program per line — and the real cost is per-file, not
 * per-total: the bundler compiles each file with a real TypeScript `Program` (see `bundle.ts`),
 * so the limit is really a limit on how long `/place:open` takes.
 */
export const MAX_PLACE_FILES = 64;

/** The longest one script file name may be, and so the longest a path in the zip may be. */
export const MAX_PLACE_FILE_NAME = 256;

/** The longest a place's name may be. Matches `MAX_NAME_LENGTH` in spirit and not in value. */
export const MAX_PLACE_NAME = 256;

/**
 * The most attachments one place may name.
 *
 * **Sixty-four, matching `MAX_PLACE_FILES`, and for a reason that is now true rather than
 * hoped for.** A prop is a model, and a place with a house in it has one attachment per
 * piece of furniture — the demo this format was opened up for names thirty-nine on its own.
 * A cap of eight was a placeholder for a field nothing read, and a placeholder cap is the
 * kind of number that survives into the format because raising it felt like a decision
 * nobody had made yet.
 *
 * What it does *not* bound is the cost, and it is worth being clear that it is not
 * supposed to: the expensive part of an attachment is meshing it, and that happens **once
 * per model** no matter how many times it is placed. See `model-library.ts`.
 */
export const MAX_PLACE_MODELS = 64;

/**
 * How many bytes one attachment may be.
 *
 * **Bytes rather than characters**, because these are not source: `MAX_PLACE_SOURCE` counts
 * characters because it is bounding what the TypeScript compiler will be handed, and none of this
 * is compiled. What it does bound is how much a browser tab holds at once after a zip has been
 * decompressed.
 *
 * Four megabytes is a large SDF model — `sdf-modeller` allows 512 parts at roughly 50 bytes each,
 * so a model is kilobytes — and is far below what an image or a mesh would be, which is the point:
 * a file nobody has decoded yet should not be able to fill a tab.
 */
export const MAX_PLACE_MODEL_BYTES = 4 * 1024 * 1024;

/**
 * The most levels one place may carry.
 *
 * **Small, and deliberately.** A place's levels are the content somebody built by pointing at
 * the world, and one level is the whole of what this editor produces. Four is enough for a place
 * to have a hub and three rooms; a number in the dozens would mean a format that nobody has
 * thought about what two levels overlapping means.
 */
export const MAX_PLACE_LEVELS = 4;
/** The most sound files a place may carry. */
export const MAX_PLACE_SOUNDS = 64;
/** The largest one sound file may be. */
export const MAX_PLACE_SOUND_BYTES = 10 * 1024 * 1024;
/** The retained audio bytes across a place. */
export const MAX_PLACE_SOUND_BYTES_TOTAL = 32 * 1024 * 1024;

/**
 * How many characters one level may be.
 *
 * **Characters, not bytes, unlike `MAX_PLACE_MODEL_BYTES`,** because a level is text: it is read
 * as a string, `JSON.parse`d in a peer, and every row of it becomes an operation. So the number
 * that matters is roughly the number of shapes a level may hold, which is `MAX_LEVEL_ITEMS` on
 * the editor's side and `MAX_OPERATIONS_PER_PLACE` on the engine's — and a megabyte of level is
 * about twelve thousand shapes, which is not a level but an attempt to make the loader work.
 *
 * One megabyte is generous for a building.
 */
export const MAX_PLACE_LEVEL_CHARS = 1 * 1024 * 1024;

/**
 * How far a place's spawn may lie from the origin, in world units.
 *
 * The same number the reference uses, and for the same reason: a spawn is a `vec3` a person
 * typed or copied, and the furthest this engine's coordinate handling reaches is `MAX_COORDINATE`
 * (`limits.ts`). A spawn beyond it is not a distant place, it is a place that cannot be folded.
 */
export const MAX_PLACE_SPAWN = 1e7;

/** Where a place's player starts, in world units. The ground height is derived from the terrain. */
export type PlaceSpawn = readonly [number, number, number];

/**
 * What a place zip says about itself.
 *
 * A type rather than an interface with everything optional, so a manifest that has passed
 * `isPlaceManifest` is a manifest with all of these — the alternative is every reader carrying
 * a check for a case that is decided once, in the validator.
 */
export interface PlaceManifest {
  /** What the place is called, as it was typed, punctuation and all. */
  readonly name: string;
  /**
   * The terrain seed every peer generates the same world from.
   *
   * **A number rather than nothing, and this is the field that makes a place reproducible.** Two
   * peers loading this place must arrive at the same ground, and the seed is the whole of how
   * (ADR 0016). A place that omitted it would be a place whose world depends on whoever loaded
   * it, which is the one thing this repository is not prepared to ship.
   */
  readonly seed: number;
  /** Where the player starts. Absent means "the world's own surface at the origin". */
  readonly spawn?: PlaceSpawn;
  /**
   * What kind of world this place is built on, as `"sphere"` or `"flat"`.
   *
   * **The reason this is a manifest field and not something a script says.** The world has to
   * exist before the script's first line runs — the interpreter's top-level code asks the
   * session what is in it — so a `setWorld("flat")` call would be asking for a world that must
   * already be flat. And `seed` and `spawn` are the same class of fact: what the ground is,
   * declared once, before anything is drawn on it.
   *
   * **It is the layout that this buys.** On a sphere there is no constant `y` for ground
   * level and the working `y` for a point depends on its `x` and `z`; on a plane `y` is always
   * up and one value of it is the ground. It is also what makes `getHeightAt` answer at all:
   * the question is about a height field, and on a sphere it has no honest answer.
   *
   * **Absent means the world's default**, which is a sphere — every place written before this
   * field existed is a place on a planet, and reading it as anything else would move the
   * ground out from under published bridges without a word in the zip saying so.
   */
  readonly world?: WorldShape;
  /**
  /**
   * Whether the player may dig and place while this place runs.
   *
   * **Absent means editable**, which is every place written before this field existed, so the
   * two states are "says nothing" and "says false" — there is no `true` a publisher has to
   * remember to write. `false` stops the player's own aim in `Game`; it does not stop the
   * place's script from building, because a script is the place's content rather than a player
   * changing it.
   *
   * **The narrower cousin of voxelscape's `mode`.** There, the `:edit` half of four values
   * decides the same question; here multiplayer does not exist, so a mode would carry two
   * values wired to nothing. This is the one bit of it that is true today.
   */
  readonly editable?: boolean;
  /**
   * The sample spacing this place's chunks are meshed at, finest first.
   *
   * **A place's own fact rather than a script's**, for the same reason `world` is: it has to
   * be known before the first chunk is meshed, and a script that called a setter would be
   * asking for a grid the walls it is about to build were already sampled on. The chunk's
   * world extent does not change; only the number of samples inside it, which is what lets a
   * building with thin walls ask for a grid that can see them without moving the chunk
   * lattice under everything else.
   *
   * **Absent means the engine's default grid**, so a place written before this field existed
   * opens exactly as it did. A field inside it may also be absent: a place that names only
   * `sharpEdges` inherits the default spacing rather than having to restate it.
   */
  readonly mesh?: MeshSettings;
  /**
   * Cloud rendering for this place. `"off"` disables clouds entirely; `"high"`/`"low"`
   * select the cloud technique. Absent means the engine default (high, or remembered setting).
   * Indoor demos should use `"off"`.
   */
  readonly clouds?: "high" | "low" | "off";
  /** Whether base terrain chunks are meshed/rendered. Absent/true means yes. Indoor levels can set false. */
  readonly terrain?: boolean;
  /** Whether caves are included in the base field. Absent/true means yes. */
  readonly caves?: boolean;
  /** Lighting/material path. "simple" is cheaper (no point lights/fog/patterns sky complexity). Absent uses engine default. */
  readonly lighting?: "simple" | "full";
  /** Optional world-space AABB used for chunk preloading and/or player restriction. */
  readonly playBounds?: {
    readonly min: readonly [number, number, number];
    readonly max: readonly [number, number, number];
  };
  /** Preload all terrain chunks touching `playBounds` on load. */
  readonly preloadPlayBounds?: boolean;
  /** Keep the player inside `playBounds`. */
  readonly restrictPlayerToPlayBounds?: boolean;
  /** The file that runs, relative to the zip's root. Must be one of `scripts`. */
  readonly entry: string;
  /**
   * The script files in the zip, relative to its root.
   *
   * **Named rather than globbed.** The zip is scanned for `.ts` files in any case — a file the
   * manifest left out would still be read by the bundler if something imported it — but a
   * manifest that does not name its own program is one whose entry cannot be checked.
   */
  readonly scripts: readonly string[];
  /**
   * The attachment files in the zip, relative to its root. Absent when there are none.
   *
   * **A second list rather than an extension check on the archive**, for the reason `scripts` is
   * a list: declaring a file is what makes it part of the place, and the loader refuses an
   * undeclared one rather than guessing. The two lists share **one flat namespace** — a name in
   * both is refused — because a zip holds one file per path and two claims to it is a place whose
   * contents cannot be stated.
   */
  readonly models?: readonly string[];
  /**
   * The level files in the zip, relative to its root. Absent when there are none.
   *
   * **A third list in the same flat namespace as the other two.** A level is JSON text rather
   * than bytes and is read as text rather than decoded, but it is still a file the place names,
   * so it gets the same rules as `models`: absent is fine, empty is fine, and a name in more
   * than one list is refused because a zip holds one file per path.
   *
   * What a place *does* with it is in `load-place.ts`, and it is not a script's business —
   * see `bundle.ts` for the one function a script can call.
   */
  readonly levels?: readonly string[];
  /** Local audio files a place can play by their manifest path. */
  readonly sounds?: readonly string[];
}

/**
 * Whether a value read out of `manifest.json` is a manifest this can open.
 *
 * **Every field is checked, and nothing is coerced.** A seed that arrived as `"123"` is refused
 * rather than parsed, because a manifest is written by a tool and a tool that writes a string
 * where a number belongs has a bug that would otherwise surface as a world that is subtly not
 * the one the place was authored for.
 *
 * An **unknown field is not refused**, and deliberately: the rule in ADR 0017 is that an
 * undeclared *payload* field on an effect is refused, because it is arriving at a place's effect
 * handler. A manifest is read once by this code and never reaches a place, so a field from a
 * future version of the format is inert here rather than dangerous — and refusing it would make
 * every added field a breaking change.
 */
export const isPlaceManifest = (value: unknown): value is PlaceManifest => {
  if (typeof value !== "object" || value === null) return false;
  const record = value as Record<string, unknown>;

  if (typeof record.name !== "string") return false;
  if (record.name.length === 0 || record.name.length > MAX_PLACE_NAME)
    return false;

  if (typeof record.seed !== "number" || !Number.isFinite(record.seed)) {
    return false;
  }

  if (record.spawn !== undefined && !isSpawn(record.spawn)) return false;
  if (record.world !== undefined && !isWorldShape(record.world)) return false;
  // **A boolean and nothing else.** `"false"` is a manifest written by a tool that guessed at
  // the type, and coercing it here would make the two spellings mean the same thing while a
  // third — whatever else that tool writes next — means something nobody chose.
  if (record.editable !== undefined && typeof record.editable !== "boolean")
    return false;
  if (record.mesh !== undefined && !isMeshResolution(record.mesh)) return false;
  if (
    record.clouds !== undefined &&
    record.clouds !== "high" &&
    record.clouds !== "low" &&
    record.clouds !== "off"
  )
    return false;
  if (record.terrain !== undefined && typeof record.terrain !== "boolean")
    return false;
  if (record.caves !== undefined && typeof record.caves !== "boolean")
    return false;
  if (
    record.lighting !== undefined &&
    record.lighting !== "simple" &&
    record.lighting !== "full"
  )
    return false;
  if (record.playBounds !== undefined && !isPlayBounds(record.playBounds))
    return false;
  if (
    record.preloadPlayBounds !== undefined &&
    typeof record.preloadPlayBounds !== "boolean"
  )
    return false;
  if (
    record.restrictPlayerToPlayBounds !== undefined &&
    typeof record.restrictPlayerToPlayBounds !== "boolean"
  )
    return false;

  if (!isFileList(record.scripts)) return false;
  if (!isAttachmentList(record.models, MAX_PLACE_MODELS)) return false;
  if (!isAttachmentList(record.levels, MAX_PLACE_LEVELS)) return false;
  if (!isSoundList(record.sounds)) return false;

  // **One flat namespace, checked across every list rather than within each.** Two lists that
  // are each internally distinct can still name the same path, and a zip has one file per path.
  // Variadic because there are three of them now and a two-argument check is the kind that
  // quietly stops covering the list that was added last.
  if (!isDisjoint(record.scripts, record.models, record.levels, record.sounds))
    return false;

  return isEntryOf(record.entry, record.scripts);
};

/**
 * Whether no two of the lists share a name, which a zip cannot represent.
 *
 * **Variadic, and every list is compared against every other.** The first version took two, and
 * a third list arriving is exactly the moment a two-argument check stops covering everything:
 * the new list is validated on its own, passes, and is then allowed to collide with the others
 * without anybody noticing.
 *
 * A list that is not an array cannot collide with anything, so an absent or malformed one is
 * not a collision — its own check has already refused it, or it is simply absent.
 */
const isDisjoint = (...lists: unknown[]): boolean => {
  const present = lists.filter((list): list is unknown[] =>
    Array.isArray(list),
  );
  for (let a = 0; a < present.length; a++) {
    for (let b = a + 1; b < present.length; b++) {
      if (present[a].some((name) => present[b].includes(name))) return false;
    }
  }
  return true;
};

/**
 * Whether `models` is a list of attachment names this engine can carry.
 *
 * **The same rules as `isFileList`, and the same reasons.** These names come out of a stranger's
 * zip and become keys somebody will read bytes under, so they must be safe paths, and two entries
 * that are the same string are one file whose owner would be decided by iteration order.
 *
 * Unlike `isFileList`, an empty list is allowed and an absent one is allowed: a place with no
 * attachments says nothing rather than carrying an empty list, and the two are the same place.
 */
const isAttachmentList = (
  value: unknown,
  cap: number,
): value is readonly string[] | undefined => {
  if (value === undefined) return true;
  if (!Array.isArray(value)) return false;
  if (value.length > cap) return false;

  const seen = new Set<string>();
  for (const name of value) {
    if (typeof name !== "string" || !isSafePathName(name)) return false;
    if (seen.has(name)) return false;
    seen.add(name);
  }
  return true;
};

/** Sound attachments must use a browser-playable audio extension. */
const isSoundList = (
  value: unknown,
): value is readonly string[] | undefined => {
  if (!isAttachmentList(value, MAX_PLACE_SOUNDS)) return false;
  return (
    value === undefined ||
    value.every((name) => /\.(ogg|mp3|wav|m4a|webm)$/i.test(name))
  );
};

/** Whether a value is a spawn this engine can stand a player at. */
const isSpawn = (value: unknown): value is PlaceSpawn => {
  if (!Array.isArray(value) || value.length !== 3) return false;
  return value.every(
    (axis) =>
      typeof axis === "number" &&
      Number.isFinite(axis) &&
      Math.abs(axis) <= MAX_PLACE_SPAWN,
  );
};

const isVec3Tuple = (
  value: unknown,
): value is readonly [number, number, number] =>
  Array.isArray(value) &&
  value.length === 3 &&
  value.every(
    (axis) =>
      typeof axis === "number" &&
      Number.isFinite(axis) &&
      Math.abs(axis) <= MAX_PLACE_SPAWN,
  );

const isPlayBounds = (
  value: unknown,
): value is {
  min: readonly [number, number, number];
  max: readonly [number, number, number];
} => {
  if (typeof value !== "object" || value === null) return false;
  const r = value as Record<string, unknown>;
  if (!isVec3Tuple(r.min) || !isVec3Tuple(r.max)) return false;
  const min = r.min as readonly [number, number, number];
  const max = r.max as readonly [number, number, number];
  return min[0] <= max[0] && min[1] <= max[1] && min[2] <= max[2];
};

/**
 * Whether `scripts` is a list of file names this engine will read.
 *
 * Distinct from the other two list checks in one specific way: **the names must be usable
 * paths**, checked by `isSafePathName`. A zip is untrusted input, and a name that walks out of
 * its own root is not a path this code should ever hand to a bundler that will compile whatever
 * it is told to.
 */
const isFileList = (value: unknown): value is readonly string[] => {
  if (!Array.isArray(value)) return false;
  if (value.length === 0 || value.length > MAX_PLACE_FILES) return false;

  const seen = new Set<string>();
  for (const name of value) {
    if (typeof name !== "string") return false;
    if (!isSafePathName(name)) return false;
    // **Duplicates refused rather than collapsed.** Two names that are the same string are one
    // file, and which of the two the bundler reads would be decided by iteration order — so the
    // manifest would describe a place that does not exist.
    if (seen.has(name)) return false;
    seen.add(name);
  }
  return true;
};

/** Whether the entry is one of the files the place names. */
const isEntryOf = (entry: unknown, scripts: unknown): boolean =>
  typeof entry === "string" &&
  Array.isArray(scripts) &&
  scripts.includes(entry);

/**
 * Whether a name from a zip is a path this code will read.
 *
 * **Four rules, and every one is a zip that exists.** This is the whole of the path-traversal
 * defence, and it is a short list because the alternative — normalising the path and checking
 * the result — has to be right about symlinks, drive letters, NUL bytes, percent-encoding and
 * Unicode normalisation, all of which are somebody else's bug rather than this code's.
 *
 * - **No `..` in any segment.** The rule that matters, and the one a traversal is made of.
 * - **No absolute path.** A leading `/` is an absolute path here whatever produced it.
 * - **No backslash.** A zip written on Windows may use it, and this treats it as a separator so
 *   that `..\..\x` cannot slip past the segment check by arriving as one segment.
 * - **Nothing empty, and no `.` segment.** `src//main.ts` and `src/./main.ts` are the same file
 *   under two names, and a zip may hold both; the second would be silently unread.
 *
 * Nothing here limits a name to a known extension. A place's own files are `.ts` and the entry
 * is one of them, but a file the entry imports does not have to be — and a check that assumed
 * otherwise would refuse a valid place over a naming choice.
 */
export const isSafePathName = (name: string): boolean => {
  if (name.length === 0 || name.length > MAX_PLACE_FILE_NAME) return false;
  if (name.includes("\\")) return false;
  if (name.startsWith("/")) return false;
  // NUL is not a path character in any archive format this reads; a name holding one is either
  // corruption or an attempt to truncate a path in a C library downstream.
  if (name.includes("\0")) return false;

  const segments = name.split("/");
  return segments.every(
    (segment) => segment.length > 0 && segment !== "." && segment !== "..",
  );
};
