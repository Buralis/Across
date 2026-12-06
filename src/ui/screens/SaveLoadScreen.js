import { escapeHtml } from "../components/escapeHtml.js";

function formatSavedAt(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "Unknown" : date.toLocaleString();
}

function renderSaveSlot(save, canSave) {
  const isAutosave = save.isAutosave;
  const label = isAutosave ? "Autosave" : `Save slot ${save.slotId}`;
  if (save.corrupted) {
    return `
      <article class="save-slot save-slot--corrupted">
        <div class="save-slot__details">
          <span class="section-kicker">${escapeHtml(label)}</span>
          <h2>Save data could not be read</h2>
          <p>${escapeHtml(save.error)}</p>
        </div>
        <div class="save-slot__actions">
          <button type="button" class="button-secondary" data-save-delete="${escapeHtml(save.slotId)}">Delete</button>
        </div>
      </article>
    `;
  }

  const summary = save.summary;
  return `
    <article class="save-slot">
      <div class="save-slot__details">
        <span class="section-kicker">${escapeHtml(label)} · Day ${summary.day}</span>
        <h2>${escapeHtml(`${summary.firstName} ${summary.lastName}`)}</h2>
        <p>${escapeHtml(summary.date)} · ${escapeHtml(summary.periodName)} · ${escapeHtml(summary.locationName)}</p>
        <p class="save-slot__condition">
          Money ${escapeHtml(Number(summary.money).toLocaleString("en-US"))}
        </p>
        <span class="save-slot__timestamp">Last saved ${escapeHtml(formatSavedAt(save.lastSavedAt))}</span>
      </div>
      <div class="save-slot__actions">
        <button type="button" class="button-primary" data-save-load="${escapeHtml(save.slotId)}">Load</button>
        ${
          canSave && !isAutosave
            ? `<button type="button" class="button-secondary" data-save-overwrite="${escapeHtml(save.slotId)}">Overwrite</button>`
            : ""
        }
        <button type="button" class="button-secondary" data-save-delete="${escapeHtml(save.slotId)}">Delete</button>
      </div>
    </article>
  `;
}

export function renderSaveLoadScreen({
  saves,
  canSave,
  message = null,
  returnLabel = "Return",
}) {
  return `
    <main class="save-load-screen">
      <header class="save-load-screen__header">
        <button type="button" class="button-link" data-action="save-back">${escapeHtml(returnLabel)}</button>
        <div>
          <span class="section-kicker">GAME DATA</span>
          <h1>Save &amp; Load</h1>
        </div>
      </header>
      <section class="save-load-screen__content">
        <div class="save-load-screen__intro">
          <div>
            <h2>Your save slots</h2>
            <p>Save your current progress or continue from an earlier point.</p>
          </div>
          ${
            canSave
              ? '<button type="button" class="button-primary" data-action="save-create">Create Save</button>'
              : ""
          }
        </div>
        ${
          message
            ? `<p class="save-load-message save-load-message--${message.success ? "success" : "error"}" role="status">${escapeHtml(message.text)}</p>`
            : ""
        }
        ${
          saves.length > 0
            ? `<div class="save-slot-list">${saves.map((save) => renderSaveSlot(save, canSave)).join("")}</div>`
            : '<p class="save-load-empty">No saved games yet.</p>'
        }
      </section>
    </main>
  `;
}
