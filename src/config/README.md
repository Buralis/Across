# Core Configuration

These files define global game rules and defaults. They are loaded by `ContentRegistry`, but they are not content entries and cannot be overridden by ordinary content packs.

- `world.json`: world identity and starting location.
- `time.json`: duration of each period and travel timing.
- `d100Rules.json`: global D100 target and critical-result limits.
- `relationshipRules.json`: relationship scales, metrics, statuses, and feedback.
- `presenceRules.json`: NPC presence and interaction status rules.
- `questCategories.json`: built-in quest category identifiers and labels.
- `influences.json`: player influence definitions and their check modifiers.
- `portraits.json`: player portrait matching rules and fallback portrait.

Keep system-wide mechanics here. Locations, NPCs, scenes, activities, and quests belong in `src/data/` as individual JSON files. Content packs add those content types through their matching folders under `userData/packs/`.
