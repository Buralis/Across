import { escapeHtml } from "./escapeHtml.js";
import { renderSceneMedia } from "./renderSceneMedia.js";

function renderSceneBlock(view) {
  const { block, choices } = view;

  if (block.type === "text") {
    const speaker = block.speaker === "npc"
      ? view.npc?.name
      : block.speaker === "player"
        ? "You"
        : block.speaker === "narrator"
          ? "Narration"
          : block.speaker;

    return `
      <article class="scene-text">
        ${speaker ? `<span class="scene-text__speaker">${escapeHtml(speaker)}</span>` : ""}
        <p>${escapeHtml(block.content)}</p>
      </article>
    `;
  }

  if (block.type === "choice") {
    return `
      <section class="scene-choices" aria-labelledby="scene-choice-heading">
        <span class="scene-kicker">YOUR RESPONSE</span>
        <h2 id="scene-choice-heading">What do you do?</h2>
        <div class="scene-choices__list">
          ${choices.map((choice) => `
            <div class="scene-choice">
              <button type="button" class="scene-choice__button"
                data-scene-choice="${escapeHtml(choice.id)}"
                ${choice.available ? "" : "disabled"}>
                <span>${escapeHtml(choice.text)}</span>
                <span class="scene-choice__arrow" aria-hidden="true">→</span>
              </button>
              ${choice.available ? "" : `<p class="scene-choice__reason">${escapeHtml(choice.unavailableReason)}</p>`}
            </div>
          `).join("")}
        </div>
      </section>
    `;
  }

  if (block.type === "check") {
    return `
      <article class="scene-text scene-check">
        <span class="scene-kicker">D100 CHECK</span>
        <p>${escapeHtml(block.prompt ?? "Resolve the check to continue.")}</p>
        <span class="scene-check__hint">The result determines what happens next.</span>
      </article>
    `;
  }

  if (block.type === "end") {
    return `
      <article class="scene-text">
        <span class="scene-text__speaker">Narration</span>
        <p>${escapeHtml(block.text ?? block.message ?? "The scene has ended.")}</p>
      </article>
    `;
  }

  return '<p class="scene-error">This scene block is not supported.</p>';
}

function formatCheckFeedback(result) {
  if (!result) return "";
  const outcome = result.outcome.split("_")
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
  return `D100: ${String(result.roll).padStart(2, "0")} · Target ${result.target} · ${outcome}.`;
}

export class ScenePlayer {
  constructor({
    root,
    onContinue,
    onChoose,
    onResolveCheck,
    onEnd,
    onPassTime = null,
    onSaveLoad = null,
  }) {
    if (!root) throw new Error("ScenePlayer requires a root element.");
    this.root = root;
    this.onContinue = onContinue;
    this.onChoose = onChoose;
    this.onResolveCheck = onResolveCheck;
    this.onEnd = onEnd;
    this.onPassTime = onPassTime;
    this.onSaveLoad = onSaveLoad;
  }

  render(view, notice = null, showPassTime = false) {
    if (!view?.active || !view.scene || !view.block) {
      throw new Error("ScenePlayer requires an active scene view.");
    }

    const block = view.block;
    const canContinue = block.type === "text" ||
      (block.type === "end" && typeof block.text === "string");
    const isCheck = block.type === "check";
    const isChoice = block.type === "choice";

    this.root.innerHTML = `
      <main class="scene-screen">
        ${renderSceneMedia(view.media)}
        ${view.npc ? `
          <section class="scene-screen__identity">
            <h1>${escapeHtml(view.npc.name)}</h1>
          </section>
        ` : ""}
        <section class="scene-stage" aria-live="polite">
          ${view.lastResponseText ? `
            <article class="scene-text scene-text--player">
              <span class="scene-text__speaker">You</span>
              <p>${escapeHtml(view.lastResponseText)}</p>
            </article>
          ` : ""}
          ${renderSceneBlock(view)}
        </section>
        ${view.lastCheckResult ? `<p class="scene-check-feedback" role="status">${escapeHtml(formatCheckFeedback(view.lastCheckResult))}</p>` : ""}
        ${notice ? `<p class="scene-notice" role="status">${escapeHtml(notice)}</p>` : ""}
        <footer class="scene-screen__footer">
          ${canContinue
            ? `<button type="button" class="scene-continue" data-scene-action="continue">${block.type === "end" ? "Return" : "Continue"} <span aria-hidden="true">→</span></button>`
            : isCheck
              ? '<button type="button" class="scene-continue" data-scene-action="check">Resolve check <span aria-hidden="true">→</span></button>'
              : isChoice
                ? '<span class="scene-screen__prompt">Choose how to respond.</span>'
                : '<button type="button" class="scene-continue" data-scene-action="end">Finish scene <span aria-hidden="true">→</span></button>'}
        </footer>
      </main>
    `;

    this.root.querySelector('[data-scene-action="continue"]')
      ?.addEventListener("click", () => this.onContinue());
    this.root.querySelector('[data-scene-action="check"]')
      ?.addEventListener("click", () => this.onResolveCheck?.());
    this.root.querySelector('[data-scene-action="end"]')
      ?.addEventListener("click", () => this.onEnd?.());
    this.root.querySelector('[data-scene-action="save-load"]')
      ?.addEventListener("click", () => this.onSaveLoad?.());
    this.root.querySelector('[data-scene-action="pass-time"]')
      ?.addEventListener("click", () => this.onPassTime?.());
    this.root.querySelectorAll("[data-scene-choice]").forEach((button) => {
      button.addEventListener("click", () => this.onChoose(button.dataset.sceneChoice));
    });
  }
}
