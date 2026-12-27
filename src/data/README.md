# Built-in Game Content

This folder contains built-in content definitions. Core gameplay rules and configuration are stored separately in `src/config/` and are not content-pack entries.

Game content is stored as JSON and loaded by `ContentRegistry`.

## Locations

`locations/` contains one JSON file per location. The filename must match the location ID (for example, `location_apartment.json`); content-pack loading rejects mismatches. Each file has a stable English `id`, player-facing `name`, and `description`. Game state stores the location ID, and the UI resolves its display text through the registry. Content packs can add locations using the same folder and file structure.

## Activities

`activities/main/` contains one JSON file per main activity, and `activities/sub/` contains one JSON file per sub-activity. Each file contains one activity object. The filename must match its stable `id` (for example, `activity_stay_home.json`). Content-pack loading rejects files whose names do not match their IDs. `ContentRegistry` discovers these files automatically; adding an activity does not require editing the registry.

A main activity has an `id`, `name`, `description`, `locationId`,
`subActivityIds`, optional `requirements`, and optional `availability`.
Selecting one changes the activity context and location without consuming
time, and commits the player to that main activity for the current period; the
player cannot switch to another main activity before the period ends. Only
activities whose requirements and availability are currently met are offered.
Availability may specify `days` and/or `periods`, using the weekday and period
names from the in-game calendar. An omitted dimension means all values; the
explicit wildcard `["*"]` also means all values. Omitting `availability`
preserves compatibility by allowing the content at all times.
The `activity_pass_time` definition uses `type: "pass_time"` with no location
or sub-activities and advances the period. If no ordinary activity is
available, Pass Time advances automatically. When an active activity has no
available sub-activities or contextual interactions, the remaining period
time is consumed and the next period begins automatically.

`locationId` may be `null` for activities without a physical destination;
these activities do not trigger location-based NPC presence.

A sub-activity has an `id`, `name`, `description`, optional `durationMinutes`,
`availability`, `moneyCost`, `moneyReward`, `requirements`, and an `effects`
array. The duration defaults to zero when omitted; only a positive duration
consumes time and it must fit in the remaining period. Day/period availability
is evaluated independently from the parent activity, and unavailable
sub-activities are hidden. Requirements currently support
`minimumMoney`, `requiredFlags`, and `requiredItems`; fatigue does not block
activity selection.

Effects are declarative and never execute JavaScript. Each effect uses a stable
`type`, a `target`, and a numeric `value` where applicable. For example:

```json
{
  "type": "attribute_modifier",
  "target": "strength",
  "value": 5,
  "duration": { "type": "temporary", "days": 3 },
  "stacking": "refresh"
}
```

`EffectManager` supports instant `influence`, `stat`, `money`, `attribute`, `skill`,
`story_flag`, `remove_story_flag`, `game_variable`, and `relationship` effects.
`stat` targets `mood` or `hygiene`; `influence` targets a configured player
condition such as fatigue. Core attributes use the 0–10 scale; D100 checks
convert them to 0–100 centrally. `money` targets `money`; `attribute` targets
a core attribute; `skill` targets a stable skill ID. Game-variable effects use
`operation: "add"` or `"set"`. Relationship
effects target `{ "characterId": "...", "metric": "trust" }`, where metric is
`trust`, `affinity`, `respect`, or `attraction`.
Relationship values are clamped to the configured scale, and applied changes
are recorded with their source in GameState.

`stat_modifier`, `attribute_modifier`, `skill_modifier`, and
`relationship_modifier` remain in `activeEffects`. Their duration is either
`{ "type": "permanent" }` or `{ "type": "temporary", "days": N }`. Temporary
expiry is recorded using the in-game day and period and processed on period
advancement or sleep; no real-world timer is used. Modifiers support
`stack`, `refresh`, `replace`, and `ignore` stacking modes. Removing or expiring
one modifier recalculates the effective value from its base and remaining
modifiers, preserving unrelated changes. Instant and direct permanent effects
do not remain as active modifier records.

## Influences

`src/config/influences.json` defines player-facing conditions such as fatigue. Definitions
provide severity labels and optional check modifiers filtered by check context,
attribute, or skill. Active influence intensity and in-game expiration are stored
in GameState; the effect manager applies changes without imposing activity
restrictions.

## Portraits

`src/config/portraits.json` contains portrait definitions separate from GameState. The
portrait manager matches the player's appearance profile, characteristics, and
flags, then resolves matches by priority. A fallback definition is used when
there is no match; the UI also replaces an unavailable image with its local
placeholder.

The `activity_stay_home` activity includes a `Practice Observation` test
interaction that launches `scene_d100_check_demo`. It demonstrates a dedicated
D100 check block in a scene and returns to the activity after either branch.

## Scenes

`scenes/` contains one JSON file per scene. Each file contains one scene object, and its filename must match the scene `id` (for example, `scene_shower_routine.json`). Content-pack loading rejects files whose names do not match their IDs. `ContentRegistry` discovers these files automatically. Each scene has a unique `id`, a non-empty
`blocks` array, an optional `title`, and an optional `startBlockId`.

A scene may also define an `interaction` object to make it available from an NPC profile. It uses `npcId` (an NPC ID or `*`), optional `title`, optional `repeatable`, optional `availableWhen` conditions, and optional scalar `initialVariables`. The content editor exposes these conditions and variables as structured entries; variables support text, number, and boolean values.

Every block has a unique `id` within its scene and a `type`:

- `text`: required `content`, optional `speaker` (`narrator`, `npc`,
  `player`, or a custom speaker label). Portraits and expressions are controlled
  by media blocks rather than text-block metadata.
- `media`: use `mediaType: "image"` or `"video"` with a required local `src` under `public/assets/scenes/`. Images may define `alt`; videos may define boolean `autoplay` and `controls`. A media block with `action: "hide"` clears the current media. Media remains visible across subsequent text and choice blocks until another media block changes or hides it.
- `choice`: non-empty `choices`. Each choice contains only a unique `id`, `text`, and `destination`. A choice only routes to another block in the same scene; it never runs conditions, checks, or effects. Use dedicated `condition`, `check`, and `effect` blocks instead.
- `condition`: a `condition`, `trueNext`, and `falseNext` destination.
- `jump`: a `destination`.

Choice, condition, check, and ordinary block `next` destinations use
`{ "blockId": "..." }` and must reference a block in the current scene. Only a
`jump` block may launch another scene, using `{ "sceneId": "..." }`; it always
starts that scene at its configured entry block and cannot target an internal
block. Ordinary text and media blocks continue in array order unless they
specify `next`. A `next` value of `null` explicitly ends the scene; this is
useful for independent branch outcomes.

Conditions use a controlled `path`, `operator`, and (except for flag checks)
`value`. Supported operators are `eq`, `ne`, `gt`, `gte`, `lt`, `lte`,
`hasFlag`, and `notHasFlag`. Paths are read from known game-state roots such as
`player.attributes.intelligence`, `money`, `storyFlags`, `location`, and
`time.periodName`; arbitrary JavaScript is never evaluated.

Effects are represented by dedicated `effect` blocks and use the same
`EffectManager` schema as activities. They may also use `sceneVariable` with
`key` and a scalar `value` to update the current scene session. D100 checks are
represented by dedicated `check` blocks with `attributeId`, optional
`skillId`, `difficulty`, optional contextual `modifiers`, and
`successNext`/`failureNext` destinations. The roll result is presented to
the player before the selected branch continues.

## D100 Rules

`src/config/d100Rules.json` configures the clamped target range and critical thresholds.
Checks use:

`Target = effective attribute + effective skill bonus + contextual modifiers - difficulty`

The target is clamped to the configured minimum and maximum. A random integer
from 1 to 100 succeeds when it is at or below the target. Critical success and
failure thresholds are only applied when the roll also meets the corresponding
success or failure condition. `Game.performCheck()` is the common entry point;
its random source can be injected for deterministic tests.

## NPCs and relationships

`npcs/` contains one JSON file per NPC. Each file contains one static NPC definition, and its filename must match the NPC `id` (for example, `npc_maya_chen.json`). Content-pack loading rejects files whose names do not match their IDs. `ContentRegistry` discovers these files automatically. Each definition has identity and
occupation data, a residence location, independent personality traits, optional
initial attributes and skills, initial relationship values and statuses, and
tags. `workplaceId` is optional. `src/config/relationshipRules.json` configures the
personality and relationship scales, the four independent relationship
dimensions, and the available non-exclusive status IDs.

Each NPC may define one standard portrait using `portraits.card`. This image
is used for the character profile and other ordinary character displays.
Additional portrait variants may be introduced later for explicit character
state or appearance variations, but they are not currently configured here.
Scene imagery is exclusively controlled by `media` blocks inside scenes; NPC
expressions, locations, and periods do not select scene images. Portrait paths
must point to local assets included with the game or content pack.

NPC validation checks identity fields, numeric ranges, unique IDs, and location
references. Invalid entries are skipped and their error records are retained by
`ContentRegistry`; they do not prevent the rest of the game from loading. The
Relationships screen shows a generic notice without exposing rejected NPC data.
`NpcManager` keeps mutable NPC runtime state in GameState, separate from the
JSON definitions. Only NPCs whose runtime state is marked known are shown.
`RelationshipManager` changes dimensions through `EffectManager`, while
relationship statuses are changed explicitly and independently of numeric
values. Personality and relationship context can be queried by future
interaction systems without applying automatic bonuses.

### Dynamic NPC presence

NPC definitions may include a `presence.locations` map. Each entry must
reference a location and provide a `baseChance` from 0 to 100. Optional
`periodModifiers`, `weekdayModifiers`, `personalityModifiers`,
`relationshipModifiers`, and flag-based `conditions` adjust the chance.
`src/config/presenceRules.json` configures the maximum contextual adjustment and the
interaction availability statuses. Probabilities are independently rolled
once when a main activity starts; presence is stable for that
activity and is not simulated continuously. Entries without location presence
configuration are never randomly encountered.

An NPC can explicitly be guaranteed or forbidden by location configuration,
runtime overrides, or matching conditions. Runtime presence and interaction
availability overrides may have an in-game expiry `{ "day": N,
"periodIndex": N }`. Physical presence is stored separately from whether the
NPC is available to interact. The activity screen displays known present NPCs;
unknown NPC identities remain hidden.

## Save data

The save UI is available from the game header and while a scene is active.
Manual saves use unique slot IDs; the `autosave` slot is reserved and updated
after period transitions and sleep when no scene is active. Autosave is enabled
by default and can be disabled through the `Game` constructor options.

Save records use format version 3 and contain a plain `gameState` snapshot,
creation and last-save timestamps, and a display summary. The full GameState is
serialized, including activity progress, scene block/choices/variables, and
active modifier records with their in-game expiry markers, NPC runtime state,
relationship values/statuses/history, and the current activity's generated NPC
presence. Version 1 and version 2 saves are migrated while preserving existing
gameplay state. Legacy active activities receive an empty presence snapshot,
so loading never rerolls their encounters. Loading validates the record,
restores the snapshot without replaying actions, and recalculates effective
values without applying effects.
Storage uses one JSON file per slot through Electron's `ElectronSaveAdapter` and the restricted preload bridge;
serialization and format migrations are separate modules.

Scene definitions, check branches, and effect declarations are validated by
`ContentRegistry` during initialization and again by `EffectManager` when
effects are applied.


## Automatic scene triggers

A scene may define an `autoTriggers` array. Each trigger matches an ordered
sequence of domain events and may also define `withinPeriods`,
`cooldownPeriods`, `delayDays`, `validForPeriods`, `priority`,
`repeatable`, and state `conditions`.

`validForPeriods` is an optional positive integer that defines how long a
matched trigger remains eligible after its delay has elapsed. The validity
window starts at `dueAtPeriod` (the matching event's period plus
`delayDays`) and expires after that many in-game periods. For example,
`validForPeriods: 4` gives the trigger one full in-game day to find an
allowed schedule window. Expired entries are removed from the persistent queue;
saves created before this option existed remain compatible.

An optional `availability` object restricts when a matched trigger may launch:
`days` accepts weekday names and `periods` accepts `Morning`, `Day`,
`Evening`, or `Night`. Either dimension may be omitted, and `["*"]`
matches every value. A matching event is retained in the pending queue until
its delay has elapsed and its configured weekday/period window is reached.
Existing condition paths such as `location` can be combined with this schedule,
for example to launch a scene only in the evening while the player is at home.
