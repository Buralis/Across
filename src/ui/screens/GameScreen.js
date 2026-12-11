import { escapeHtml } from "../components/escapeHtml.js";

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

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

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
) {
  const player = state.player ?? {};
  const attributes = player.attributes ?? {};
  const locationName =
    locations.find((location) => location.id === state.location)?.name ??
    state.location ??
    "Unknown";
  const { date, weekdayName, periodName } = state.time;
  const dateLabel = `${weekdayName}, ${MONTHS[(date?.month ?? 1) - 1]} ${date?.dayOfMonth ?? 1}`;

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

      <section class="player-time-location" aria-label="Current time and location">
        <span class="player-sidebar__label">RIGHT NOW</span>
        <strong>${escapeHtml(periodName)}</strong>
        <span>${escapeHtml(dateLabel)} · Day ${escapeHtml(String(state.time.day))}</span>
        <span class="player-time-location__place"><span aria-hidden="true">⌖</span> ${escapeHtml(locationName)}</span>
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

function renderNotice(notice, className = "game-notice") {
  if (!notice) return "";
  const message = typeof notice === "string" ? notice : notice.message;
  if (!message) return "";
  return `<p class="${className}" role="status">${escapeHtml(message)}</p>`;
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

function renderNpcPresence(presence) {
  if (!presence) return "";
  const people = [
    ...(presence.knownNpcs ?? []).map((npc) => ({
      id: npc.id,
      name: `${npc.firstName} ${npc.lastName}`,
      detail: npc.occupation,
      availability: npc.interactionAvailability,
      dialogues: npc.dialogues ?? [],
    })),
    ...(presence.unknownPresenceSlots ?? []).map(({ slot, dialogues }) => ({
      slot,
      name: "Someone unfamiliar",
      detail: "A new face",
      availability: "available",
      dialogues: dialogues ?? [],
    })),
  ];
  return `
    <section class="people-present" aria-labelledby="people-present-heading">
      <div class="game-section-heading">
        <div>
          <span class="game-eyebrow">AROUND YOU</span>
          <h2 id="people-present-heading">People here</h2>
        </div>
      </div>
      ${
        people.length
          ? `<div class="people-present__list">${people.map((person) => `
              <article class="person-card">
                <div>
                  <strong>${escapeHtml(person.name)}</strong>
                  <span>${escapeHtml(person.detail)}</span>
                </div>
                <div class="person-card__actions">
                  ${
                    person.availability === "available"
                      ? person.dialogues.map((dialogue) => `
                          <button type="button" class="button-small"
                            ${person.slot === undefined
                              ? `data-start-conversation="${escapeHtml(dialogue.id)}" data-conversation-npc="${escapeHtml(person.id)}"`
                              : `data-start-unknown-conversation="${person.slot}"`}
                          >Talk</button>
                        `).join("")
                      : '<span class="person-card__unavailable">Unavailable</span>'
                  }
                </div>
              </article>
            `).join("")}</div>`
          : '<p class="people-present__empty">It is quiet here.</p>'
      }
    </section>
  `;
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

  return `
    <article class="sub-activity-card ${isPassTime ? "is-pass-time" : ""}">
      <div class="sub-activity-card__topline">
        <span class="sub-activity-card__symbol" aria-hidden="true">
          ${isPassTime ? "◷" : "◌"}
        </span>
        <span>${isPassTime ? "End period" : escapeHtml(formatDuration(subActivity.durationMinutes ?? 0))}</span>
      </div>

      <h3>${escapeHtml(subActivity.name)}</h3>
      <p>${escapeHtml(subActivity.description)}</p>

      <div class="sub-activity-card__footer">
        <span>${isPassTime ? "Skip remaining time" : escapeHtml(costs.join(" · ") || "No cost")}</span>
        <button type="button" data-sub-activity="${escapeHtml(subActivity.id)}">
          ${isPassTime ? "Pass Time" : "Do this"}
        </button>
      </div>
    </article>
  `;
}

function renderSelectedActivity(state, activityView) {
  const activity = activityView.selectedActivity;
  const location = activityView.locations.find(
    (entry) => entry.id === activity.locationId,
  );
  return `
    <section class="activity-detail">
      <div class="activity-detail__hero">
        <div class="activity-detail__heading">
          <span class="game-eyebrow">${escapeHtml(location?.name ?? "THIS PERIOD")}</span>
          <h2>${escapeHtml(activity.name)}</h2>
          <p>${escapeHtml(activity.description)}</p>
        </div>
        ${renderPeriodProgress(state)}
      </div>
      ${activityView.subActivities.length
        ? `<div class="sub-activity-grid">${activityView.subActivities.map(renderSubActivity).join("")}</div>`
        : '<p class="activity-finished">There are no planned actions here. See who is around.</p>'}
      ${renderNpcPresence(activityView.npcPresence)}
      ${state.location === "location_apartment" && state.time.periodIndex >= 2
        ? '<div class="activity-footer"><button type="button" class="button-secondary" data-action="sleep">Sleep until morning</button></div>'
        : ""}
    </section>
  `;
}

function renderActivityCards(state, activityView) {
  return `
    <section class="activity-planner" aria-labelledby="activity-planner-heading">
      <div class="activity-planner__intro">
        <div>
          <span class="game-eyebrow">${escapeHtml(state.time.periodName)} · DAY ${escapeHtml(String(state.time.day))}</span>
          <h2 id="activity-planner-heading">How will you spend this time?</h2>
          <p>Choose a place to begin. Your time is yours to shape.</p>
        </div>
        ${renderPeriodProgress(state)}
      </div>
      <div class="main-activity-grid">
        ${activityView.mainActivities.map((option) => `
          <article class="main-activity-card ${option.activity.type === "pass_time" ? "is-pass-time" : ""}">
            <div class="main-activity-card__visual" aria-hidden="true">
              <span>${escapeHtml(ACTIVITY_ICONS[option.activity.id] ?? "○")}</span>
              <small>${escapeHtml(option.activity.type === "pass_time"
                ? "End this period"
                : option.isCurrentLocation
                  ? "Current location"
                  : "No time cost")}</small>
            </div>
            <div class="main-activity-card__copy">
              <span class="main-activity-card__location">${escapeHtml(option.activity.type === "pass_time" ? "THE REST OF THIS PERIOD" : option.locationName)}</span>
              <h3>${escapeHtml(option.activity.name)}</h3>
              <p>${escapeHtml(option.activity.description)}</p>
              <button type="button" class="activity-card__button"
                data-main-activity="${escapeHtml(option.activity.id)}"
              >
                Choose this <span aria-hidden="true">→</span>
              </button>
            </div>
          </article>
        `).join("")}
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
      ${
        quest.objectives.length
          ? `<ul class="journal-objectives">${quest.objectives.map((objective) => `
              <li class="${objective.completed ? "is-complete" : ""}">
                <span aria-hidden="true">${objective.completed ? "✓" : "○"}</span>
                <div><strong>${escapeHtml(objective.title)}${objective.optional ? " · Optional" : ""}</strong>
                  ${objective.requiredCount > 1 ? `<small>${objective.progress} / ${objective.requiredCount}</small>` : ""}
                </div>
              </li>
            `).join("")}</ul>`
          : ""
      }
    </article>
  `;
}

function renderJournal(quests) {
  const journalQuests = (quests ?? []).filter((quest) =>
    ["active", "suspended", "completed", "failed", "abandoned"].includes(
      quest.status,
    ),
  );
  const active = journalQuests.filter((quest) =>
    ["active", "suspended"].includes(quest.status),
  );
  const completed = journalQuests.filter((quest) => quest.status === "completed");
  const ended = journalQuests.filter((quest) =>
    ["failed", "abandoned"].includes(quest.status),
  );
  return `
    <section class="context-panel quest-journal" aria-labelledby="journal-heading">
      <header class="context-panel__header">
        <div>
          <span class="game-eyebrow">YOUR NOTES</span>
          <h2 id="journal-heading">Journal</h2>
        </div>
        <button type="button" class="text-action" data-game-panel="activities">Back to your day</button>
      </header>
      ${
        journalQuests.length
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
          : '<p class="context-panel__empty">Nothing new to record yet. Your day is still unfolding.</p>'
      }
    </section>
  `;
}

function renderMainContent(state, panel, activityView, questView) {
  if (panel === "inventory") return renderInventory(state);
  if (panel === "journal") return renderJournal(questView);
  return activityView.selectedActivity
    ? renderSelectedActivity(state, activityView)
    : renderActivityCards(state, activityView);
}

export function renderGameScreen(
  state,
  activePanel = "activities",
  activityView = { mainActivities: [], subActivities: [], locations: [] },
  notice = null,
  questView = [],
  influences = [],
  portrait = null,
  questNotice = null,
  relationshipFeedback = null,
) {
  const panel = activePanel === "home" ? "activities" : activePanel;
  const date = state.time.date;
  const dateLabel = `${MONTHS[(date?.month ?? 1) - 1]} ${date?.dayOfMonth ?? 1}, ${date?.year ?? ""}`;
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
            <span class="game-eyebrow">${escapeHtml(dateLabel)} · ${escapeHtml(state.time.weekdayName)}</span>
            <h1>${panel === "activities" ? `Good ${escapeHtml(state.time.periodName.toLowerCase())}, ${escapeHtml(state.player?.firstName ?? "there")}.` : escapeHtml(playerName)}</h1>
          </div>
          <div class="life-game__tools">
            <button type="button" class="journal-access ${panel === "journal" ? "is-active" : ""}" data-game-panel="journal">Journal</button>
            <button type="button" class="button-secondary" data-action="save-load">Save &amp; Load</button>
          </div>
        </header>
        ${renderNotice(relationshipFeedback, "relationship-feedback")}
        ${renderNotice(questNotice, "quest-toast")}
        ${renderNotice(notice)}
        <div class="life-game__content" aria-label="Game content">
          ${renderMainContent(state, panel, activityView, questView)}
        </div>
      </main>
    </div>
  `;
}
