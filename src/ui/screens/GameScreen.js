import { escapeHtml } from "../components/escapeHtml.js";
import { resolveAssetSource } from "../components/resolveAssetSource.js";

const ATTRIBUTES = [
  ["strength", "Strength"],
  ["endurance", "Endurance"],
  ["intelligence", "Intelligence"],
  ["perception", "Perception"],
  ["charisma", "Charisma"],
  ["self_control", "Self-Control"],
];

const ACTIVITY_ICONS = {
  activity_stay_home: "⌂",
  activity_go_to_gym: "↗",
  activity_visit_riverside_bar: "◉",
  activity_go_to_work: "▦",
  activity_pass_time: "◷",
};

function formatDuration(minutes) {
  if (minutes === 0) {
    return "No time";
  }
  const hours = Math.floor(minutes / 60);
  const remainingMinutes = minutes % 60;
  return [
    ...(hours > 0 ? [`${hours}h`] : []),
    ...(remainingMinutes > 0 || hours === 0 ? [`${remainingMinutes}m`] : []),
  ].join(" ");
}

function formatAttribute(value) {
  return Number.isInteger(value) ? String(value) : String(Number(value.toFixed(1)));
}


function renderVisualCard({
  className = "",
  image = null,
  fallback = "○",
  eyebrow = "",
  title,
  description = "",
  metadata = "",
  actionAttributes = "",
  interactive = true,
}) {
  return `
    <article
      class="visual-card ${className} ${interactive ? "is-interactive" : "is-unavailable"}"
      ${actionAttributes}
      ${interactive ? 'role="button" tabindex="0"' : ""}
      ${interactive ? `aria-label="${escapeHtml(title)}"` : ""}
    >
      <div class="visual-card__media">
        ${
          image
            ? `<img src="${escapeHtml(resolveAssetSource(image))}" alt="" />`
            : `<span class="visual-card__fallback">${escapeHtml(fallback)}</span>`
        }
      </div>

      <div class="visual-card__content">
        ${eyebrow ? `<span class="visual-card__eyebrow">${escapeHtml(eyebrow)}</span>` : ""}
        <h3>${escapeHtml(title)}</h3>
        ${description ? `<p>${escapeHtml(description)}</p>` : ""}
        ${
          metadata
            ? `<div class="visual-card__metadata">${metadata}</div>`
            : ""
        }
        ${interactive ? '<span class="visual-card__arrow" aria-hidden="true">→</span>' : ""}
      </div>
    </article>
  `;
}


function renderPortrait(state, portrait) {
  const playerName = `${state.player?.firstName ?? "Player"} ${state.player?.lastName ?? ""}`.trim();

  const layers = Array.isArray(portrait?.layers)
    ? portrait.layers
    : [];

  const hasImage = layers.length > 0;

  return `
    <figure
      class="player-portrait ${hasImage ? "has-image" : "is-fallback"}"
      aria-label="Player portrait"
      style="aspect-ratio:1 / 2"
    >
      ${
        hasImage
          ? `
            <div class="player-portrait__layers">
              ${layers.map((layer) => `
                <img
                  data-portrait-image
                  src="/${escapeHtml(layer.image)}"
                  alt=""
                  style="z-index:${layer.zIndex}"
                >
              `).join("")}
            </div>
          `
          : ""
      }

      <div class="player-portrait__placeholder" aria-hidden="true">
        <span class="player-portrait__halo"></span>
        <span class="player-portrait__head"></span>
        <span class="player-portrait__body"></span>
        <span class="player-portrait__caption">Portrait unavailable</span>
      </div>
    </figure>
  `;
}


export function renderPlayerSidebar(
  state,
  locations = [],
  influences = [],
  portrait = null,
  sceneHistory = [],
) {
  const player = state.player ?? {};
  const attributes = player.attributes ?? {};

  return `
    <aside class="player-sidebar" aria-label="Player">
      <div class="player-sidebar__identity">
        <span class="player-sidebar__brand">ACROSS</span>
        <span class="player-sidebar__chapter">LIFE, IN MOTION</span>
      </div>

      <section class="player-money" aria-label="Available money">
        <span class="player-sidebar__label">AVAILABLE MONEY</span>
        <strong>$${Number(state.money ?? 0).toLocaleString("en-US")}</strong>
      </section>

      <section class="player-attributes" aria-labelledby="player-attributes-heading">
        <div class="player-sidebar__section-heading">
          <h2 id="player-attributes-heading">Attributes</h2>
          <span>0–10</span>
        </div>
        <ul class="player-attribute-list">
          ${ATTRIBUTES.map(([id, name]) => {
            const value = Number.isFinite(attributes[id]) ? attributes[id] : 0;
            const percent = Math.max(0, Math.min(100, value * 10));
            return `
              <li class="player-attribute">
                <div class="player-attribute__label">
                  <span>${escapeHtml(name)}</span>
                  <strong>${escapeHtml(formatAttribute(value))}</strong>
                </div>
                <div class="player-attribute__track" role="progressbar"
                  aria-label="${escapeHtml(name)}" aria-valuemin="0"
                  aria-valuemax="10" aria-valuenow="${escapeHtml(formatAttribute(value))}">
                  <span style="width:${percent}%"></span>
                </div>
              </li>
            `;
          }).join("")}
        </ul>
      </section>

      <section class="player-influences" aria-labelledby="player-influences-heading">
        <div class="player-sidebar__section-heading">
          <h2 id="player-influences-heading">Influences</h2>
        </div>
        ${
          influences.length
            ? `<ul class="player-influence-list">
                ${influences.map((influence) => `
                  <li class="player-influence">
                    <span class="player-influence__icon" aria-hidden="true">${escapeHtml(influence.icon ?? "•")}</span>
                    <span class="player-influence__copy">
                      <strong>${escapeHtml(influence.name)}</strong>
                      <small>${escapeHtml(influence.severity ?? "Active")}${influence.remainingPeriods !== null ? ` · ${influence.remainingPeriods} periods` : ""}</small>
                    </span>
                  </li>
                `).join("")}
              </ul>`
            : '<p class="player-influences__empty">No notable influences</p>'
        }
      </section>

      <button type="button" class="player-inventory-button" data-action="inventory">
        <span aria-hidden="true">▤</span>
        <span>Inventory</span>
        <span class="player-inventory-button__count">${Object.values(state.inventory ?? {}).reduce((sum, count) => sum + count, 0)}</span>
      </button>

      ${renderPortrait(state, portrait)}
    </aside>
  `;
}

function renderPeriodProgress(state) {
  const { periodDurationMinutes, minutesConsumed, minutesRemaining } = state.time;
  const percent =
    periodDurationMinutes > 0
      ? Math.min(100, (minutesConsumed / periodDurationMinutes) * 100)
      : 0;
  return `
    <div class="period-progress" aria-label="Time remaining">
      <div class="period-progress__copy">
        <span>Time left this period</span>
        <strong>${escapeHtml(formatDuration(minutesRemaining))}</strong>
      </div>
      <div class="period-progress__track"><span style="width:${percent}%"></span></div>
    </div>
  `;
}



function renderNpcCards(presence) {
  if (!presence) return "";

  const people = [
    ...(presence.knownNpcs ?? []).map((npc) => ({
      id: npc.id,
      name: `${npc.firstName} ${npc.lastName}`,
      detail: npc.occupation ?? "Person",
      availability: npc.interactionAvailability,
      scenes: npc.scenes ?? [],
      portrait: npc.portrait ?? null,
    })),

    ...(presence.unknownPresenceSlots ?? []).map(({ slot, scenes }) => ({
      slot,
      name: "Someone unfamiliar",
      detail: "Unknown person",
      availability: "available",
      scenes: scenes ?? [],
      portrait: null,
    })),
  ];

  return people.map((person) => {
    const canTalk =
      person.availability === "available" &&
      person.scenes.length > 0;

    const actionAttributes = canTalk
      ? person.slot === undefined
        ? `data-start-scene="${escapeHtml(person.scenes[0].id)}"
           data-scene-npc="${escapeHtml(person.id)}"`
        : `data-start-unknown-scene="${person.slot}"`
      : "";

    const status =
      person.availability !== "available"
        ? "Unavailable"
        : canTalk
          ? "Available to interact"
          : "No scene available";

    return renderVisualCard({
      className: "person-activity-card",
      image: person.portrait,
      fallback: "?",
      eyebrow: "PERSON PRESENT",
      title: person.name,
      description: person.detail,
      metadata: `<span>${escapeHtml(status)}</span>`,
      actionAttributes,
      interactive: canTalk,
    });
  }).join("");
}

function renderSubActivity(option) {
  const subActivity = option.subActivity;
  const isPassTime = subActivity.id === "sub_activity_pass_time";

  const costs = [
    subActivity.moneyCost > 0
      ? `Costs $${Number(subActivity.moneyCost).toLocaleString("en-US")}`
      : "",
    subActivity.moneyReward > 0
      ? `Earns $${Number(subActivity.moneyReward).toLocaleString("en-US")}`
      : "",
  ].filter(Boolean);

  const metadata = isPassTime
    ? "Skip remaining time"
    : costs.length
      ? costs.map(escapeHtml).join(" · ")
      : "";

  return renderVisualCard({
    className: `sub-activity-card ${isPassTime ? "is-pass-time" : ""}`,
    image: subActivity.image ?? null,
    fallback: isPassTime ? "◷" : "◌",
    eyebrow: isPassTime
      ? "END PERIOD"
      : formatDuration(subActivity.durationMinutes ?? 0),
    title: subActivity.name,
    description: subActivity.description,
    metadata: metadata
      ? `<span>${metadata}</span>`
      : "",
    actionAttributes: `data-sub-activity="${escapeHtml(subActivity.id)}"`,
  });
}

function renderSelectedActivity(state, activityView) {
  const activity = activityView.selectedActivity;
  const npcCards = renderNpcCards(activityView.npcPresence);
  const hasSubActivities = activityView.subActivities.length > 0;
  const hasNpcCards = npcCards.length > 0;

  return `
    <section class="activity-detail">
      <div class="activity-detail__hero">
        <div class="activity-detail__heading">
          <h2>${escapeHtml(activity.name)}</h2>
        </div>
        ${renderPeriodProgress(state)}
      </div>

      ${
        hasSubActivities || hasNpcCards
          ? `<div class="sub-activity-grid">
            ${[
              ...renderNpcCards(activityView.npcPresence),
              ...activityView.subActivities
                .filter((option) => option.subActivity.id !== "sub_activity_pass_time")
                .map(renderSubActivity),
              ...activityView.subActivities
                .filter((option) => option.subActivity.id === "sub_activity_pass_time")
                .map(renderSubActivity),
            ].join("")}
          </div>`
          : '<p class="activity-finished">There are no planned actions here.</p>'
      }

      ${
        state.location === "location_apartment" && state.time.periodIndex >= 2
          ? '<div class="activity-footer"><button type="button" class="button-secondary" data-action="sleep">Sleep until morning</button></div>'
          : ""
      }
    </section>
  `;
}

function renderActivityCards(state, activityView) {
  return `
    <section class="activity-planner" aria-labelledby="activity-planner-heading">
      <div class="activity-planner__intro">
        <div>
          <h2 id="activity-planner-heading">How will you spend this time?</h2>
          <p>Choose a place to begin. Your time is yours to shape.</p>
        </div>
        ${renderPeriodProgress(state)}
      </div>

      <div class="main-activity-grid">
        ${activityView.mainActivities.map((option) => {
          const isPassTime = option.activity.type === "pass_time";

          return renderVisualCard({
            className: `main-activity-card ${isPassTime ? "is-pass-time" : ""}`,
            image: option.activity.image ?? null,
            fallback: ACTIVITY_ICONS[option.activity.id] ?? "○",
            eyebrow: isPassTime
              ? "THE REST OF THIS PERIOD"
              : option.locationName,
            title: option.activity.name,
            description: option.activity.description,
            actionAttributes: `data-main-activity="${escapeHtml(option.activity.id)}"`,
          });
        }).join("")}
      </div>

      ${
        state.location === "location_apartment" &&
        state.time.periodIndex >= 2
          ? '<button type="button" class="sleep-card" data-action="sleep"><span aria-hidden="true">☾</span><span><strong>Turn in for the night</strong><small>Sleep until morning</small></span><span aria-hidden="true">→</span></button>'
          : ""
      }
    </section>
  `;
}


function renderInventory(state) {
  const inventory = Object.entries(state.inventory ?? {}).filter(
    ([, count]) => count > 0,
  );
  return `
    <section class="context-panel" aria-labelledby="inventory-heading">
      <header class="context-panel__header">
        <div>
          <span class="game-eyebrow">WHAT YOU CARRY</span>
          <h2 id="inventory-heading">Inventory</h2>
        </div>
        <button type="button" class="text-action" data-game-panel="activities">Back to your day</button>
      </header>
      ${
        inventory.length
          ? `<ul class="inventory-list">${inventory.map(([id, count]) => `
              <li><span class="inventory-list__symbol" aria-hidden="true">◇</span><span>${escapeHtml(id.replaceAll("_", " ").replace(/\b\w/g, (letter) => letter.toUpperCase()))}</span><strong>× ${count}</strong></li>
            `).join("")}</ul>`
          : '<p class="context-panel__empty">Your inventory is empty.</p>'
      }
    </section>
  `;
}

function renderQuestCard(quest) {
  const status = quest.status.replaceAll("_", " ");
  return `
    <article class="journal-quest">
      <div class="journal-quest__header">
        <span class="journal-quest__category">${escapeHtml(quest.category)}</span>
        <span class="journal-quest__status">${escapeHtml(status)}</span>
      </div>
      <h3>${escapeHtml(quest.title)}</h3>
      <p>${escapeHtml(quest.description)}</p>
      ${quest.stage ? `<small>Current stage · ${escapeHtml(quest.stage)}</small>` : ""}
      ${
        quest.deadline
          ? `<small>Due · Day ${escapeHtml(String(quest.deadline.day))}, ${escapeHtml(quest.deadline.periodName)}</small>`
          : ""
      }
    </article>
  `;
}

function renderSceneHistory(entries = []) {
  if (!entries.length) {
    return '<p class="context-panel__empty">Completed conversations and story scenes will appear here.</p>';
  }

  return `
    <div class="scene-history-list">
      ${entries.map((entry) => `
        <article class="scene-history-entry">
          <div class="scene-history-entry__header">
            <div>
              <span class="journal-quest__category">${escapeHtml(entry.sourceLabel)}</span>
              <h3>${escapeHtml(entry.title)}</h3>
            </div>
            <span class="scene-history-entry__status ${entry.completed ? "is-completed" : "is-interrupted"}">${escapeHtml(entry.outcomeLabel)}</span>
          </div>
          <p class="scene-history-entry__time">
            ${entry.startedAt ? `Day ${escapeHtml(String(entry.startedAt.day))} · ${escapeHtml(entry.startedAt.periodName)}` : "Date unavailable"}
            ${entry.endedAt && (entry.endedAt.day !== entry.startedAt?.day || entry.endedAt.periodName !== entry.startedAt?.periodName)
              ? ` → Day ${escapeHtml(String(entry.endedAt.day))} · ${escapeHtml(entry.endedAt.periodName)}`
              : ""}
          </p>
          ${entry.visitedScenes.length > 1 ? `
            <div class="scene-history-entry__route">
              <span>Visited</span>
              <p>${entry.visitedScenes.map(escapeHtml).join(" → ")}</p>
            </div>
          ` : ""}
          ${entry.choices.length ? `
            <div class="scene-history-entry__decisions">
              <strong>Choices made</strong>
              <ul>${entry.choices.map((choice) => `<li><span>${escapeHtml(choice.sceneTitle)}</span>${escapeHtml(choice.text)}</li>`).join("")}</ul>
            </div>
          ` : ""}
          ${entry.checks.length ? `
            <div class="scene-history-entry__decisions">
              <strong>Skill checks</strong>
              <ul>${entry.checks.map((check) => `
                <li><span>${escapeHtml(check.prompt)}</span>
                  ${Number.isInteger(check.roll) ? `D100 ${escapeHtml(String(check.roll))} / ${escapeHtml(String(check.target))} · ${escapeHtml(String(check.outcome).replaceAll("_", " "))}` : escapeHtml(String(check.outcome))}
                </li>
              `).join("")}</ul>
            </div>
          ` : ""}
        </article>
      `).join("")}
    </div>
  `;
}

function renderJournal(quests, sceneHistory = []) {
  const journalQuests = (quests ?? []).filter((quest) =>
    ["active", "suspended", "completed", "failed", "abandoned"].includes(quest.status),
  );
  const active = journalQuests.filter((quest) => ["active", "suspended"].includes(quest.status));
  const completed = journalQuests.filter((quest) => quest.status === "completed");
  const ended = journalQuests.filter((quest) => ["failed", "abandoned"].includes(quest.status));

  return `
    <section class="context-panel quest-journal" aria-labelledby="journal-heading">
      <header class="context-panel__header">
        <div>
          <span class="game-eyebrow">YOUR NOTES</span>
          <h2 id="journal-heading">Journal</h2>
        </div>
        <button type="button" class="text-action" data-game-panel="activities">Back to your day</button>
      </header>
      <section class="journal-group" aria-labelledby="scene-history-heading">
        <div class="journal-group__heading">
          <h3 id="scene-history-heading">Story so far</h3>
          <span>${sceneHistory.length} ${sceneHistory.length === 1 ? "entry" : "entries"}</span>
        </div>
        ${renderSceneHistory(sceneHistory)}
      </section>
      <section class="journal-group" aria-labelledby="quest-journal-heading">
        <h3 id="quest-journal-heading">Quests</h3>
        ${journalQuests.length
          ? [
              ["In progress", active],
              ["Completed", completed],
              ["Other outcomes", ended],
            ].filter(([, entries]) => entries.length).map(([title, entries]) => `
              <section class="journal-group" aria-label="${title}">
                <h3>${title}</h3>
                <div class="journal-quest-list">${entries.map(renderQuestCard).join("")}</div>
              </section>
            `).join("")
          : '<p class="context-panel__empty">No active or completed quests yet.</p>'
        }
      </section>
    </section>
  `;
}
function renderMainContent(state, panel, activityView, questView, sceneHistory) {
  if (panel === "scene") {
    return '<section class="scene-host" aria-label="Current scene"></section>';
  }

  if (panel === "inventory") return renderInventory(state);
  if (panel === "journal") return renderJournal(questView, sceneHistory);

  return activityView.selectedActivity
    ? renderSelectedActivity(state, activityView)
    : renderActivityCards(state, activityView);
}

export function renderGameScreen(
  state,
  activePanel = "activities",
  activityView = { mainActivities: [], subActivities: [], locations: [] },
  questView = [],
  influences = [],
  portrait = null,
  sceneHistory = [],
) {
  const panel = activePanel === "home" ? "activities" : activePanel;
const { year, season, dayOfSeason } = state.time.date;
const formattedSeason =
  season.charAt(0).toUpperCase() + season.slice(1);
const dateLabel = `${formattedSeason} ${dayOfSeason}, Year ${year}`;
  const playerName = state.player
    ? `${state.player.firstName} ${state.player.lastName}`
    : "Your day";

  return `
    <div class="life-game">
      ${renderPlayerSidebar(
        state,
        activityView.locations ?? [],
        influences,
        portrait,
      )}
      <main class="life-game__main">
        <header class="life-game__header">
          <div class="life-game__greeting">
            <span class="game-eyebrow">
              ${escapeHtml(dateLabel)} · ${escapeHtml(state.time.weekdayName)} · Day ${escapeHtml(String(state.time.day))}
            </span>
            <h1>${panel === "activities" ? `Good ${escapeHtml(state.time.periodName.toLowerCase())}, ${escapeHtml(state.player?.firstName ?? "there")}.` : escapeHtml(playerName)}</h1>
          </div>
          <div class="life-game__tools">
            <button type="button" class="journal-access ${panel === "journal" ? "is-active" : ""}" data-game-panel="journal">Journal</button>
            <button type="button" class="button-secondary" data-action="save-load">Save &amp; Load</button>
          </div>
        </header>
        <div class="life-game__content" aria-label="Game content">
          ${renderMainContent(state, panel, activityView, questView, sceneHistory)}
        </div>
      </main>
    </div>
  `;
}
