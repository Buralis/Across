import { escapeHtml } from "../components/escapeHtml.js";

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
          "<span>" + escapeHtml(pack.id) + " · v" + escapeHtml(pack.version ?? "unknown") + "</span>",
          '</div><span class="content-pack-status ' + (pack.valid ? "is-valid" : "is-invalid") + '">' + (pack.valid ? "Valid" : "Needs attention") + "</span></div>",
          '<p class="content-pack-card__author">By ' + escapeHtml(pack.author) + "</p>",
          pack.description ? '<p class="content-pack-card__description">' + escapeHtml(pack.description) + "</p>" : "",
          '<div class="content-pack-card__counts">' + counts.map((count) => "<span>" + count + "</span>").join("") + "</div>",
          pack.errors.length ? '<details class="content-pack-errors"><summary>' + pack.errors.length + " issue(s)</summary><ul>" + pack.errors.map((error) => "<li>" + escapeHtml(error) + "</li>").join("") + "</ul></details>" : "",
          '<button type="button" class="content-pack-open" data-action="pack-open" data-pack-id="' + escapeHtml(pack.id) + '">Open pack</button>',
          "</article>",
        ].join("");
      }).join("")
    : '<p class="content-pack-empty">No content packs installed yet. Create one to start organizing your own content.</p>';

  return [
    '<main class="content-packs-screen">',
    '<header class="content-packs-screen__header"><button type="button" class="button-link" data-action="packs-back">Main Menu</button><div><span class="section-kicker">CONTENT MANAGEMENT</span><h1>Content Packs</h1><p>Create and manage optional content packs for Across.</p></div></header>',
    '<section class="content-packs-screen__layout"><div class="content-pack-list"><div class="content-packs-screen__section-heading"><div><span class="section-kicker">INSTALLED CONTENT</span><h2>Your packs</h2></div><span class="content-pack-count">' + packs.length + "</span></div>" + cards + "</div>",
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

export function renderContentPackBrowser(pack, category = "characters") {
  const categories = Object.entries(CATEGORY_LABELS).map(([id, label]) => {
    const count = pack.categories[id]?.length ?? 0;
    return '<button type="button" class="content-pack-category' + (category === id ? " is-active" : "") + '" data-action="pack-category" data-category="' + id + '">' + label + '<span>' + count + '</span></button>';
  }).join("");
  const items = pack.categories[category] ?? [];
  const itemMarkup = items.length
    ? items.map((item) => '<article class="content-pack-item"><div><h3>' + escapeHtml(item.title) + '</h3><p>' + escapeHtml(item.subtitle || item.id) + '</p><small>' + escapeHtml(item.filename) + '</small></div><span class="content-pack-item__id">' + escapeHtml(item.id) + '</span></article>').join("")
    : '<p class="content-pack-empty">No ' + escapeHtml(CATEGORY_LABELS[category].toLowerCase()) + ' in this pack yet.</p>';

  return [
    '<main class="content-packs-screen">',
    '<header class="content-packs-screen__header"><button type="button" class="button-link" data-action="browser-back">All packs</button><div><span class="section-kicker">CONTENT PACK</span><h1>' + escapeHtml(pack.name) + '</h1><p>' + escapeHtml(pack.description || pack.id) + '</p></div></header>',
    '<section class="content-pack-browser">',
    '<nav class="content-pack-categories" aria-label="Content categories">' + categories + '</nav>',
    '<div class="content-pack-browser__content"><div class="content-packs-screen__section-heading"><div><span class="section-kicker">PACK CONTENT</span><h2>' + escapeHtml(CATEGORY_LABELS[category]) + '</h2></div><span class="content-pack-count">' + items.length + '</span></div>',
    itemMarkup,
    '<p class="content-pack-browser__hint">Content editing will be available here in the next step.</p>',
    '</div></section></main>',
  ].join("");
}
