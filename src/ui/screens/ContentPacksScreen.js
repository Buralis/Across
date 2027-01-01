import { escapeHtml } from "../components/escapeHtml.js";

export function getReferenceItems(pack, category) {
  const referenceItems = pack.references?.[category] ?? pack.categories?.[category] ?? [];
  return referenceItems.map((item) => ({ id: item.id, label: item.label || item.title || item.subtitle || item.id }));
}

export function renderReferenceSelect(name, label, items, value, { optional = false, wildcard = false } = {}) {
  const options = [];
  if (optional) options.push('<option value="">None</option>');
  if (wildcard) options.push('<option value="*"' + (value === "*" ? " selected" : "") + '>Any character</option>');
  if (value && value !== "*" && !items.some((item) => item.id === value)) options.push('<option value="' + escapeHtml(value) + '" selected>Missing reference: ' + escapeHtml(value) + '</option>');
  for (const item of items) options.push('<option value="' + escapeHtml(item.id) + '"' + (item.id === value ? " selected" : "") + '>' + escapeHtml(item.label) + ' · ' + escapeHtml(item.id) + '</option>');
  return '<label><span>' + label + '</span><select name="' + name + '"' + (!optional && !wildcard ? " required" : "") + '>' + options.join("") + '</select></label>';
}

const CATEGORY_LABELS = {
  characters: "Characters",
  locations: "Locations",
  scenes: "Scenes",
  activities: "Activities",
  quests: "Quests",
};

export function renderContentPacksScreen(packs, message = null) {
  const cards = packs.length
    ? packs.map((pack) => {
        const counts = [
          pack.locationCount + " locations",
          pack.npcCount + " characters",
          pack.sceneCount + " scenes",
          (pack.mainActivityCount + pack.subActivityCount) + " activities",
          pack.questCount + " quests",
        ];
        return [
          '<article class="content-pack-card">',
          '<div class="content-pack-card__heading"><div>',
          "<h3>" + escapeHtml(pack.name) + "</h3>",
          "<span>" + escapeHtml(pack.id) + (pack.isBaseGame ? " · Built-in" : " · v" + escapeHtml(pack.version ?? "unknown")) + "</span>",
          '</div><span class="content-pack-status ' + (pack.valid ? "is-valid" : "is-invalid") + '">' + (pack.isBaseGame ? "Base game" : pack.valid ? "Valid" : "Needs attention") + "</span></div>",
          '<p class="content-pack-card__author">By ' + escapeHtml(pack.author) + "</p>",
          pack.description ? '<p class="content-pack-card__description">' + escapeHtml(pack.description) + "</p>" : "",
          '<div class="content-pack-card__counts">' + counts.map((count) => "<span>" + count + "</span>").join("") + "</div>",
          pack.errors.length ? '<details class="content-pack-errors"><summary>' + pack.errors.length + " issue(s)</summary><ul>" + pack.errors.map((error) => "<li>" + escapeHtml(error) + "</li>").join("") + "</ul></details>" : "",
          '<div class="content-pack-card__actions">' + (pack.isBaseGame ? "" : '<button type="button" class="button-secondary" data-action="pack-edit" data-pack-id="' + escapeHtml(pack.id) + '">Edit details</button>') + '<button type="button" class="content-pack-open" data-action="pack-open" data-pack-id="' + escapeHtml(pack.id) + '">' + (pack.isBaseGame ? "Browse base content" : "Open pack") + '</button>' + (pack.isBaseGame ? "" : '<button type="button" class="button-secondary" data-action="pack-export" data-pack-id="' + escapeHtml(pack.id) + '">Export ZIP</button><button type="button" class="content-pack-delete" data-action="pack-delete" data-pack-id="' + escapeHtml(pack.id) + '">Delete pack</button>') + '</div>',
          "</article>",
        ].join("");
      }).join("")
    : '<p class="content-pack-empty">No content packs installed yet. Create one to start organizing your own content.</p>';

  return [
    '<main class="content-packs-screen">',
    '<header class="content-packs-screen__header"><button type="button" class="button-link" data-action="packs-back">Main Menu</button><div><span class="section-kicker">CONTENT MANAGEMENT</span><h1>Content Packs</h1><p>Create and manage optional content packs for Across.</p></div></header>',
    '<section class="content-packs-screen__layout"><div class="content-pack-list"><div class="content-packs-screen__section-heading"><div><span class="section-kicker">INSTALLED CONTENT</span><h2>Your packs</h2></div><div class="content-pack-list__actions"><button type="button" class="button-secondary" data-action="pack-import">Import ZIP</button><button type="button" class="button-secondary" data-action="media-library-open">Media library</button><span class="content-pack-count">' + packs.length + "</span></div></div>" + cards + "</div>",
    '<form class="content-pack-create"><span class="section-kicker">NEW PACK</span><h2>Create a content pack</h2><p>Each pack stores its own characters, scenes, activities, quests and locations.</p>',
    '<label><span>Pack ID</span><input name="id" type="text" maxlength="48" pattern="[a-z][a-z0-9_]*" placeholder="my_content_pack" required /><small>Lowercase letters, numbers and underscores. Must start with a letter.</small></label>',
    '<label><span>Name</span><input name="name" type="text" maxlength="80" placeholder="My Content Pack" required /></label>',
    '<label><span>Author</span><input name="author" type="text" maxlength="80" placeholder="Your name" required /></label>',
    '<label><span>Description</span><textarea name="description" rows="3" maxlength="500" placeholder="What does this pack add?"></textarea></label>',
    '<button type="submit">Create Pack</button>',
    message ? '<p class="content-pack-message content-pack-message--' + (message.success ? "success" : "error") + '" role="status">' + escapeHtml(message.text) + "</p>" : "",
    "</form></section></main>",
  ].join("");
}


export function renderPackEditor(pack) {
  const manifest = pack.manifest ?? {};
  const field = (name, label, value) => '<label><span>' + label + '</span><input name="' + name + '" type="text" value="' + escapeHtml(value ?? "") + '" required /></label>';
  return [
    '<main class="content-packs-screen">',
    '<header class="content-packs-screen__header"><button type="button" class="button-link" data-action="pack-editor-back">Back to packs</button><div><span class="section-kicker">PACK SETTINGS</span><h1>Edit pack details</h1><p>' + escapeHtml(manifest.id || pack.id) + '</p></div></header>',
    '<form class="content-item-editor"><div class="content-item-editor__grid">',
    field("name", "Pack name", manifest.name),
    field("author", "Author", manifest.author),
    field("version", "Version (semver)", manifest.version),
    field("minimumGameVersion", "Minimum Across version", manifest.minimumGameVersion),
    '</div><label><span>Description</span><textarea name="description" rows="4" maxlength="500">' + escapeHtml(manifest.description || "") + '</textarea></label>',
    '<p class="content-pack-browser__hint">Pack ID cannot be changed after creation. Use semantic versioning (for example 1.0.0).</p>',
    '<div class="content-item-editor__actions"><button type="submit">Save pack details</button><button type="button" class="button-secondary" data-action="pack-editor-cancel">Cancel</button></div>',
    '<p class="content-pack-message" data-role="editor-message" role="status" hidden></p></form></main>',
  ].join("");
}

function renderNpcNumericMapEditor(type, title, values = {}, options = []) {
  const renderKey = (key) => options.length
    ? '<label><span>Property</span><select data-npc-map-key>' +
      (key && !options.some((item) => item.id === key) ? '<option value="' + escapeHtml(key) + '" selected>Unknown: ' + escapeHtml(key) + '</option>' : '') +
      options.map((item) => '<option value="' + escapeHtml(item.id) + '"' + (item.id === key ? ' selected' : '') + '>' + escapeHtml(item.label) + '</option>').join("") +
      '</select></label>'
    : '<label><span>Property ID</span><input data-npc-map-key value="' + escapeHtml(key) + '" placeholder="property_id" /></label>';
  const entries = Object.entries(values ?? {}).map(([key, value]) =>
    '<article class="scene-block-editor" data-npc-map-entry><div class="scene-block-fields">' +
    renderKey(key) +
    '<label><span>Value (0–100)</span><input data-npc-map-value type="number" min="0" max="100" step="1" value="' + escapeHtml(value) + '" /></label>' +
    '</div><div class="scene-block-editor__heading"><span></span><button type="button" class="button-secondary" data-npc-map-remove>Remove</button></div></article>'
  ).join("");
  return '<section class="scene-block-list" data-npc-map="' + type + '">' +
    '<div class="scene-block-list__heading"><div><h2>' + title + '</h2><p>Each value must be between 0 and 100.</p></div>' +
    '<button type="button" class="button-secondary" data-npc-map-add="' + type + '">Add entry</button></div>' +
    '<div class="scene-block-list__entries" data-npc-map-list="' + type + '">' + entries + '</div></section>';
}

function renderNpcStringListEditor(type, title, values = [], options = []) {
  const entries = (values ?? []).map((value) =>
    '<article class="scene-block-editor" data-npc-string-entry><div class="scene-block-fields">' +
    (options.length
      ? '<label><span>' + title.replace(/s$/, '') + '</span><select data-npc-string-value>' +
        (value && !options.some((item) => item.id === value) ? '<option value="' + escapeHtml(value) + '" selected>Unknown: ' + escapeHtml(value) + '</option>' : '') +
        options.map((item) => '<option value="' + escapeHtml(item.id) + '"' + (item.id === value ? ' selected' : '') + '>' + escapeHtml(item.label) + '</option>').join("") +
        '</select></label>'
      : '<label><span>' + title.replace(/s$/, '') + '</span><input data-npc-string-value value="' + escapeHtml(value) + '" /></label>') +
    '</div><div class="scene-block-editor__heading"><span></span><button type="button" class="button-secondary" data-npc-string-remove>Remove</button></div></article>'
  ).join("");
  return '<section class="scene-block-list" data-npc-string-list="' + type + '">' +
    '<div class="scene-block-list__heading"><div><h2>' + title + '</h2></div>' +
    '<button type="button" class="button-secondary" data-npc-string-add="' + type + '">Add entry</button></div>' +
    '<div class="scene-block-list__entries">' + entries + '</div></section>';
}

export function renderPresenceModifierEntry(type, key = "", value = null, pack = {}) {
  const options = type === "periodModifiers" ? (pack.editorOptions?.periods ?? [])
    : type === "weekdayModifiers" ? (pack.editorOptions?.weekdays ?? [])
    : type === "personalityModifiers" ? (pack.editorOptions?.personalityTraits ?? [])
    : (pack.editorOptions?.relationshipMetrics ?? []);
  const selected = options.some((item) => item.id === key)
    ? options.map((item) => '<option value="' + escapeHtml(item.id) + '"' + (item.id === key ? " selected" : "") + '>' + escapeHtml(item.label) + '</option>').join("")
    : (key ? '<option value="' + escapeHtml(key) + '" selected>Unknown: ' + escapeHtml(key) + '</option>' : '') + options.map((item) => '<option value="' + escapeHtml(item.id) + '">' + escapeHtml(item.label) + '</option>').join("");
  const keyControl = '<label><span>' + (type === "periodModifiers" ? "Period" : type === "weekdayModifiers" ? "Weekday" : type === "personalityModifiers" ? "Personality trait" : "Relationship metric") + '</span><select data-presence-modifier-key required>' + selected + '</select></label>';
  const fields = ["personalityModifiers", "relationshipModifiers"].includes(type)
    ? '<label><span>Factor</span><input data-presence-modifier-factor type="number" step="0.01" value="' + escapeHtml(value?.factor ?? 0) + '" /></label><label><span>Reference value</span><input data-presence-modifier-reference type="number" step="1" value="' + escapeHtml(value?.reference ?? (type === "personalityModifiers" ? 50 : 0)) + '" /></label>'
    : '<label><span>Chance adjustment</span><input data-presence-modifier-value type="number" step="1" value="' + escapeHtml(value ?? 0) + '" /></label>';
  return '<article class="scene-block-editor" data-presence-modifier-entry><div class="scene-block-fields">' + keyControl + fields + '</div><div class="scene-block-editor__heading"><span></span><button type="button" class="button-secondary" data-presence-modifier-remove>Remove</button></div></article>';
}

export function renderPresenceConditionEntry(condition = {}, pack = {}) {
  const types = [{id:"npcFlag",label:"Character flag"},{id:"storyFlag",label:"Story flag"}];
  const typeOptions = types.map((item) => '<option value="' + item.id + '"' + ((condition.type ?? "npcFlag") === item.id ? " selected" : "") + '>' + item.label + '</option>').join("");
  const statuses = pack.editorOptions?.interactionStatuses ?? [];
  const statusOptions = '<option value="">No change</option>' + statuses.map((item) => '<option value="' + escapeHtml(item.id) + '"' + (condition.interactionAvailability === item.id ? " selected" : "") + '>' + escapeHtml(item.label) + '</option>').join("");
  return '<article class="scene-block-editor" data-presence-condition-entry><div class="scene-block-fields">' +
    '<label><span>Flag type</span><select data-presence-condition-type>' + typeOptions + '</select></label>' +
    '<label><span>Flag ID</span><input data-presence-condition-flag value="' + escapeHtml(condition.flagId ?? "") + '" placeholder="flag_id" required /></label>' +
    '<label><span>Flag equals</span><select data-presence-condition-equals><option value="true"' + (condition.equals !== false ? " selected" : "") + '>True</option><option value="false"' + (condition.equals === false ? " selected" : "") + '>False</option></select></label>' +
    '<label><span>Chance adjustment</span><input data-presence-condition-chance type="number" step="1" value="' + escapeHtml(condition.chanceAdjustment ?? 0) + '" /></label>' +
    '<label><span>Presence rule</span><select data-presence-condition-rule><option value="">No change</option><option value="guaranteed"' + (condition.presence === "guaranteed" ? " selected" : "") + '>Always present</option><option value="forbidden"' + (condition.presence === "forbidden" ? " selected" : "") + '>Never present</option></select></label>' +
    '<label><span>Interaction availability</span><select data-presence-condition-availability>' + statusOptions + '</select></label>' +
    '</div><div class="scene-block-editor__heading"><span></span><button type="button" class="button-secondary" data-presence-condition-remove>Remove condition</button></div></article>';
}

export function renderNpcPresenceEntry(locationId = "", config = {}, pack = {}) {
  const locationOptions = getReferenceItems(pack, "locations");
  const statusOptions = pack.editorOptions?.interactionStatuses ?? [];
  const renderMap = (type, title, values) => {
    const entries = Object.entries(values ?? {}).map(([key, value]) => renderPresenceModifierEntry(type, key, value, pack)).join("");
    return '<section class="scene-block-list" data-presence-modifier-list="' + type + '"><div class="scene-block-list__heading"><div><h3>' + title + '</h3></div><button type="button" class="button-secondary" data-presence-modifier-add="' + type + '">Add</button></div><div class="scene-block-list__entries">' + entries + '</div></section>';
  };
  const conditions = (config.conditions ?? []).map((condition) => renderPresenceConditionEntry(condition, pack)).join("");
  return '<article class="scene-block-editor" data-npc-presence-entry><div class="scene-block-fields">' +
    renderReferenceSelect("presenceLocation", "Location", locationOptions, locationId).replace('name="presenceLocation"', 'data-presence-location') +
    '<label><span>Presence chance (%)</span><input data-presence-chance type="number" min="0" max="100" step="1" value="' + escapeHtml(config.baseChance ?? 0) + '" /></label>' +
    '<label><span>Interaction availability</span><select data-presence-availability>' + statusOptions.map((item) => '<option value="' + escapeHtml(item.id) + '"' + (config.interactionAvailability === item.id ? " selected" : "") + '>' + escapeHtml(item.label) + '</option>').join("") + '</select></label>' +
    '<label><span>Activity label (optional)</span><input data-presence-label value="' + escapeHtml(config.activityLabel ?? "") + '" /></label>' +
    '<label class="content-item-editor__checkbox"><input type="checkbox" data-presence-guaranteed' + (config.guaranteed === true ? " checked" : "") + ' /><span>Always present</span></label>' +
    '<label class="content-item-editor__checkbox"><input type="checkbox" data-presence-forbidden' + (config.forbidden === true ? " checked" : "") + ' /><span>Never present</span></label>' +
    '</div>' +
    renderMap("periodModifiers", "Time of day", config.periodModifiers) +
    renderMap("weekdayModifiers", "Day of week", config.weekdayModifiers) +
    renderMap("personalityModifiers", "Personality influence", config.personalityModifiers) +
    renderMap("relationshipModifiers", "Relationship influence", config.relationshipModifiers) +
    '<section class="scene-block-list" data-presence-condition-list><div class="scene-block-list__heading"><div><h3>Conditional rules</h3><p>Apply adjustments when a character or story flag matches.</p></div><button type="button" class="button-secondary" data-presence-condition-add>Add condition</button></div><div class="scene-block-list__entries">' + conditions + '</div></section>' +
    '<div class="scene-block-editor__heading"><span></span><button type="button" class="button-secondary" data-presence-remove>Remove location</button></div></article>';
}


function renderNpcPortraitEditor(portraits = {}) {
  const card = typeof portraits === "string" ? portraits : portraits?.card ?? "";
  const preview = card.startsWith("data:image/") ? card : card.startsWith("assets/library/") ? "across-asset://library/" + encodeURIComponent(card.slice("assets/library/".length)) : card ? "/" + card : "";
  return '<section class="scene-block-list npc-portrait-editor" data-npc-portrait-editor>' +
    '<div class="scene-block-list__heading"><div><h2>Character portrait</h2><p>One standard portrait is used for the character profile and regular character displays. Scene imagery belongs in scene media blocks.</p></div></div>' +
    '<div class="npc-portrait-editor__layout"><div class="npc-portrait-editor__preview">' +
    '<img data-portrait-preview src="' + escapeHtml(preview) + '" alt="Character portrait preview"' + (preview ? "" : " hidden") + ' />' +
    '<span data-portrait-placeholder' + (preview ? " hidden" : "") + '>No portrait selected</span></div>' +
    '<div class="npc-portrait-editor__controls"><input type="hidden" name="portraitCard" value="' + escapeHtml(card) + '" />' +
    '<button type="button" class="button-secondary" data-action="portrait-select">Choose image</button>' +
    '<button type="button" class="button-secondary" data-action="portrait-remove"' + (card ? "" : " disabled") + '>Remove portrait</button>' +
    '<p class="content-pack-browser__hint">PNG, JPG or WEBP · 8 MB maximum. The portrait is stored once in the shared media library and referenced by its file path.</p></div></div></section>';
}

function renderNpcPresenceEditor(presence = {}, pack = {}) {
  const cards = Object.entries(presence.locations ?? {}).map(([locationId, config]) => renderNpcPresenceEntry(locationId, config, pack)).join("");
  return '<section class="scene-block-list" data-npc-presence-editor><div class="scene-block-list__heading"><div><h2>Presence by location</h2><p>Configure appearance chances, contextual modifiers and conditional rules for each location.</p></div><button type="button" class="button-secondary" data-presence-add>Add location</button></div><div class="scene-block-list__entries" data-presence-list>' + cards + '</div></section>';
}
export function renderNpcEditor(pack, npc = null) {
  const definition = npc ? { ...npc } : { id: "", firstName: "", lastName: "", age: 25, gender: "", occupation: "", description: "", residenceId: "", personality: { confidence: 50, sociability: 50, patience: 50, impulsiveness: 50, honesty: 50, ambition: 50, empathy: 50 }, tags: [], availability: { schedule: "not_configured" } };
  delete definition.source;
  const field = (name, label, value, type = "text", required = false) => '<label><span>' + label + '</span><input name="' + name + '" type="' + type + '" value="' + escapeHtml(value ?? "") + '"' + (npc && name === "id" ? " readonly" : "") + (required ? " required" : "") + ' /></label>';
  return [
    '<main class="content-packs-screen">',
    '<header class="content-packs-screen__header"><button type="button" class="button-link" data-action="editor-back">Back to characters</button><div><span class="section-kicker">' + (npc ? "EDIT CHARACTER" : "NEW CHARACTER") + '</span><h1>' + (npc ? escapeHtml(npc.firstName + " " + npc.lastName) : "Create a character") + '</h1><p>' + escapeHtml(pack.name) + '</p></div></header>',
    '<form class="content-item-editor"><div class="content-item-editor__grid">',
    field("id", "Character ID", definition.id, "text", true),
    field("firstName", "First name", definition.firstName, "text", true),
    field("lastName", "Last name", definition.lastName, "text", true),
    field("age", "Age", definition.age, "number", true),
    field("gender", "Gender", definition.gender, "text", true),
    field("occupation", "Occupation", definition.occupation, "text", true),
    renderReferenceSelect("residenceId", "Residence", getReferenceItems(pack, "locations"), definition.residenceId),
    renderReferenceSelect("workplaceId", "Workplace (optional)", getReferenceItems(pack, "locations"), definition.workplaceId, { optional: true }),
    '</div><label><span>Description</span><textarea name="description" rows="3" required>' + escapeHtml(definition.description) + '</textarea></label>',
    renderNpcNumericMapEditor("personality", "Personality", definition.personality, pack.editorOptions?.personalityTraits),
    renderNpcNumericMapEditor("initialAttributes", "Initial attributes", definition.initialAttributes, pack.editorOptions?.attributes),
    renderNpcNumericMapEditor("initialSkills", "Initial skills", definition.initialSkills),
    renderNpcNumericMapEditor("initialRelationships", "Initial relationships", definition.initialRelationships, pack.editorOptions?.relationshipMetrics),
    renderNpcStringListEditor("tags", "Tags", definition.tags),
    renderNpcStringListEditor("initialStatuses", "Initial relationship statuses", definition.initialStatuses, pack.editorOptions?.relationshipStatuses),
    '<div class="content-item-editor__grid">' + field("initialEmploymentStatus", "Initial employment status (optional)", definition.initialEmploymentStatus) + '</div>',
    '<label class="content-item-editor__checkbox"><input type="checkbox" name="initiallyKnown"' + (definition.initiallyKnown === false ? "" : " checked") + ' /><span>Character is initially known to the player</span></label>',
    renderNpcPresenceEditor(definition.presence, pack),
    renderNpcPortraitEditor(definition.portraits),
    '<div class="content-item-editor__actions"><button type="submit">' + (npc ? "Save changes" : "Create character") + '</button><button type="button" class="button-secondary" data-action="editor-cancel">Cancel</button></div>',
    '<p class="content-pack-message" data-role="editor-message" role="status" hidden></p></form></main>',
  ].join("");
}


export function renderLocationEditor(pack, location = null) {
  const definition = location ? { ...location } : { id: "", name: "", description: "" };
  delete definition.source;
  const field = (name, label, value, required = false) => '<label><span>' + label + '</span><input name="' + name + '" type="text" value="' + escapeHtml(value ?? "") + '"' + (location && name === "id" ? " readonly" : "") + (required ? " required" : "") + ' /></label>';
  return [
    '<main class="content-packs-screen">',
    '<header class="content-packs-screen__header"><button type="button" class="button-link" data-action="editor-back">Back to locations</button><div><span class="section-kicker">' + (location ? "EDIT LOCATION" : "NEW LOCATION") + '</span><h1>' + (location ? escapeHtml(location.name) : "Create a location") + '</h1><p>' + escapeHtml(pack.name) + '</p></div></header>',
    '<form class="content-item-editor"><div class="content-item-editor__grid">',
    field("id", "Location ID", definition.id, true),
    field("name", "Name", definition.name, true),
    '</div><label><span>Description</span><textarea name="description" rows="4" required>' + escapeHtml(definition.description) + '</textarea></label>',
    '<p class="content-pack-browser__hint">Locations use a consistent structure: an ID, a name and a description. Other gameplay behavior is configured through activities and scenes.</p>',
    '<div class="content-item-editor__actions"><button type="submit">' + (location ? "Save changes" : "Create location") + '</button><button type="button" class="button-secondary" data-action="editor-cancel">Cancel</button></div>',
    '<p class="content-pack-message" data-role="editor-message" role="status" hidden></p></form></main>',
  ].join("");
}

function categoryToContentType(category) { return ({ characters: "npc", locations: "location", scenes: "scene", quests: "quest" })[category] ?? ""; }

export function renderContentPackBrowser(pack, category = "characters", searchTerm = "", mediaAssets = [], mediaMessage = null) {
  const categories = Object.entries(CATEGORY_LABELS).map(([id, label]) => {
    const count = pack.categories[id]?.length ?? 0;
    return '<button type="button" class="content-pack-category' + (category === id ? " is-active" : "") + '" data-action="pack-category" data-category="' + id + '">' + label + '<span>' + count + '</span></button>';
  }).join("") + (!pack.isBaseGame ? '<button type="button" class="content-pack-category' + (category === "media" ? " is-active" : "") + '" data-action="pack-category" data-category="media">Media library<span>›</span></button>' : "");
  const items = pack.categories[category] ?? [];
  const normalizedSearch = String(searchTerm).trim().toLowerCase();
  const itemMarkup = items.length
    ? items.map((item) => {
        const searchable = [item.title, item.subtitle, item.id, item.filename, item.contentType]
          .filter(Boolean).join(" ").toLowerCase();
        return '<article class="content-pack-item' + (item.isOverridden ? ' is-overridden' : '') + '" data-content-item data-search-text="' + escapeHtml(searchable) + '"><button type="button" class="content-pack-item__edit" data-action="pack-edit-item" data-item-id="' + escapeHtml(item.id) + '" data-content-type="' + escapeHtml(item.contentType || "") + '"><div><h3>' + escapeHtml(item.title) + '</h3><p>' + escapeHtml(item.subtitle || item.id) + '</p><small>' + escapeHtml(item.filename) + '</small></div><span class="content-pack-item__id">' + escapeHtml(item.id) + '</span></button>' + (pack.isBaseGame && item.isOverridden ? '<div class="content-pack-item__status"><span>Modified</span><button type="button" class="button-secondary" data-action="pack-reset-item" data-item-id="' + escapeHtml(item.id) + '" data-content-type="' + escapeHtml(item.contentType || categoryToContentType(category)) + '">Restore original</button></div>' : '') + '</article>';
      }).join("")
    : '<p class="content-pack-empty">No ' + escapeHtml((CATEGORY_LABELS[category] || "content").toLowerCase()) + ' in this pack yet.</p>';

  return [
    '<main class="content-packs-screen">',
    '<header class="content-packs-screen__header"><button type="button" class="button-link" data-action="browser-back">All packs</button><div><span class="section-kicker">CONTENT PACK</span><h1>' + escapeHtml(pack.name) + '</h1><p>' + escapeHtml(pack.description || pack.id) + '</p></div></header>',
    '<section class="content-pack-browser">',
    '<nav class="content-pack-categories" aria-label="Content categories">' + categories + '</nav>',
    '<div class="content-pack-browser__content"><div class="content-packs-screen__section-heading"><div><span class="section-kicker">' + "PACK CONTENT" + '</span><h2>' + escapeHtml(category === "media" ? "Media library" : CATEGORY_LABELS[category]) + '</h2></div><span class="content-pack-count" data-role="content-item-count">' + (category === "media" ? mediaAssets.length : items.length) + '</span></div>',
    pack.isBaseGame ? '<p class="content-pack-browser__hint">Edits are saved separately in your user data. Modified entries are marked and can be restored to their original version.</p>' : '',
    category !== "media" ? '<label class="content-pack-search"><span>Search this category</span><input type="search" data-role="content-item-search" value="' + escapeHtml(searchTerm) + '" placeholder="Name, ID or filename…" autocomplete="off" /></label>' : '',
    category !== "media" ? '<p class="content-pack-empty" data-role="content-search-empty" hidden>No matching content. Try another name or ID.</p>' : '',
    category === "media" ? (mediaMessage ? '<p class="content-pack-message content-pack-message--' + (mediaMessage.success ? "success" : "error") + '">' + escapeHtml(mediaMessage.text) + '</p>' : '') + '<button type="button" data-action="media-add" data-pack-id="' + escapeHtml(pack.id) + '">Add media</button><div class="media-library-grid">' + (mediaAssets.length ? mediaAssets.map((asset) => '<article class="media-library-card"><div class="media-library-card__preview">' + (asset.mediaType === "video" ? '<video src="' + escapeHtml(asset.url) + '" muted preload="metadata"></video>' : '<img src="' + escapeHtml(asset.url) + '" alt="" loading="lazy" />') + '</div><div class="media-library-card__details"><strong>' + escapeHtml(asset.filename) + '</strong><small>' + escapeHtml(asset.relativePath || asset.filename) + '</small></div><div class="media-library-card__actions"><button type="button" class="button-secondary" data-action="media-reveal" data-relative-path="' + escapeHtml(asset.relativePath || asset.filename) + '" data-pack-id="' + escapeHtml(pack.id) + '">Locate</button><button type="button" class="button-secondary" data-action="media-delete" data-relative-path="' + escapeHtml(asset.relativePath || asset.filename) + '" data-pack-id="' + escapeHtml(pack.id) + '">Delete</button></div></article>').join("") : '<p class="content-pack-empty">No media files in this pack yet.</p>') + '</div>' : !pack.isBaseGame && category === "characters" ? '<button type="button" data-action="pack-new-item">+ Add character</button>' : !pack.isBaseGame && category === "locations" ? '<button type="button" data-action="pack-new-item">+ Add location</button>' : !pack.isBaseGame && category === "scenes" ? '<button type="button" data-action="pack-new-item">+ Add scene</button>' : !pack.isBaseGame && category === "activities" ? '<button type="button" data-action="pack-new-item">+ Add activity</button>' : !pack.isBaseGame && category === "quests" ? '<button type="button" data-action="pack-new-item">+ Add quest</button>' : "",
    category === "media" ? "" : itemMarkup,
    category === "media" ? "" : (["characters", "locations", "scenes", "activities", "quests"].includes(category) ? '<p class="content-pack-browser__hint">Select an item to edit its data.</p>' : '<p class="content-pack-browser__hint">Content editing for this category will be added next.</p>'),
    '</div></section></main>',
  ].join("");
}


export function renderQuestStringEntryEditor(value, index, type, items = []) {
  const labels = { associatedNpcId: "Character ID", associatedLocation: "Location ID", tag: "Tag" };
  const control = type === "associatedNpcId" || type === "associatedLocation"
    ? renderReferenceSelect("questReference", labels[type], items, value).replace('name="questReference"', 'data-quest-entry-value')
    : '<input data-quest-entry-value type="text" value="' + escapeHtml(value ?? "") + '" placeholder="' + labels[type] + '" />';
  return '<article class="scene-block-editor" data-quest-string-entry="' + type + '">' +
    '<div class="scene-block-editor__heading"><strong>' + labels[type] + ' ' + (index + 1) + '</strong><button type="button" class="button-secondary" data-quest-entry-remove>Remove</button></div>' +
    control +
    '</article>';
}

export function renderSceneChoiceEditor(choice, index, options = {}) {
  return '<article class="scene-choice-editor__item" data-scene-choice-editor>' +
    '<div class="scene-block-editor__heading"><strong>Choice ' + (index + 1) + '</strong><button type="button" class="button-secondary" data-choice-remove>Remove choice</button></div>' +
    '<div class="scene-block-fields">' +
    '<label><span>Choice ID</span><input data-choice-field="id" value="' + escapeHtml(choice.id ?? "") + '" /></label>' +
    '<label><span>Button text</span><input data-choice-field="text" value="' + escapeHtml(choice.text ?? "") + '" /></label>' +
    renderSceneDestinationSelect(choice.destination, options, "data-choice-destination", "destination") +
    '</div></article>';
}

const EFFECT_TYPE_OPTIONS = [
  ["influence","Influence"],["stat","Stat"],["stat_modifier","Stat modifier"],["money","Money"],
  ["item","Inventory item"],["attribute","Attribute"],["attribute_modifier","Attribute modifier"],
  ["skill","Skill"],["skill_modifier","Skill modifier"],["story_flag","Set story flag"],
  ["remove_story_flag","Remove story flag"],["game_variable","Game variable"],["scene_variable","Scene variable"],
  ["relationship","Relationship"],["relationship_modifier","Relationship modifier"],
];
const EFFECT_MODIFIER_TYPES_FOR_EDITOR = new Set(["stat_modifier","attribute_modifier","skill_modifier","relationship_modifier"]);
export function renderSceneEffectEditor(effect = {}, index = 0, options = {}) {
  const type = effect.type || "money";
  const known = ["type","target","value","operation","duration","stacking","stackingKey"];
  if (type === "scene_variable") known.push("key");
  if (type === "relationship" || type === "relationship_modifier") known.push("target");
  const extra = Object.fromEntries(Object.entries(effect).filter(([key]) => !known.includes(key)));
  const field = (name,label,value,inputType="text",step="") => '<label><span>'+label+'</span><input data-effect-field="'+name+'" type="'+inputType+'" value="'+escapeHtml(value ?? "")+'"'+(step?' step="'+step+'"':'')+' /></label>';
  const select = (name,label,items,value) => '<label><span>'+label+'</span><select data-effect-field="'+name+'">'+(value && !items.some((item)=>item.id===value)?'<option value="'+escapeHtml(value)+'" selected>Missing reference: '+escapeHtml(value)+'</option>':'')+items.map((item)=>'<option value="'+escapeHtml(item.id)+'"'+(item.id===value?' selected':'')+'>'+escapeHtml(item.label || item.id)+'</option>').join("")+'</select></label>';
  const optionsFor = (values) => values.map((id)=>({id,label:id.replaceAll("_"," ")}));
  const stats = options.stats ?? optionsFor(["mood","hygiene"]);
  const attributes = options.attributes ?? [];
  const metrics = options.relationshipMetrics ?? [];
  const influences = options.influences ?? [];
  const characters = options.characters ?? [];
  let fields = "";
  if (type === "money") fields = '<p class="content-pack-browser__hint">Changes the player money. Use a negative value to spend money.</p>'+field("value","Amount",effect.value ?? 0,"number","any");
  else if (type === "influence") fields = select("target","Influence",influences,effect.target)+ '<label><span>Operation</span><select data-effect-field="operation"><option value="add"'+((effect.operation??"add")==="add"?' selected':'')+'>Add / remove intensity</option><option value="set"'+(effect.operation==="set"?' selected':'')+'>Set intensity</option></select></label>'+field("value","Intensity",effect.value ?? 1,"number","any")+durationFields(effect);
  else if (type === "stat" || type === "stat_modifier") fields = select("target","Stat",stats,effect.target || "mood")+field("value","Value",effect.value ?? 0,"number","any")+(type==="stat_modifier"?modifierFields(effect):"");
  else if (type === "attribute" || type === "attribute_modifier") fields = select("target","Attribute",attributes,effect.target || attributes[0]?.id)+field("value","Value",effect.value ?? 0,"number","any")+(type==="attribute_modifier"?modifierFields(effect):"");
  else if (type === "skill" || type === "skill_modifier") fields = field("target","Skill ID",effect.target ?? "")+field("value","Value",effect.value ?? 0,"number","any")+(type==="skill_modifier"?modifierFields(effect):"");
  else if (type === "item") fields = field("target","Item ID",effect.target ?? "")+field("value","Quantity (whole number)",effect.value ?? 1,"number","1");
  else if (type === "story_flag") fields = field("target","Flag ID",effect.target ?? "")+'<label><span>Flag value</span><select data-effect-field="booleanValue"><option value="true"'+(effect.value!==false?' selected':'')+'>True</option><option value="false"'+(effect.value===false?' selected':'')+'>False</option></select></label>';
  else if (type === "remove_story_flag") fields = field("target","Flag ID",effect.target ?? "");
  else if (type === "game_variable") fields = field("target","Variable ID",effect.target ?? "")+'<label><span>Operation</span><select data-effect-field="operation"><option value="add"'+((effect.operation??"add")==="add"?' selected':'')+'>Add</option><option value="set"'+(effect.operation==="set"?' selected':'')+'>Set</option></select></label>'+field("value","Value",effect.value ?? 0,"number","any");
  else if (type === "scene_variable") fields = field("key","Scene variable ID",effect.key ?? "")+'<label><span>Value type</span><select data-effect-field="valueType"><option value="string"'+(typeof effect.value==="string"?' selected':'')+'>Text</option><option value="number"'+(typeof effect.value==="number"?' selected':'')+'>Number</option><option value="boolean"'+(typeof effect.value==="boolean"?' selected':'')+'>True / false</option></select></label>'+field("sceneValue","Value",effect.value ?? "");
  else if (type === "relationship" || type === "relationship_modifier") fields = select("characterId","Character",characters,effect.target?.characterId)+select("metric","Relationship metric",metrics,effect.target?.metric || metrics[0]?.id)+field("value","Value",effect.value ?? 0,"number","any")+(type==="relationship_modifier"?modifierFields(effect):"");
  else fields = '<p class="content-pack-browser__hint">Unsupported effect type. Its data is preserved in the additional properties JSON.</p>';
  return '<article class="scene-effect-editor" data-scene-effect><div class="scene-effect-editor__heading"><strong>Effect '+(index+1)+'</strong><button type="button" class="button-secondary" data-effect-remove>Remove effect</button></div><label><span>Effect type</span><select data-effect-type>'+EFFECT_TYPE_OPTIONS.map(([id,label])=>'<option value="'+id+'"'+(id===type?' selected':'')+'>'+label+'</option>').join("")+(EFFECT_TYPE_OPTIONS.some(([id])=>id===type)?"":'<option value="'+escapeHtml(type)+'" selected>Unsupported: '+escapeHtml(type)+'</option>')+'</select></label><div class="scene-effect-editor__fields">'+fields+(effect.duration && type !== "influence" && !EFFECT_MODIFIER_TYPES_FOR_EDITOR.has(type) && type !== "scene_variable" ? durationFields(effect) : "")+'</div><details class="scene-block-extra"><summary>Additional properties (JSON)</summary><textarea data-effect-extra rows="4" spellcheck="false">'+escapeHtml(JSON.stringify(extra,null,2))+'</textarea></details></article>';
}
function durationFields(effect, allowInstant = true) {
  const duration = effect.duration ?? { type: "permanent" };
  return '<div class="scene-effect-editor__duration"><label><span>Duration</span><select data-effect-field="durationType">'+(allowInstant?'<option value="instant"'+(duration.type==="instant"?' selected':'')+'>Instant</option>':'')+'<option value="temporary"'+(duration.type==="temporary"?' selected':'')+'>Temporary</option><option value="permanent"'+(duration.type!=="instant"&&duration.type!=="temporary"?' selected':'')+'>Permanent</option></select></label><label><span>Days (temporary only)</span><input data-effect-field="durationDays" type="number" min="1" step="1" value="'+escapeHtml(duration.days ?? 1)+'" /></label></div>';
}
function modifierFields(effect) {
  return durationFields(effect, false)+'<div class="scene-effect-editor__modifier"><label><span>Stacking</span><select data-effect-field="stacking">'+["stack","refresh","replace","ignore"].map((id)=>'<option value="'+id+'"'+((effect.stacking??"stack")===id?' selected':'')+'>'+id+'</option>').join("")+'</select></label><label><span>Stacking key (optional)</span><input data-effect-field="stackingKey" value="'+escapeHtml(effect.stackingKey ?? "")+'" /></label></div>';
}

export function renderSceneDestinationSelect(destination, options = {}, attribute, key = "") {
  const scenes = options.scenes ?? [];
  const currentSceneId = options.currentSceneId ?? "";
  const target = destination && typeof destination === "object" ? destination : {};
  const allowSceneJump = options.allowSceneJump === true;
  const currentScene = scenes.find((scene) => scene.id === currentSceneId);
  const targetSceneId = target.sceneId || currentSceneId;
  const targetScene = scenes.find((scene) => scene.id === targetSceneId);
  const isSceneOnlyTarget = Boolean(target.sceneId && target.sceneId !== currentSceneId && !target.blockId);
  const targetBlockExists = (targetScene?.blocks ?? []).some((block) => block.id === target.blockId);
  const selected = isSceneOnlyTarget
    ? JSON.stringify({ sceneId: target.sceneId })
    : target.blockId && !target.sceneId
      ? JSON.stringify({ blockId: target.blockId })
      : "";
  const values = ['<option value="">Select a destination…</option>'];
  if (selected && (isSceneOnlyTarget ? !allowSceneJump || !targetScene : !targetBlockExists)) {
    values.push('<option value="' + escapeHtml(selected) + '" selected>Unavailable destination: ' + escapeHtml([target.sceneId, target.blockId].filter(Boolean).join(" / ")) + '</option>');
  }
  for (const block of currentScene?.blocks ?? []) {
    const value = JSON.stringify({ blockId: block.id });
    values.push('<option value="' + escapeHtml(value) + '"' + (value === selected ? " selected" : "") + '>Current scene · ' + escapeHtml(block.id) + '</option>');
  }
  if (allowSceneJump) {
    for (const scene of scenes) {
      if (scene.id === currentSceneId) continue;
      const value = JSON.stringify({ sceneId: scene.id });
      values.push('<option value="' + escapeHtml(value) + '"' + (value === selected ? " selected" : "") + '>Launch scene · ' + escapeHtml(scene.label || scene.id) + '</option>');
    }
  }
  return '<label><span>Destination</span><select ' + attribute + '="' + escapeHtml(key) + '">' + values.join("") + '</select></label>';
}

export function renderCheckModifierEditor(modifier = {}, index = 0) {
  return '<article class="scene-block-editor" data-check-modifier><div class="scene-block-editor__heading"><strong>Situational modifier ' + (index + 1) + '</strong><button type="button" class="button-secondary" data-check-modifier-remove>Remove</button></div><div class="content-item-editor__grid"><label><span>Modifier ID</span><input data-check-modifier-field="id" value="' + escapeHtml(modifier.id ?? "") + '" placeholder="cover_bonus" /></label><label><span>Value</span><input data-check-modifier-field="value" type="number" step="any" value="' + escapeHtml(modifier.value ?? 0) + '" /></label></div></article>';
}

function renderSequentialDestination(block, options) {
  const hasNext = Object.hasOwn(block, "next");
  const selected = !hasNext ? "__implicit__" : block.next === null ? "null" : JSON.stringify(block.next);
  const rendered = renderSceneDestinationSelect(block.next, options, "data-block-sequential-next", "next");
  const start = rendered.indexOf("<select ");
  const end = rendered.indexOf("</select>", start);
  const available = rendered.slice(rendered.indexOf(">", start) + 1, end).replace('<option value="">Select a destination…</option>', "");
  const choices = [
    '<option value="__implicit__"' + (selected === "__implicit__" ? " selected" : "") + '>Continue to the next block in order</option>',
    '<option value="null"' + (selected === "null" ? " selected" : "") + '>Stop this branch</option>',
  ];
  return '<div class="scene-block-fields"><label><span>Next block</span><select data-block-sequential-next>' + choices.join("") + available + '</select></label><small>Choose an explicit destination, keep the natural order, or stop the branch.</small></div>';
}

export function renderSceneBlockEditor(block, index = 0, count = 1, options = {}) {
  const type = block.type || "unknown";
  const known = {
    text: ["id","type","content","speaker","next"], media: ["id","type","mediaType","src","alt","controls","autoplay","action","waitForContinue","next"],
    choice: ["id","type","choices"], condition: ["id","type","condition","trueNext","falseNext"],
    check: ["id","type","check"], effect: ["id","type","effects","effectSource","next"],
    jump: ["id","type","destination"], end: ["id","type","message"],
  }[type] ?? ["id","type"];
  const extra = Object.fromEntries(Object.entries(block).filter(([key]) => !known.includes(key)));
  const field = (name,label,value,inputType="text") => '<label><span>'+label+'</span><input data-block-field="'+name+'" type="'+inputType+'" value="'+escapeHtml(value ?? "")+'" /></label>';
  const textareaField = (name,label,value,rows=4) => '<label><span>'+label+'</span><textarea data-block-field="'+name+'" rows="'+rows+'" spellcheck="true">'+escapeHtml(value ?? "")+'</textarea></label>';
  const jsonField = (name,label,value,fallback={}) => '<label><span>'+label+'</span><textarea data-block-json="'+name+'" rows="5" spellcheck="false">'+escapeHtml(JSON.stringify(value ?? fallback,null,2))+'</textarea></label>';
  const destinationFields = (prefix,destination={}) => '<div class="scene-block-fields">'+renderSceneDestinationSelect(destination,options,"data-block-destination",prefix)+'</div>';
  let editor="";
  if(type==="text") {
    const speakerOptions = ["narrator","npc","player"];
    const speakerListId = "scene-speakers-" + index;
    editor = '<div class="scene-block-fields">' +
      textareaField("content","Text content",block.content ?? "",5) +
      '<label><span>Speaker</span><input data-block-field="speaker" list="'+speakerListId+'" value="'+escapeHtml(block.speaker ?? "")+'" placeholder="narrator, npc, player or custom label" /><datalist id="'+speakerListId+'">'+speakerOptions.map((speaker)=>'<option value="'+speaker+'"></option>').join("")+'</datalist><small>Use a standard speaker or enter a custom label.</small></label>' +
      '</div>' + renderSequentialDestination(block, options);
  }
  else if(type==="media") editor='<div class="scene-block-fields"><label><span>Media type</span><select data-block-field="mediaType"><option value="image"'+(block.mediaType!=="video"?' selected':'')+'>Image</option><option value="video"'+(block.mediaType==="video"?' selected':'')+'>Video</option></select></label>'+field("src","Media file",block.src ?? "")+'<div class="content-image-editor" data-image-picker data-scene-media-picker><div class="content-image-editor__preview"><img data-image-preview src="'+escapeHtml(block.src?.startsWith("data:image/")?block.src:block.src?.startsWith("assets/library/")?"across-asset://library/"+encodeURIComponent(block.src.slice("assets/library/".length)):block.src?"/"+block.src:"")+'" alt="Scene media preview"'+(block.mediaType==="video"||!block.src?" hidden":"")+' /><span data-image-placeholder'+(block.mediaType==="video"||block.src?" hidden":"")+' >No image selected</span></div><div class="content-image-editor__controls"><button type="button" class="button-secondary" data-image-select'+""+'>Choose media</button><button type="button" class="button-secondary" data-image-remove'+(block.src?"":" disabled")+' >Remove image</button><p class="content-pack-browser__hint">Select an image or video from the shared media library. Files are stored once in the game assets folder.</p></div></div>'+field("alt","Alternative text",block.alt ?? "")+'<label><span>Action</span><select data-block-field="action"><option value=""'+(!block.action?' selected':'')+'>Show media</option><option value="hide"'+(block.action==="hide"?' selected':'')+'>Hide media</option></select></label><label class="scene-block-checkbox"><input data-block-field="controls" type="checkbox"'+(block.controls !== false?' checked':'')+' /> Show video controls</label><label class="scene-block-checkbox"><input data-block-field="autoplay" type="checkbox"'+(block.autoplay?' checked':'')+' /> Autoplay</label><label class="scene-block-checkbox"><input data-block-field="waitForContinue" type="checkbox"'+(block.waitForContinue?' checked':'')+' /> Wait for continue</label></div>' + renderSequentialDestination(block,options);
  else if(type==="choice"){const choices=Array.isArray(block.choices)?block.choices:[];editor='<div class="scene-choice-editor"><div class="scene-choice-editor__heading"><strong>Responses</strong><button type="button" class="button-secondary" data-choice-add>Add response</button></div>'+choices.map((choice,i)=>renderSceneChoiceEditor(choice,i,options)).join("")+'</div>';}
  else if(type==="condition"){const c=block.condition ?? {};editor=renderConditionFields(c,options)+'<h4>If true</h4>'+destinationFields("true",block.trueNext)+'<h4>If false</h4>'+destinationFields("false",block.falseNext);}
  else if(type==="check"){const c=block.check ?? {};const attrs=options.attributes ?? [];const modifiers=Array.isArray(c.modifiers)?c.modifiers:[];editor='<div class="scene-block-fields"><label><span>Attribute</span><select data-block-field="attributeId">'+(c.attributeId&&!attrs.some((item)=>item.id===c.attributeId)?'<option value="'+escapeHtml(c.attributeId)+'" selected>Unknown: '+escapeHtml(c.attributeId)+'</option>':'')+attrs.map((item)=>'<option value="'+escapeHtml(item.id)+'"'+(c.attributeId===item.id?' selected':'')+'>'+escapeHtml(item.label)+'</option>').join('')+'</select></label>'+field("skillId","Skill ID (optional)",c.skillId ?? "")+field("difficulty","Difficulty",c.difficulty ?? 0,"number")+field("context","Context ID (optional)",c.context ?? "")+'</div><section class="scene-block-list"><div class="scene-block-list__heading"><div><strong>Situational bonuses / penalties</strong><p>Adjusts this D100 roll only. Does not change the character.</p></div><button type="button" class="button-secondary" data-check-modifier-add>Add modifier</button></div><div data-check-modifier-list>'+modifiers.map((modifier,index)=>renderCheckModifierEditor(modifier,index)).join('')+'</div></section><h4>On success</h4>'+destinationFields("success",c.successNext)+'<h4>On failure</h4>'+destinationFields("failure",c.failureNext);}
  else if(type==="effect"){const effects=Array.isArray(block.effects)?block.effects:[];editor='<div class="scene-effect-list" data-scene-effect-list>'+effects.map((effect,i)=>renderSceneEffectEditor(effect,i,options)).join("")+'</div><button type="button" class="button-secondary" data-effect-add>Add effect</button>'+jsonField("effectSource","Effect source (optional JSON object)",block.effectSource,{})+renderSequentialDestination(block,options);}
  else if(type==="jump") editor='<div class="scene-block-fields">'+renderSceneDestinationSelect(block.destination,{...options,allowSceneJump:true},"data-block-destination","destination")+'</div>';
  else if(type==="end") editor=field("message","Ending message (optional)",block.message ?? "");
  else editor='<textarea name="sceneBlock" rows="9" spellcheck="false" aria-label="Block JSON">'+escapeHtml(JSON.stringify(block,null,2))+'</textarea>';
  return '<article class="scene-block-editor" data-scene-block data-block-type="'+escapeHtml(type)+'"><div class="scene-block-editor__heading"><div><strong>Block '+(index+1)+' · '+escapeHtml(type)+'</strong> <small data-block-status></small></div><div><button type="button" class="button-secondary" data-block-toggle aria-expanded="true">Collapse</button> <button type="button" class="button-secondary" data-block-up="'+index+'"'+(index===0?' disabled':'')+'>↑</button> <button type="button" class="button-secondary" data-block-down="'+index+'"'+(index===count-1?' disabled':'')+'>↓</button> <button type="button" class="button-secondary" data-block-duplicate>Duplicate</button> <button type="button" class="button-secondary" data-block-remove="'+index+'">Remove</button></div></div><div class="scene-block-editor__body"><ul class="scene-block-issues" data-block-issues hidden></ul>'+field("id","Block ID",block.id ?? "")+editor+(['text','media','choice','condition','check','effect','jump','end'].includes(type)?'<details class="scene-block-extra"><summary>Additional properties (JSON)</summary><textarea data-block-extra rows="5" spellcheck="false">'+escapeHtml(JSON.stringify(extra,null,2))+'</textarea></details>':'')+'</div></article>';
}

export function renderSceneVariableEditor(key = "", value = "", index = 0) {
  const type = typeof value === "boolean" ? "boolean" : typeof value === "number" ? "number" : "string";
  const displayValue = type === "boolean" ? String(value) : String(value ?? "");
  return '<article class="scene-block-editor" data-scene-variable><div class="scene-block-editor__heading"><strong>Variable ' + (index + 1) + '</strong><button type="button" class="button-secondary" data-scene-variable-remove>Remove</button></div><div class="content-item-editor__grid"><label><span>Variable ID</span><input data-scene-variable-key value="' + escapeHtml(key) + '" placeholder="interaction_count" /></label><label><span>Value type</span><select data-scene-variable-type><option value="string"' + (type === "string" ? " selected" : "") + '>Text</option><option value="number"' + (type === "number" ? " selected" : "") + '>Number</option><option value="boolean"' + (type === "boolean" ? " selected" : "") + '>True / false</option></select></label><label><span>Value</span><input data-scene-variable-value value="' + escapeHtml(displayValue) + '" /></label></div></article>';
}


const AUTO_TRIGGER_EVENT_TYPES = [
  "quest.completed", "scene.started", "scene.choice-selected",
  "scene.check-resolved", "scene.completed", "activity.completed",
  "location.visited", "relationship.changed", "item.obtained",
  "effect.applied", "skill-check.resolved", "time.period-ended",
  "time.advanced", "time.day-advanced",
];

export function renderAutoTriggerMatchEntry(path = "", value = "") {
  const serialized = JSON.stringify(value);
  return '<article class="scene-block-editor" data-auto-trigger-match-entry><div class="content-item-editor__grid"><label><span>Payload property</span><input data-auto-trigger-match-path value="' + escapeHtml(path) + '" placeholder="questId or source.npcId" /></label><label><span>Expected value (JSON)</span><input data-auto-trigger-match-value value="' + escapeHtml(serialized ?? '""') + '" placeholder="JSON value, e.g. &quot;hello&quot;, 42, true" /></label></div><div class="scene-block-editor__heading"><span></span><button type="button" class="button-secondary" data-auto-trigger-match-remove>Remove filter</button></div></article>';
}

export function renderAutoTriggerStep(step = {}, index = 0) {
  const options = AUTO_TRIGGER_EVENT_TYPES.map((type) =>
    '<option value="' + type + '"' + (step.eventType === type ? " selected" : "") + '>' + type + '</option>'
  ).join("");
  const unknown = step.eventType && !AUTO_TRIGGER_EVENT_TYPES.includes(step.eventType)
    ? '<option value="' + escapeHtml(step.eventType) + '" selected>' + escapeHtml(step.eventType) + ' (custom)</option>' : "";
  const filters = Object.entries(step.match ?? {}).map(([path, value]) => renderAutoTriggerMatchEntry(path, value)).join("");
  return '<article class="scene-block-editor" data-auto-trigger-step><div class="scene-block-editor__heading"><strong>Event ' + (index + 1) + '</strong><button type="button" class="button-secondary" data-auto-trigger-step-remove>Remove</button></div><div class="content-item-editor__grid"><label><span>Event type</span><select data-auto-trigger-event required>' + unknown + options + '</select></label></div><section class="scene-block-list"><div class="scene-block-list__heading"><div><h4>Payload filters</h4><p>Optional. Only matching events count. Use a dotted path for nested properties; the value must be valid JSON.</p></div><button type="button" class="button-secondary" data-auto-trigger-match-add>Add filter</button></div><div data-auto-trigger-match-list>' + filters + '</div></section></article>';
}

export function renderAutoTriggerCondition(condition = {}, index = 0, options = {}) {
  return '<article class="scene-block-editor" data-auto-trigger-condition><div class="scene-block-editor__heading"><strong>State condition ' + (index + 1) + '</strong><button type="button" class="button-secondary" data-auto-trigger-condition-remove>Remove condition</button></div>' + renderConditionFields(condition, options) + '</article>';
}

export function renderAutoTriggerEntry(trigger = {}, index = 0, options = {}) {
  const steps = (trigger.steps ?? []).map((step, stepIndex) => renderAutoTriggerStep(step, stepIndex)).join("");
  const conditions = (trigger.conditions ?? []).map((condition, conditionIndex) => renderAutoTriggerCondition(condition, conditionIndex, options)).join("");
  const scheduleOptions = (type, values, selectedValues) => (values ?? []).map((item) => {
    const checked = !selectedValues || selectedValues.includes("*") || selectedValues.includes(item.id);
    return '<label class="content-item-editor__checkbox"><input type="checkbox" data-auto-trigger-schedule="' + type + '" value="' + escapeHtml(item.id) + '"' + (checked ? " checked" : "") + ' /><span>' + escapeHtml(item.label) + '</span></label>';
  }).join("");
  const days = scheduleOptions("days", options.weekdays, trigger.availability?.days);
  const periods = scheduleOptions("periods", options.periods, trigger.availability?.periods);
  return '<article class="scene-block-editor" data-auto-trigger><div class="scene-block-editor__heading"><strong>Automatic trigger ' + (index + 1) + '</strong><button type="button" class="button-secondary" data-auto-trigger-remove>Remove trigger</button></div><div class="content-item-editor__grid"><label><span>Trigger ID</span><input data-auto-trigger-id value="' + escapeHtml(trigger.id ?? "") + '" placeholder="after_quest_chain" required /></label><label><span>Priority</span><input data-auto-trigger-priority type="number" min="0" step="1" value="' + escapeHtml(trigger.priority ?? 0) + '" /></label><label><span>Maximum sequence duration (periods, optional)</span><input data-auto-trigger-window type="number" min="1" step="1" value="' + escapeHtml(trigger.withinPeriods ?? "") + '" /></label><label><span>Delay after matching sequence (days, optional)</span><input data-auto-trigger-delay type="number" min="1" step="1" value="' + escapeHtml(trigger.delayDays ?? "") + '" /></label><label><span>Validity after delay (periods, optional)</span><input data-auto-trigger-validity type="number" min="1" step="1" value="' + escapeHtml(trigger.validForPeriods ?? "") + '" /></label><label><span>Reactivation cooldown (periods, optional)</span><input data-auto-trigger-cooldown type="number" min="1" step="1" value="' + escapeHtml(trigger.cooldownPeriods ?? "") + '" /></label><label class="content-item-editor__checkbox"><input type="checkbox" data-auto-trigger-repeatable' + (trigger.repeatable === true ? " checked" : "") + ' /><span>Allow this scene to trigger again after it has been visited</span></label></div><section class="scene-block-list"><div class="scene-block-list__heading"><div><h3>Allowed schedule</h3><p>Leave every option selected to allow any day and period. Uncheck specific days or periods to restrict when the scene may launch.</p></div></div><div class="content-item-editor__grid"><fieldset><legend>Days</legend>' + days + '</fieldset><fieldset><legend>Periods</legend>' + periods + '</fieldset></div></section><section class="scene-block-list"><div class="scene-block-list__heading"><div><h3>Required event sequence</h3><p>Events must occur in this order. The last event is the one that activates the scene.</p></div><button type="button" class="button-secondary" data-auto-trigger-step-add>Add event</button></div><div data-auto-trigger-steps>' + steps + '</div></section><section class="scene-block-list"><div class="scene-block-list__heading"><div><h3>Additional state conditions</h3><p>These conditions are checked against the current game state when the event sequence is completed.</p></div><button type="button" class="button-secondary" data-auto-trigger-condition-add>Add condition</button></div><div data-auto-trigger-condition-list>' + conditions + '</div></section></article>';
}

export function renderSceneEditor(pack, scene = null) {
  const definition = scene ? { ...scene } : { id: "", title: "", blocks: [{ id: "text_start", type: "text", content: "" }] };
  delete definition.source;
  const blocks = Array.isArray(definition.blocks) ? definition.blocks : [];
  const advanced = { ...definition };
  for (const key of ["id","title","blocks","startBlockId","unavailableChoiceBehavior","interaction"]) delete advanced[key];
  const interaction = definition.interaction ?? {};
  const npcOptions = getReferenceItems(pack, "characters");
  const currentSceneId = definition.id || "__current_scene__";
  const sceneReferencesById = new Map();
  for (const entry of pack.references?.scenes ?? []) {
    if (entry?.id) sceneReferencesById.set(entry.id, { ...entry, blocks: entry.blocks ?? [] });
  }
  for (const item of pack.categories?.scenes ?? []) {
    const referencedScene = item.definition ?? item;
    if (!referencedScene?.id) continue;
    sceneReferencesById.set(referencedScene.id, {
      id: referencedScene.id,
      label: item.title || referencedScene.title || referencedScene.id,
      blocks: (referencedScene.blocks ?? []).map((block) => ({ id: block.id })),
    });
  }
  const currentScene = { id: currentSceneId, label: "Current scene", blocks: blocks.map((block) => ({ id: block.id })) };
  const sceneOptions = { ...(pack.editorOptions ?? {}), currentSceneId, scenes: [...sceneReferencesById.values()].filter((entry) => entry.id !== currentSceneId).concat(currentScene) };
  const blockCards = blocks.map((block,index)=>renderSceneBlockEditor(block,index,blocks.length,sceneOptions)).join("");
  const startBlockOptions = '<option value="">First block (default)</option>' +
    (definition.startBlockId && !blocks.some((block) => block.id === definition.startBlockId)
      ? '<option value="' + escapeHtml(definition.startBlockId) + '" selected>Missing block: ' + escapeHtml(definition.startBlockId) + '</option>'
      : '') +
    blocks.map((block) => '<option value="' + escapeHtml(block.id ?? "") + '"' + (definition.startBlockId === block.id ? ' selected' : '') + '>' + escapeHtml(block.id || '(missing ID)') + '</option>').join("");
  return [
    '<main class="content-packs-screen">',
    '<header class="content-packs-screen__header"><button type="button" class="button-link" data-action="editor-back">Back to scenes</button><div><span class="section-kicker">'+(scene?"EDIT SCENE":"NEW SCENE")+'</span><h1>'+(scene?escapeHtml(scene.title||scene.id):"Create a scene")+'</h1><p>'+escapeHtml(pack.name)+'</p></div></header>',
    '<form class="content-item-editor"><div class="content-item-editor__grid">',
    '<label><span>Scene ID</span><input name="id" type="text" value="'+escapeHtml(definition.id)+'"'+(scene?' readonly':'')+' required /></label>',
    '<label><span>Title</span><input name="title" type="text" value="'+escapeHtml(definition.title)+'" required /></label>',
    '<label><span>Starting block</span><select name="startBlockId">'+startBlockOptions+'</select></label>',
    '</div>',
    '<section class="scene-interaction-editor"><div class="scene-block-list__heading"><div><h2>NPC interaction</h2><p>Turn this scene into an interaction available from an NPC profile.</p></div><label class="scene-block-checkbox"><input type="checkbox" name="hasInteraction"'+(definition.interaction?" checked":"")+' /> Enable interaction</label></div>',
    '<div class="content-item-editor__grid">' + renderReferenceSelect("interactionNpcId", "Character", npcOptions, interaction.npcId, { wildcard: true }) + '<label><span>Interaction title</span><input name="interactionTitle" type="text" value="' + escapeHtml(interaction.title ?? "") + '" /></label><label class="scene-block-checkbox"><input type="checkbox" name="interactionRepeatable"' + (interaction.repeatable !== false ? " checked" : "") + ' /> Repeatable</label></div>',
    '<section class="scene-block-list"><div class="scene-block-list__heading"><div><h3>Availability conditions</h3><p>Every condition must be true before this interaction is offered.</p></div><button type="button" class="button-secondary" data-scene-interaction-condition-add>Add condition</button></div><div data-scene-interaction-condition-list>' + (interaction.availableWhen ?? []).map((condition,index) => renderQuestEntryEditor(condition,index,"startingCondition",pack.editorOptions)).join("") + '</div></section>',
    '<section class="scene-block-list"><div class="scene-block-list__heading"><div><h3>Initial scene variables</h3><p>Values available to this scene when the interaction starts.</p></div><button type="button" class="button-secondary" data-scene-variable-add>Add variable</button></div><div data-scene-variable-list>' + Object.entries(interaction.initialVariables ?? {}).map(([key,value],index) => renderSceneVariableEditor(key,value,index)).join("") + '</div></section>',
    '</section>',
    '<section class="scene-block-list" data-auto-trigger-list><div class="scene-block-list__heading"><div><h2>Automatic scene triggers</h2><p>Launch this scene when an ordered sequence of domain events occurs, optionally within a time window and with extra state conditions.</p></div><button type="button" class="button-secondary" data-auto-trigger-add>Add trigger</button></div><div data-auto-trigger-entries>' + (definition.autoTriggers ?? []).map((trigger,index) => renderAutoTriggerEntry(trigger,index,pack.editorOptions)).join("") + '</div></section>',
    '<section class="scene-block-list"><div class="scene-block-list__heading"><div><h2>Scene blocks</h2><p>Build the scene from text, media, choices and logic blocks. Reorder blocks as needed.</p><p class="content-pack-browser__hint" data-scene-flow-summary aria-live="polite"></p><ul class="scene-flow-diagnostics" data-scene-flow-diagnostics aria-live="polite" hidden></ul></div><label><span>New block</span><select data-block-new><option value="text">Text</option><option value="media">Show media</option><option value="media_hide">Hide media</option><option value="choice">Choice</option><option value="condition">Condition</option><option value="check">Check</option><option value="effect">Effect</option><option value="jump">Jump</option><option value="end">End</option></select></label><button type="button" data-action="block-add">Add block</button></div><div class="scene-block-tools"><label><span>Find a block</span><input type="search" data-scene-block-search placeholder="Search ID, text or content..." /></label><label><span>Block type</span><select data-scene-block-filter><option value="">All types</option><option value="text">Text</option><option value="media">Media</option><option value="choice">Choice</option><option value="condition">Condition</option><option value="check">Check</option><option value="effect">Effect</option><option value="jump">Jump</option><option value="end">End</option></select></label><label><span>Block status</span><select data-scene-block-status-filter><option value="">All statuses</option><option value="issues">Needs attention</option><option value="reachable">Reachable</option></select></label><span data-scene-block-count aria-live="polite"></span><div><button type="button" class="button-secondary" data-block-collapse-all>Collapse all</button><button type="button" class="button-secondary" data-block-expand-all>Expand all</button></div></div><div data-scene-blocks>'+blockCards+'</div></section>',
    '<details class="content-item-editor__advanced"><summary>Other scene settings (JSON)</summary><textarea name="advanced" rows="12" spellcheck="false">'+escapeHtml(JSON.stringify(advanced,null,2))+'</textarea></details>',
    '<div class="content-item-editor__actions"><button type="submit">'+(scene?"Save changes":"Create scene")+'</button><button type="button" class="button-secondary" data-action="editor-cancel">Cancel</button></div><p class="content-pack-message" data-role="editor-message" role="status" hidden></p></form></main>'
  ].join("");
}

export function renderActivityEditor(pack, activity = null, contentType = "mainActivity") {
  const isMain = contentType === "mainActivity";
  const definition = activity ? { ...activity } : {
    id: "", name: "", description: "",
    ...(isMain ? { locationId: "", subActivityIds: [], requirements: {} } : { durationMinutes: 30, moneyCost: 0, requirements: {}, effects: [] }),
  };
  delete definition.source;
  const known = isMain
    ? ["id", "name", "description", "locationId", "subActivityIds", "requirements", "availability"]
    : ["id", "name", "description", "durationMinutes", "moneyCost", "moneyReward", "requirements", "effects", "sceneId", "image", "availability"];
  const advanced = Object.fromEntries(Object.entries(definition).filter(([key]) => !known.includes(key)));
  const field = (name, label, value, type = "text") => '<label><span>' + label + '</span><input name="' + name + '" type="' + type + '" value="' + escapeHtml(value ?? "") + '" /></label>';
  const requirements = definition.requirements ?? {};
  const locationOptions = getReferenceItems(pack, "locations");
  const subActivityOptions = (pack.references?.activities ?? pack.categories?.activities ?? []).filter((item) => item.contentType === "subActivity").map((item) => ({ id: item.id, label: item.label || item.title || item.id }));
  const sceneOptions = getReferenceItems(pack, "scenes");
  const renderRequirements = () => '<section class="scene-block-list"><div class="scene-block-list__heading"><div><h3>Requirements</h3><p>All configured requirements must be met.</p></div></div>' +
    '<div class="content-item-editor__grid"><label><span>Minimum money (optional)</span><input name="requirementMinimumMoney" type="number" min="0" step="1" value="' + escapeHtml(requirements.minimumMoney ?? "") + '" /></label></div>' +
    '<label><span>Required story flags (one per line)</span><textarea name="requirementFlags" rows="3" spellcheck="false">' + escapeHtml((requirements.requiredFlags ?? []).join("\n")) + '</textarea></label>' +
    '<label><span>Required inventory items (one per line)</span><textarea name="requirementItems" rows="3" spellcheck="false">' + escapeHtml((requirements.requiredItems ?? []).join("\n")) + '</textarea></label></section>';
  const renderAvailability = () => {
    const availability = definition.availability ?? {};
    const days = (pack.editorOptions?.weekdays ?? []).map((item) => item.id);
    const periods = (pack.editorOptions?.periods ?? []).map((item) => item.id);
    const selected = (values, value) => !values || values.includes("*") || values.includes(value);
    const checks = (name, values) => values.map((value) => '<label class="content-item-editor__checkbox"><input type="checkbox" name="' + name + '" value="' + value + '"' + (selected(availability[name], value) ? " checked" : "") + ' /><span>' + value + '</span></label>').join("");
    return '<details class="content-item-editor__advanced"><summary>Availability schedule</summary>' +
      '<label class="content-item-editor__checkbox"><input type="checkbox" name="availabilityEnabled"' + (definition.availability ? " checked" : "") + ' /><span>Restrict when this activity is available</span></label>' +
      '<h4>Days</h4><div class="content-item-editor__grid">' + checks("availabilityDays", days) + '</div>' +
      '<h4>Periods</h4><div class="content-item-editor__grid">' + checks("availabilityPeriods", periods) + '</div>' +
      '<p class="content-pack-browser__hint">When the restriction is disabled, the activity is available every day and period.</p></details>';
  };
  return [
    '<main class="content-packs-screen">',
    '<header class="content-packs-screen__header"><button type="button" class="button-link" data-action="editor-back">Back to activities</button><div><span class="section-kicker">' + (activity ? "EDIT ACTIVITY" : "NEW ACTIVITY") + '</span><h1>' + (activity ? escapeHtml(activity.name || activity.id) : "Create an activity") + '</h1><p>' + escapeHtml(pack.name) + '</p></div></header>',
    '<form class="content-item-editor">',
    !activity ? '<label><span>Activity type</span><select name="contentType"><option value="mainActivity"' + (isMain ? " selected" : "") + '>Main activity</option><option value="subActivity"' + (!isMain ? " selected" : "") + '>Sub-activity</option></select></label>' : '<p class="content-pack-browser__hint">' + (isMain ? "Main activity" : "Sub-activity") + '</p>',
    '<div class="content-item-editor__grid">',
    '<label><span>Activity ID</span><input name="id" type="text" value="' + escapeHtml(definition.id) + '"' + (activity ? " readonly" : "") + ' required /></label>',
    field("name", "Name", definition.name),
    '</div><label><span>Description</span><textarea name="description" rows="3" required>' + escapeHtml(definition.description || "") + '</textarea></label>',
    isMain
      ? '<h3>Main activity configuration</h3><div class="content-item-editor__grid">' + renderReferenceSelect("locationId", "Destination location", locationOptions, definition.locationId, { optional: true }) + '</div>' +
        '<section class="scene-block-list"><div class="scene-block-list__heading"><div><h3>Available sub-activities</h3><p>Select the actions offered by this activity.</p></div></div><div class="content-item-editor__grid">' +
        subActivityOptions.map((item) => '<label class="content-item-editor__checkbox"><input type="checkbox" name="subActivityIds" value="' + escapeHtml(item.id) + '"' + ((definition.subActivityIds ?? []).includes(item.id) ? ' checked' : '') + ' /><span>' + escapeHtml(item.label) + '</span></label>').join("") +
        (subActivityOptions.length ? "" : '<p class="content-pack-browser__hint">Create sub-activities in this pack first.</p>') + '</div></section>'
      : '<h3>Sub-activity configuration</h3><div class="content-item-editor__grid">' + field("durationMinutes", "Duration in minutes", definition.durationMinutes ?? 0, "number") + field("moneyCost", "Money cost", definition.moneyCost ?? 0, "number") + field("moneyReward", "Money reward (optional)", definition.moneyReward ?? "", "number") + renderReferenceSelect("sceneId", "Scene (optional)", sceneOptions, definition.sceneId, { optional: true }) + '<div class="content-image-editor" data-image-picker><div class="content-image-editor__preview"><img data-image-preview src="' + escapeHtml(definition.image?.startsWith("data:image/") ? definition.image : definition.image?.startsWith("assets/library/") ? "across-asset://library/" + encodeURIComponent(definition.image.slice("assets/library/".length)) : definition.image ? "/" + definition.image : "") + '" alt="Activity image preview"' + (definition.image ? "" : " hidden") + ' /><span data-image-placeholder' + (definition.image ? " hidden" : "") + '>No image selected</span></div><div class="content-image-editor__controls"><input type="hidden" name="image" data-image-value value="' + escapeHtml(definition.image ?? "") + '" /><button type="button" class="button-secondary" data-image-select>Choose image</button><button type="button" class="button-secondary" data-image-remove' + (definition.image ? "" : " disabled") + '>Remove image</button><p class="content-pack-browser__hint">PNG, JPG or WEBP · 8 MB maximum. The image is stored once in the shared media library and referenced by its file path.</p></div></div>' + '</div>' + '<section class="scene-block-list"><div class="scene-block-list__heading"><div><h3>Effects</h3><p>Effects applied when this sub-activity is completed.</p></div></div><div class="scene-effect-list" data-activity-effect-list>'+(Array.isArray(definition.effects)?definition.effects:[]).map((effect,index)=>renderSceneEffectEditor(effect,index,{...(pack.editorOptions??{}),characters:pack.references?.characters??pack.categories?.characters??[]})).join("")+'</div><button type="button" class="button-secondary" data-activity-effect-add>Add effect</button></section>',
    renderRequirements(),
    renderAvailability(),
    '<details class="content-item-editor__advanced"><summary>Additional properties (JSON)</summary><p>Only properties not covered by the fields above are stored here.</p><textarea name="advanced" rows="12" spellcheck="false">' + escapeHtml(JSON.stringify(advanced, null, 2)) + '</textarea></details>',
    '<div class="content-item-editor__actions"><button type="submit">' + (activity ? "Save changes" : "Create activity") + '</button><button type="button" class="button-secondary" data-action="editor-cancel">Cancel</button></div>',
    '<p class="content-pack-message" data-role="editor-message" role="status" hidden></p></form></main>'
  ].join("");
}

export function renderConditionFields(condition = {}, options = {}) {
  const categories = options.conditionCategories ?? [];
  const parts = String(condition.path ?? "player.attributes.charisma").split(".");
  const root = parts.shift() || "player";
  const category = categories.find((entry) => entry.id === root) ?? categories[0] ?? { id: root, label: root, properties: [] };
  const path = parts.join(".");
  const properties = category.properties ?? [];
  const selectedProperty = properties.find((entry) => entry.path === path);
  const propertyOptions = properties.map((entry, index) => '<option value="' + escapeHtml(entry.path) + '"' + (entry.path === path || (!selectedProperty && !path && index === 0) ? ' selected' : '') + '>' + escapeHtml(entry.label) + '</option>').join("");
  const missingProperty = path && !selectedProperty ? '<option value="' + escapeHtml(path) + '" selected>Unavailable: ' + escapeHtml(path) + '</option>' : '';
  const emptyProperty = properties.length ? '' : '<option value="" selected disabled>No properties available in this category</option>';
  const property = selectedProperty ?? properties[0] ?? { path: "", valueType: "number", values: [] };
  const operator = condition.operator ?? (root === "storyFlags" ? "hasFlag" : property.valueType === "number" ? "gte" : "eq");
  const operators = root === "storyFlags" ? ["hasFlag", "notHasFlag"] : property.valueType === "number" ? ["eq", "ne", "gt", "gte", "lt", "lte"] : ["eq", "ne"];
  const operatorLabels = { eq: "Equals", ne: "Does not equal", gt: "Greater than", gte: "At least", lt: "Less than", lte: "At most", hasFlag: "Flag is set", notHasFlag: "Flag is not set" };
  const operatorOptions = operators.map((item) => '<option value="' + item + '"' + (operator === item ? ' selected' : '') + '>' + operatorLabels[item] + '</option>').join("");
  const rawValue = condition.value === undefined ? "" : String(condition.value);
  let valueControl = '';
  if (!["hasFlag", "notHasFlag"].includes(operator)) {
    const values = property.values ?? [];
    if (values.length) {
      valueControl = '<label><span>Value</span><select data-condition-value>' + values.map((entry) => '<option value="' + escapeHtml(entry.value) + '"' + (String(entry.value) === rawValue ? ' selected' : '') + '>' + escapeHtml(entry.label ?? entry.value) + '</option>').join("") + '</select></label>';
    } else if (property.valueType === "boolean") {
      valueControl = '<label><span>Value</span><select data-condition-value><option value="true"' + (rawValue === "true" ? ' selected' : '') + '>True</option><option value="false"' + (rawValue === "false" ? ' selected' : '') + '>False</option></select></label>';
    } else if (property.valueType === "number") {
      valueControl = '<label><span>Value</span><input data-condition-value type="number" step="any" value="' + escapeHtml(rawValue) + '" /></label>';
    } else {
      valueControl = '<label><span>Value</span><input data-condition-value type="text" value="' + escapeHtml(rawValue) + '" /></label>';
    }
  }
  return '<div class="condition-fields" data-condition-editor><div class="content-item-editor__grid">' +
    '<label><span>State category</span><select data-condition-root>' + categories.map((entry) => '<option value="' + escapeHtml(entry.id) + '"' + (entry.id === root ? ' selected' : '') + '>' + escapeHtml(entry.label) + '</option>').join("") + '</select></label>' +
    '<label><span>Property</span><select data-condition-path>' + missingProperty + emptyProperty + propertyOptions + '</select></label>' +
    '<label><span>Comparison</span><select data-condition-operator>' + operatorOptions + '</select></label>' + valueControl +
    '</div></div>';
}

export function renderQuestEntryEditor(entry, index, type, options = {}) {
  const labels = {
    objective: "Objective", stage: "Stage", startingCondition: "Starting condition",
    startTrigger: "Start trigger", completionCondition: "Completion condition",
    failureCondition: "Failure condition", reward: "Reward",
    consequence: "Completion consequence", abandonConsequence: "Abandonment consequence",
  };
  const label = labels[type] || "Entry";
  const jsonField = (name, title, value, fallback) => '<label><span>' + title + '</span><textarea data-quest-field="' + name + '" rows="4" spellcheck="false">' + escapeHtml(JSON.stringify(value ?? fallback, null, 2)) + '</textarea></label>';
  const renderIdSelect = (name, label, items, value, optional = false) => '<label><span>' + label + '</span><select data-quest-field="' + name + '">' +
    (optional ? '<option value="">None</option>' : '') +
    (value && !items.some((item) => item.id === value) ? '<option value="' + escapeHtml(value) + '" selected>Missing reference: ' + escapeHtml(value) + '</option>' : '') +
    items.map((item) => '<option value="' + escapeHtml(item.id) + '"' + (item.id === value ? ' selected' : '') + '>' + escapeHtml(item.label || item.id) + '</option>').join("") +
    '</select></label>';
  const renderCondition = (condition = {}) => '<div class="quest-condition-editor" data-quest-condition>' + renderConditionFields(condition, options) + '</div>';
  const renderConditionList = (fieldName, title, values = []) =>
    '<section class="scene-block-list"><div class="scene-block-list__heading"><strong>' + title + '</strong><button type="button" class="button-secondary" data-quest-condition-add="' + fieldName + '">Add condition</button></div><div data-quest-condition-list="' + fieldName + '">' +
    values.map((condition, conditionIndex) => '<article class="scene-block-editor"><div class="scene-block-editor__heading"><strong>Condition ' + (conditionIndex + 1) + '</strong><button type="button" class="button-secondary" data-quest-condition-remove>Remove</button></div>' + renderCondition(condition, conditionIndex) + '</article>').join("") +
    '</div></section>';
  if (["startingCondition","completionCondition","failureCondition"].includes(type)) {
    return '<article class="scene-block-editor" data-quest-entry="' + type + '"><div class="scene-block-editor__heading"><strong>' + label + ' ' + (index + 1) + '</strong><button type="button" class="button-secondary" data-quest-entry-remove>Remove</button></div>' + renderCondition(entry) + '</article>';
  }
  if (["reward","consequence","abandonConsequence"].includes(type)) {
    const effect = entry.type === "money" && entry.target === undefined ? { ...entry, target: "money" } : entry;
    return '<article class="scene-block-editor" data-quest-entry="' + type + '"><div class="scene-block-editor__heading"><strong>' + label + ' ' + (index + 1) + '</strong><button type="button" class="button-secondary" data-quest-entry-remove>Remove</button></div><div class="scene-effect-list" data-quest-effect-list>' + renderSceneEffectEditor(effect, index, options) + '</div></article>';
  }
  if (type === "objective") {
    const isEvent = (entry.type ?? (entry.eventType ? "event" : "condition")) === "event";
    const known = ["id","title","description","stageId","type","eventType","match","condition","optional","hidden","requiredCount","progressPerEvent","conditions","revealWhen","recordDecision","setVariable"];
    const extra = Object.fromEntries(Object.entries(entry).filter(([key]) => !known.includes(key)));
    return '<article class="scene-block-editor" data-quest-entry="objective"><div class="scene-block-editor__heading"><strong>Objective ' + (index + 1) + '</strong><button type="button" class="button-secondary" data-quest-entry-remove>Remove</button></div>' +
      '<div class="content-item-editor__grid"><label><span>ID</span><input data-quest-field="id" value="' + escapeHtml(entry.id ?? "") + '" /></label><label><span>Title</span><input data-quest-field="title" value="' + escapeHtml(entry.title ?? "") + '" /></label>' + renderIdSelect("stageId", "Stage", options.stages ?? [], entry.stageId) + '<label><span>Type</span><select data-quest-field="type"><option value="condition"' + (!isEvent ? " selected" : "") + '>Condition</option><option value="event"' + (isEvent ? " selected" : "") + '>Event</option></select></label></div>' +
      '<label><span>Description</span><textarea data-quest-field="description" rows="2">' + escapeHtml(entry.description ?? "") + '</textarea></label>' +
      '<div class="content-item-editor__grid"><label><span>Required count (optional)</span><input data-quest-field="requiredCount" type="number" min="1" step="1" value="' + escapeHtml(entry.requiredCount ?? "") + '" /></label><label><span>Progress per event (optional)</span><input data-quest-field="progressPerEvent" type="number" min="1" step="1" value="' + escapeHtml(entry.progressPerEvent ?? "") + '" /></label><label class="content-item-editor__checkbox"><input data-quest-field="optional" type="checkbox"' + (entry.optional ? " checked" : "") + ' /><span>Optional objective</span></label><label class="content-item-editor__checkbox"><input data-quest-field="hidden" type="checkbox"' + (entry.hidden ? " checked" : "") + ' /><span>Hidden until revealed</span></label></div>' +
      '<details class="content-item-editor__advanced" open><summary>' + (isEvent ? "Event matching" : "Completion condition") + '</summary>' +
      (isEvent ? '<div class="content-item-editor__grid"><label><span>Event type</span><input data-quest-field="eventType" value="' + escapeHtml(entry.eventType ?? "") + '" placeholder="scene.started" /></label></div>' + jsonField("match","Event match (JSON object)",entry.match,{}) : '<section class="scene-block-list"><h4>Completion condition</h4>' + renderCondition(entry.condition ?? {}) + '</section>') +
      renderConditionList("conditions","Additional conditions",entry.conditions ?? []) +
      renderConditionList("revealWhen","Reveal conditions (used when hidden)",entry.revealWhen ?? []) +
      jsonField("recordDecision","Record decision (optional JSON object)",entry.recordDecision,{}) +
      jsonField("setVariable","Set quest variable (optional JSON object)",entry.setVariable,{}) +
      '</details><details class="content-item-editor__advanced"><summary>Additional properties (JSON)</summary><textarea data-quest-extra rows="4" spellcheck="false">' + escapeHtml(JSON.stringify(extra,null,2)) + '</textarea></details></article>';
  }
  if (type === "stage") {
    const known = ["id","title","objectiveIds","objectiveMode","nextStageId","branches","triggers","effects","unlockQuestIds"];
    const extra = Object.fromEntries(Object.entries(entry).filter(([key]) => !known.includes(key)));
    return '<article class="scene-block-editor" data-quest-entry="stage"><div class="scene-block-editor__heading"><strong>Stage ' + (index + 1) + '</strong><button type="button" class="button-secondary" data-quest-entry-remove>Remove</button></div>' +
      '<div class="content-item-editor__grid"><label><span>ID</span><input data-quest-field="id" value="' + escapeHtml(entry.id ?? "") + '" /></label><label><span>Title</span><input data-quest-field="title" value="' + escapeHtml(entry.title ?? "") + '" /></label>' +
      '<label><span>Objectives</span><select data-quest-field="objectiveIds" multiple size="4">' +
      (entry.objectiveIds ?? []).filter((id) => !(options.objectives ?? []).some((item) => item.id === id)).map((id) => '<option value="' + escapeHtml(id) + '" selected>Missing reference: ' + escapeHtml(id) + '</option>').join("") +
      (options.objectives ?? []).map((item) => '<option value="' + escapeHtml(item.id) + '"' + ((entry.objectiveIds ?? []).includes(item.id) ? ' selected' : '') + '>' + escapeHtml(item.label || item.id) + '</option>').join("") +
      '</select></label><label><span>Objective completion mode</span><select data-quest-field="objectiveMode"><option value="independent"' + (entry.objectiveMode !== "sequential" ? " selected" : "") + '>Independent</option><option value="sequential"' + (entry.objectiveMode === "sequential" ? " selected" : "") + '>Sequential</option></select></label>' +
      renderIdSelect("nextStageId", "Next stage (optional)", options.stages ?? [], entry.nextStageId, true) + '</div>' +
      '<section class="scene-block-list" data-quest-branches><div class="scene-block-list__heading"><div><strong>Conditional branches</strong><p>Checked in order when this stage is complete. The first matching branch wins.</p></div><button type="button" class="button-secondary" data-quest-branch-add>Add branch</button></div><div data-quest-branch-list>' +
      (entry.branches ?? []).map((branch, branchIndex) => '<article class="scene-block-editor" data-quest-branch><div class="scene-block-editor__heading"><strong>Branch ' + (branchIndex + 1) + '</strong><button type="button" class="button-secondary" data-quest-branch-remove>Remove</button></div><div class="content-item-editor__grid"><label><span>Branch ID</span><input data-branch-field="id" value="' + escapeHtml(branch.id ?? "") + '" /></label>' + renderIdSelect("branchNextStageId", "Next stage", options.stages ?? [], branch.nextStageId, true).replace('data-quest-field="branchNextStageId"', 'data-branch-field="nextStageId"') + '</div><div class="scene-block-list"><div class="scene-block-list__heading"><strong>All conditions must match</strong><button type="button" class="button-secondary" data-quest-branch-condition-add>Add condition</button></div><div data-quest-branch-condition-list>' + (branch.conditions ?? []).map((condition, conditionIndex) => '<article class="scene-block-editor"><div class="scene-block-editor__heading"><strong>Condition ' + (conditionIndex + 1) + '</strong><button type="button" class="button-secondary" data-quest-branch-condition-remove>Remove</button></div>' + renderCondition(condition, conditionIndex) + '</article>').join("") + '</div></div></article>').join("") +
      '</div></section>' +
      '<section class="scene-block-list" data-quest-stage-triggers><div class="scene-block-list__heading"><div><strong>On stage entry</strong><p>Scenes launched automatically when the player enters this stage.</p></div><button type="button" class="button-secondary" data-quest-trigger-add>Add scene</button></div><div data-quest-trigger-list>' +
      (entry.triggers ?? []).map((trigger, triggerIndex) => '<article class="scene-block-editor" data-quest-trigger><div class="scene-block-editor__heading"><strong>Scene trigger ' + (triggerIndex + 1) + '</strong><button type="button" class="button-secondary" data-quest-trigger-remove>Remove</button></div>' + renderIdSelect("triggerSceneId", "Scene to launch", options.scenes ?? [], trigger.sceneId).replace('data-quest-field="triggerSceneId"', 'data-trigger-field="sceneId"') + '</article>').join("") +
      '</div></section>' +
      '<section class="scene-block-list"><div class="scene-block-list__heading"><strong>Unlock quests when this stage completes</strong></div><label><span>Quests to unlock</span><select data-quest-unlock-ids multiple size="5">' + (entry.unlockQuestIds ?? []).filter((id) => !(options.quests ?? []).some((item) => item.id === id)).map((id) => '<option value="' + escapeHtml(id) + '" selected>Missing reference: ' + escapeHtml(id) + '</option>').join("") + (options.quests ?? []).map((item) => '<option value="' + escapeHtml(item.id) + '"' + ((entry.unlockQuestIds ?? []).includes(item.id) ? ' selected' : '') + '>' + escapeHtml(item.label || item.id) + '</option>').join("") + '</select></label></section>' +
      '<section class="scene-block-list"><div class="scene-block-list__heading"><strong>Stage effects</strong><button type="button" class="button-secondary" data-quest-effect-add>Add effect</button></div><div class="scene-effect-list" data-quest-effect-list>' + (entry.effects ?? []).map((effect,i)=>renderSceneEffectEditor(effect,i,options)).join("") + '</div></section>' +
      '<details class="content-item-editor__advanced"><summary>Additional properties (JSON)</summary><textarea data-quest-extra rows="4" spellcheck="false">' + escapeHtml(JSON.stringify(extra,null,2)) + '</textarea></details></article>';
  }
  return '<article class="scene-block-editor" data-quest-entry="' + type + '">' +
    '<div class="scene-block-editor__heading"><strong>' + label + ' ' + (index + 1) + '</strong><button type="button" class="button-secondary" data-quest-entry-remove>Remove</button></div>' +
    '<textarea data-quest-entry-json rows="6" spellcheck="false">' + escapeHtml(JSON.stringify(entry, null, 2)) + '</textarea></article>';
}


export function renderQuestEditor(pack, quest = null) {
  const definition = quest ? { ...quest } : {
    id: "", title: "", description: "", category: "personal", priority: 1,
    allowAbandon: true, startingConditions: [], startTriggers: [], objectives: [],
    stages: [], completionConditions: [], failureConditions: [], rewards: [],
    consequences: [], associatedNpcIds: [], associatedLocations: [], tags: [],
  };
  delete definition.source;
  const fields = ["id","title","description","category","priority","allowAbandon","startStageId","deadline",
    "startingConditions","startTriggers","objectives","stages","completionConditions","failureConditions",
    "rewards","consequences","abandonConsequences","associatedNpcIds","associatedLocations","tags"];
  const advanced = Object.fromEntries(Object.entries(definition).filter(([key]) => !fields.includes(key)));
  const stageOptions = (definition.stages ?? []).map((entry) => ({ id: entry.id, label: entry.title || entry.id }));
  const objectiveOptions = (definition.objectives ?? []).map((entry) => ({ id: entry.id, label: entry.title || entry.id }));
  const questOptions = (pack.references?.quests ?? pack.categories?.quests ?? []).filter((item) => item.id !== definition.id).map((item) => ({ id: item.id, label: item.label || item.title || item.id }));
  const sceneOptions = getReferenceItems(pack, "scenes");
  const field = (name,label,value,type="text") => '<label><span>' + label + '</span><input name="' + name + '" type="' + type + '" value="' + escapeHtml(value ?? "") + '" /></label>';
  const json = (name,label,value,fallback,array=false) => '<label><span>' + label + '</span><textarea name="' + name + '" rows="' + (array ? 8 : 4) + '" spellcheck="false">' + escapeHtml(JSON.stringify(value ?? fallback,null,2)) + '</textarea></label>';
  return [
    '<main class="content-packs-screen">',
    '<header class="content-packs-screen__header"><button type="button" class="button-link" data-action="editor-back">Back to quests</button><div><span class="section-kicker">' + (quest ? "EDIT QUEST" : "NEW QUEST") + '</span><h1>' + (quest ? escapeHtml(quest.title || quest.id) : "Create a quest") + '</h1><p>' + escapeHtml(pack.name) + '</p></div></header>',
    '<form class="content-item-editor"><div class="content-item-editor__grid">',
    '<label><span>Quest ID</span><input name="id" type="text" value="' + escapeHtml(definition.id) + '"' + (quest ? " readonly" : "") + ' required /></label>', field("title","Title",definition.title),
    '<label><span>Category</span><select name="category">' + (pack.editorOptions?.questCategories ?? []).map((item) => '<option value="' + escapeHtml(item.id) + '"' + (definition.category === item.id ? " selected" : "") + '>' + escapeHtml(item.label) + '</option>').join("") + '</select></label>', field("priority","Priority",definition.priority,"number"),
    '</div><label><span>Description</span><textarea name="description" rows="3" required>' + escapeHtml(definition.description || "") + '</textarea></label>',
    '<div class="content-item-editor__grid">' + renderReferenceSelect("startStageId","Starting stage (optional)",stageOptions,definition.startStageId,{optional:true}) + '</div>',
    '<details class="content-item-editor__advanced"><summary>Quest deadline (optional)</summary><p>Choose either a duration from the moment the quest starts or a fixed in-game date.</p>',
    '<label><span>Deadline type</span><select name="deadlineMode"><option value=""' + (!definition.deadline ? " selected" : "") + '>No deadline</option><option value="duration"' + (definition.deadline?.durationPeriods ? " selected" : "") + '>Duration</option><option value="date"' + (definition.deadline?.date ? " selected" : "") + '>Fixed date</option></select></label>',
    '<div class="content-item-editor__grid">' + field("deadlineDurationPeriods","Duration (periods)",definition.deadline?.durationPeriods ?? "", "number") + field("deadlineYear","Year",definition.deadline?.date?.year ?? "", "number") + field("deadlineDayOfSeason","Day of season (1–28)",definition.deadline?.date?.dayOfSeason ?? "", "number") + '</div>',
    '<div class="content-item-editor__grid"><label><span>Season</span><select name="deadlineSeason">' + (pack.editorOptions?.seasons ?? []).map((season) => '<option value="' + escapeHtml(season.id) + '"' + (definition.deadline?.date?.season === season.id ? " selected" : "") + '>' + escapeHtml(season.label) + '</option>').join("") + '</select></label><label><span>Period</span><select name="deadlinePeriodIndex">' + (pack.editorOptions?.periods ?? []).map((period,index) => '<option value="' + index + '"' + ((definition.deadline?.periodIndex ?? 0) === index ? " selected" : "") + '>' + escapeHtml(period.label) + '</option>').join("") + '</select></label></div>',
    '<label class="scene-block-checkbox"><input name="deadlinePauseWhileSuspended" type="checkbox"' + (definition.deadline?.pauseWhileSuspended ? " checked" : "") + ' /> Pause deadline while quest is suspended</label></details>',
    '<label class="scene-block-checkbox"><input name="allowAbandon" type="checkbox"' + (definition.allowAbandon !== false ? " checked" : "") + ' /> Player can abandon this quest</label>',
    '<details class="content-item-editor__advanced" open><summary>Quest progression</summary><p>Objectives and stages define the quest progression. Stages, branches, scene triggers, conditions and effects use structured editors. Only uncommon extension properties remain in JSON.</p>',
    '<div class="scene-choice-editor"><div class="scene-choice-editor__heading"><strong>Stages</strong><button type="button" class="button-secondary" data-quest-entry-add="stage">Add stage</button></div><div data-quest-entry-list="stage">' + definition.stages.map((entry,index) => renderQuestEntryEditor(entry,index,"stage",{...pack.editorOptions,stages:stageOptions,objectives:objectiveOptions,quests:questOptions,scenes:sceneOptions})).join("") + '</div></div>',
    '<div class="scene-choice-editor"><div class="scene-choice-editor__heading"><strong>Objectives</strong><button type="button" class="button-secondary" data-quest-entry-add="objective">Add objective</button></div><div data-quest-entry-list="objective">' + definition.objectives.map((entry,index) => renderQuestEntryEditor(entry,index,"objective",{...pack.editorOptions,stages:stageOptions,objectives:objectiveOptions,quests:questOptions,scenes:sceneOptions})).join("") + '</div></div>',
    '<div class="scene-choice-editor"><div class="scene-choice-editor__heading"><strong>Starting conditions</strong><button type="button" class="button-secondary" data-quest-entry-add="startingCondition">Add</button></div><div data-quest-entry-list="startingCondition">' + (definition.startingConditions || []).map((entry,index) => renderQuestEntryEditor(entry,index,"startingCondition",pack.editorOptions)).join("") + '</div></div>',
    '<div class="scene-choice-editor"><div class="scene-choice-editor__heading"><strong>Start triggers</strong><button type="button" class="button-secondary" data-quest-entry-add="startTrigger">Add</button></div><div data-quest-entry-list="startTrigger">' + (definition.startTriggers || []).map((entry,index) => renderQuestEntryEditor(entry,index,"startTrigger")).join("") + '</div></div>',
    '<div class="scene-choice-editor"><div class="scene-choice-editor__heading"><strong>Completion conditions</strong><button type="button" class="button-secondary" data-quest-entry-add="completionCondition">Add</button></div><div data-quest-entry-list="completionCondition">' + (definition.completionConditions || []).map((entry,index) => renderQuestEntryEditor(entry,index,"completionCondition",pack.editorOptions)).join("") + '</div></div>',
    '<div class="scene-choice-editor"><div class="scene-choice-editor__heading"><strong>Failure conditions</strong><button type="button" class="button-secondary" data-quest-entry-add="failureCondition">Add</button></div><div data-quest-entry-list="failureCondition">' + (definition.failureConditions || []).map((entry,index) => renderQuestEntryEditor(entry,index,"failureCondition",pack.editorOptions)).join("") + '</div></div>',
    '</details><details class="content-item-editor__advanced"><summary>Rewards, consequences and links</summary>',
    '<div class="scene-choice-editor"><div class="scene-choice-editor__heading"><strong>Rewards</strong><button type="button" class="button-secondary" data-quest-entry-add="reward">Add</button></div><div data-quest-entry-list="reward">' + (definition.rewards || []).map((entry,index) => renderQuestEntryEditor(entry,index,"reward")).join("") + '</div></div>',
    '<div class="scene-choice-editor"><div class="scene-choice-editor__heading"><strong>Completion consequences</strong><button type="button" class="button-secondary" data-quest-entry-add="consequence">Add</button></div><div data-quest-entry-list="consequence">' + (definition.consequences || []).map((entry,index) => renderQuestEntryEditor(entry,index,"consequence")).join("") + '</div></div>',
    '<div class="scene-choice-editor"><div class="scene-choice-editor__heading"><strong>Abandonment consequences</strong><button type="button" class="button-secondary" data-quest-entry-add="abandonConsequence">Add</button></div><div data-quest-entry-list="abandonConsequence">' + (definition.abandonConsequences || []).map((entry,index) => renderQuestEntryEditor(entry,index,"abandonConsequence")).join("") + '</div></div>',
    '<div class="scene-choice-editor"><div class="scene-choice-editor__heading"><strong>Associated characters</strong><button type="button" class="button-secondary" data-quest-string-add="associatedNpcId">Add</button></div><div data-quest-string-list="associatedNpcId">' + (definition.associatedNpcIds || []).map((entry,index) => renderQuestStringEntryEditor(entry,index,"associatedNpcId",getReferenceItems(pack,"characters"))).join("") + '</div></div>',
    '<div class="scene-choice-editor"><div class="scene-choice-editor__heading"><strong>Associated locations</strong><button type="button" class="button-secondary" data-quest-string-add="associatedLocation">Add</button></div><div data-quest-string-list="associatedLocation">' + (definition.associatedLocations || []).map((entry,index) => renderQuestStringEntryEditor(entry,index,"associatedLocation",getReferenceItems(pack,"locations"))).join("") + '</div></div>',
    '<div class="scene-choice-editor"><div class="scene-choice-editor__heading"><strong>Tags</strong><button type="button" class="button-secondary" data-quest-string-add="tag">Add</button></div><div data-quest-string-list="tag">' + (definition.tags || []).map((entry,index) => renderQuestStringEntryEditor(entry,index,"tag")).join("") + '</div></div>',
    '</details><details class="content-item-editor__advanced"><summary>Additional properties (JSON)</summary><textarea name="advanced" rows="10" spellcheck="false">' + escapeHtml(JSON.stringify(advanced,null,2)) + '</textarea></details>',
    '<div class="content-item-editor__actions"><button type="submit">' + (quest ? "Save changes" : "Create quest") + '</button><button type="button" class="button-secondary" data-action="editor-cancel">Cancel</button></div>',
    '<p class="content-pack-message" data-role="editor-message" role="status" hidden></p></form></main>',
  ].join("");
}


export function renderMediaLibraryScreen(assets = [], message = null, packId = null, packName = "") {
  const packOptions = [...new Set(assets.map((asset) => asset.readOnly ? "base_game" : asset.packId).filter(Boolean))]
    .sort((a, b) => a.localeCompare(b))
    .map((id) => '<option value="' + escapeHtml(id) + '">' + (id === "base_game" ? "Base game" : escapeHtml(id)) + '</option>')
    .join("");
  const cards = assets.length ? assets.map((asset) => {
    const sourcePackId = asset.readOnly ? "base_game" : (asset.packId || "");
    const searchable = [asset.filename, asset.relativePath, sourcePackId].join(" ").toLowerCase();
    return '<article class="media-library-card" data-media-card data-media-type="' + asset.mediaType + '" data-media-size="' + asset.size + '" data-pack-id="' + escapeHtml(sourcePackId) + '" data-search="' + escapeHtml(searchable) + '">' +
      (!asset.readOnly && packId ? '<label class="media-library-card__select"><input type="checkbox" data-media-select aria-label="Select ' + escapeHtml(asset.filename) + '" /><span>Select</span></label>' : '') +
      '<div class="media-library-card__preview">' +
      (asset.mediaType === "video" ? '<video src="' + escapeHtml(asset.url) + '" muted preload="metadata"></video>' : '<img src="' + escapeHtml(asset.url) + '" alt="" loading="lazy" />') +
      '</div><div class="media-library-card__details"><strong>' + escapeHtml(asset.filename) + '</strong><small>' + (asset.mediaType === "video" ? "Video" : "Image") + ' · ' + (asset.size / 1024 / 1024).toFixed(2) + ' MB · ' + (asset.readOnly ? "Base game" : escapeHtml(asset.packId || "")) + ' · ' + escapeHtml(asset.relativePath || asset.filename) + '</small><small class="media-library-card__metadata" data-media-metadata>Loading metadata…</small></div><div class="media-library-card__actions"><button type="button" class="button-secondary" data-action="media-reveal" data-filename="' + escapeHtml(asset.filename) + '" data-relative-path="' + escapeHtml(asset.relativePath || asset.filename) + '" data-pack-id="' + escapeHtml(asset.packId || "") + '">Locate</button>' + (!asset.readOnly && packId ? '<button type="button" class="button-secondary" data-action="media-delete" data-filename="' + escapeHtml(asset.filename) + '" data-relative-path="' + escapeHtml(asset.relativePath || asset.filename) + '" data-pack-id="' + escapeHtml(asset.packId || "") + '">Delete</button>' : '') + '</div></article>';
  }).join("") : '<p class="content-pack-empty">No media files found.</p>';
  const filters = '<div class="media-library-filters"><label><span>Search files</span><input type="search" data-media-search placeholder="Filename or folder…" /></label><label><span>Media type</span><select data-media-type-filter><option value="all">All media</option><option value="image">Images</option><option value="video">Videos</option></select></label>' +
    (!packId ? '<label><span>Source pack</span><select data-media-pack-filter><option value="all">All packs</option>' + packOptions + '</select></label>' : '') +
    '<label><span>Sort by</span><select data-media-sort><option value="name">Name</option><option value="size">File size</option><option value="dimensions">Resolution</option><option value="duration">Duration</option></select></label>' +
    '<label><span>Order</span><select data-media-sort-direction><option value="asc">Ascending</option><option value="desc">Descending</option></select></label>' +
    '<button type="button" class="button-secondary" data-action="media-filter-reset">Reset filters</button></div>';
  return '<main class="content-packs-screen"><header class="content-packs-screen__header"><button type="button" class="button-link" data-action="media-back">Back to content</button><div><span class="section-kicker">ASSET MANAGEMENT</span><h1>' + (packId ? escapeHtml(packName || packId) + " media library" : "Global media library") + '</h1><p>' + (packId ? "Assets stored in this pack only. Adding files here does not affect other packs." : "Read-only overview of media shipped with the game and media stored in every installed pack. Selecting an existing file never creates a duplicate.") + '</p></div>' + (packId ? '<button type="button" data-action="media-add" data-pack-id="' + escapeHtml(packId) + '">Add media to pack</button>' : '') + '</header>' +
    (message ? '<p class="content-pack-message content-pack-message--' + (message.success ? "success" : "error") + '">' + escapeHtml(message.text) + '</p>' : '') +
    '<section class="media-library"><div class="content-packs-screen__section-heading"><div><span class="section-kicker">' + (packId ? "PACK ASSETS" : "ALL ASSETS") + '</span><h2>Library</h2></div><div class="media-library-view-controls"><span class="content-pack-count" data-media-count>' + assets.length + '</span><div class="media-library-view-toggle" role="group" aria-label="Media layout">' +
    '<button type="button" class="is-active" data-media-view="grid" aria-pressed="true" aria-label="Grid view" title="Grid view">Grid</button>' +
    '<button type="button" data-media-view="list" aria-pressed="false" aria-label="List view" title="List view">List</button></div></div></div>' +
    filters + (packId ? '<div class="media-library-selection" data-media-selection><span data-media-selection-count>0 selected</span><div><button type="button" class="button-secondary" data-action="media-select-visible">Select visible</button><button type="button" class="button-secondary" data-action="media-clear-selection">Clear</button><button type="button" class="button-secondary" data-action="media-delete-selected" disabled>Delete selected</button></div></div>' : '') + '<p class="content-pack-empty" data-media-no-results hidden>No media matches these filters.</p><div class="media-library-grid">' + cards + '</div><nav class="media-library-pagination" data-media-pagination aria-label="Media library pages" hidden><span data-media-page-info></span><div><button type="button" class="button-secondary" data-action="media-page-prev" disabled>Previous</button><button type="button" class="button-secondary" data-action="media-page-next">Next</button></div></nav></section></main>';
}

export function renderMediaImportDialog(pack = null, assets = [], folders = []) {
  const categoryTypes = { scenes: "scenes", characters: "characters", locations: "locations", activities: "activities" };
  const contentFolders = Object.entries(categoryTypes).flatMap(([type, category]) =>
    (pack?.categories?.[category] ?? []).map((item) => ({ type, id: item.id, label: item.title || item.name || item.label || item.id, kind: "content" }))
  );
  const knownIds = new Set(contentFolders.map((item) => item.type + "/" + item.id));
  const customFolders = folders
    .filter((folder) => categoryTypes[folder.type] && /^[a-z][a-z0-9_-]*$/.test(folder.id) && !knownIds.has(folder.type + "/" + folder.id))
    .map((folder) => ({ type: folder.type, id: folder.id, label: folder.id, kind: "custom" }));
  const options = [...contentFolders, ...customFolders].map((item) =>
    '<option data-existing-folder-option data-content-type="' + item.type + '" value="' + escapeHtml(item.id) + '">' +
    escapeHtml(item.kind === "custom" ? item.id + " (custom folder)" : item.label + " (" + item.id + ")") + '</option>'
  ).join("");
  return '<div class="media-picker-backdrop" data-media-import-dialog><form class="media-picker media-import-form" data-role="media-import-form" role="dialog" aria-modal="true" aria-label="Add media"><header><div><span class="section-kicker">PACK MEDIA</span><h2>Add media</h2></div><button type="button" class="button-secondary" data-action="media-import-close">Close</button></header><label><span>Media type</span><select name="mediaType" required><option value="scenes">Scenes</option><option value="characters">Characters</option><option value="locations">Locations</option><option value="activities">Activities</option><option value="portraits">Portraits (hero)</option></select></label><div data-folder-controls><label><span>Use an existing content ID or folder</span><select name="existingFolderId"><option value="">Do not use an existing ID or folder</option>' + options + '</select></label><label><span>Or enter an ID manually</span><input name="folderId" type="text" placeholder="e.g. kitchen_coffee" pattern="[a-z][a-z0-9_-]*" /></label></div><p class="content-pack-browser__hint">Choose an existing content ID or a custom folder, or enter a new folder ID manually. Leave both fields empty to use the type folder directly.</p><div class="media-picker__actions"><button type="submit">Choose file and add</button></div></form></div>';
}
export function renderMediaPicker(assets = [], mediaType = "image", packId = null) {
  const filtered = assets.filter((asset) => mediaType === "any" || asset.mediaType === mediaType);
  const preview = filtered[0];
  const previewMarkup = preview
    ? (preview.mediaType === "video"
      ? '<video class="media-picker-preview__media" src="' + escapeHtml(preview.url) + '" controls muted preload="metadata"></video>'
      : '<img class="media-picker-preview__media" src="' + escapeHtml(preview.url) + '" alt="' + escapeHtml(preview.filename) + '" />')
    : '<p class="content-pack-empty">Select a media item to preview it.</p>';
  const cards = filtered.map((asset, index) =>
    '<button type="button" class="media-picker-card' + (index === 0 ? ' is-previewing' : '') + '" data-action="media-pick" data-filename="' + escapeHtml(asset.filename) + '" data-media-type="' + escapeHtml(asset.mediaType) + '" data-path="' + escapeHtml(asset.path) + '" data-url="' + escapeHtml(asset.url) + '" aria-pressed="' + (index === 0 ? 'true' : 'false') + '">' +
    (asset.mediaType === "video" ? '<video src="' + escapeHtml(asset.url) + '" muted preload="metadata"></video>' : '<img src="' + escapeHtml(asset.url) + '" alt="" loading="lazy" />') +
    '<span>' + escapeHtml(asset.filename) + '</span></button>'
  ).join("");
  return '<div class="media-picker-backdrop" data-media-picker><section class="media-picker" role="dialog" aria-modal="true" aria-label="Choose media"><header><div><span class="section-kicker">MEDIA LIBRARY</span><h2>Choose existing media</h2></div><button type="button" class="button-secondary" data-action="media-picker-close">Close</button></header><div class="media-picker__actions">' + (packId && packId !== "base_game" ? '<button type="button" data-action="media-picker-add">Add media to this pack</button>' : '') + '<span>' + filtered.length + ' available</span></div><div class="media-picker-layout"><aside class="media-picker-preview"><span class="section-kicker">PREVIEW</span><div class="media-picker-preview__stage">' + previewMarkup + '</div><p class="media-picker-preview__name" data-media-preview-name>' + escapeHtml(preview?.filename || "") + '</p><small>Click an item to use it.</small></aside><div class="media-picker-grid">' + (cards || '<p class="content-pack-empty">No compatible media in the library yet.</p>') + '</div></div></section></div>';
}
