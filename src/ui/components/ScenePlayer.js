import { escapeHtml } from "./escapeHtml.js";
import { resolveAssetSource } from "./resolveAssetSource.js";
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

  if (block.type === "media") {
    return block.waitForContinue === true
      ? '<p class="scene-media-step" role="status">Continue when ready.</p>'
      : "";
  }

  if (block.type === "choice") {
    return `
      <section class="scene-choices" aria-labelledby="scene-choice-heading">
        <span class="scene-kicker">YOUR RESPONSE</span>
        <h2 id="scene-choice-heading">What do you do?</h2>
        <div class="scene-choices__list">
          ${choices.map((choice) => {
            const label = choice.text ?? choice.label ?? choice.title ?? choice.id ?? "Continue";
            return `
              <div class="scene-choice">
                <button type="button" class="scene-choice__button"
                  data-scene-choice="${escapeHtml(choice.id)}">
                  <span>${escapeHtml(label)}</span>
                  <span class="scene-choice__arrow" aria-hidden="true">→</span>
                </button>
              </div>
            `;
          }).join("")}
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

export function renderSceneFooter(block, showPassTime = false) {
  const canContinue = block.type === "text" ||
    (block.type === "media" && block.waitForContinue === true) ||
    (block.type === "end" && typeof block.text === "string");
  const isCheck = block.type === "check";
  const isChoice = block.type === "choice";
  const primaryAction = canContinue
    ? `<button type="button" class="scene-continue" data-scene-action="continue">${block.type === "end" ? "Return" : "Continue"} <span aria-hidden="true">→</span></button>`
    : isCheck
      ? '<button type="button" class="scene-continue" data-scene-action="check">Resolve check <span aria-hidden="true">→</span></button>'
      : isChoice
        ? '<span class="scene-screen__prompt">Choose how to respond.</span>'
        : '<button type="button" class="scene-continue" data-scene-action="end">Finish scene <span aria-hidden="true">→</span></button>';

  return `${primaryAction}${showPassTime
    ? '<button type="button" class="scene-pass-time" data-scene-action="pass-time">Pass Time</button>'
    : ""}`;
}

function formatCheckFeedback(result) {
  if (
    !result ||
    !Number.isInteger(result.roll) ||
    !Number.isFinite(result.target) ||
    typeof result.outcome !== "string"
  ) return "";

  const outcome = result.outcome.split("_")
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
  return `D100: ${String(result.roll).padStart(2, "0")} · Target ${result.target} · ${outcome}.`;
}

function ensureSceneLayout(root) {
  if (root.querySelector("[data-scene-media-host]")) return;

  root.innerHTML = `
    <main class="scene-screen">
      <div data-scene-media-host></div>
      <div data-scene-identity-host></div>
      <section class="scene-stage" aria-live="polite"></section>
      <div data-scene-feedback-host></div>
      <footer class="scene-screen__footer"></footer>
    </main>
  `;
}

function renderSceneIdentity(npc) {
  if (!npc) return "";
  return `
    <section class="scene-screen__identity">
      ${npc.portrait ? `
        <div class="scene-screen__portrait">
          <img data-npc-portrait-image src="${escapeHtml(resolveAssetSource(npc.portrait))}" alt="${escapeHtml(npc.name)}" />
        </div>
      ` : `
        <div class="scene-screen__portrait scene-screen__portrait--fallback" aria-hidden="true">
          <span>${escapeHtml(npc.name.split(/\s+/).map((part) => part[0] ?? "").slice(0, 2).join("").toUpperCase())}</span>
        </div>
      `}
      <h1>${escapeHtml(npc.name)}</h1>
    </section>
  `;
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
    this.mediaElement = null;
    this.mediaKey = null;
    this.actionPending = false;
    this.onContinue = onContinue;
    this.onChoose = onChoose;
    this.onResolveCheck = onResolveCheck;
    this.onEnd = onEnd;
    this.onPassTime = onPassTime;
    this.onSaveLoad = onSaveLoad;
  }

  setActionPending(pending) {
    this.actionPending = pending;
    this.root.querySelectorAll("button").forEach((button) => {
      if (pending) {
        if (!button.disabled) {
          button.dataset.scenePendingDisabled = "true";
          button.disabled = true;
        }
      } else if (button.dataset.scenePendingDisabled === "true") {
        button.disabled = false;
        delete button.dataset.scenePendingDisabled;
      }
    });
  }

  render(view, notice = null, showPassTime = false) {
    if (!view?.active || !view.scene || !view.block) {
      throw new Error("ScenePlayer requires an active scene view.");
    }

    ensureSceneLayout(this.root);

    // The media host is deliberately independent from the dialogue markup.
    // Text, choices, checks and feedback can be replaced without ever
    // detaching the image/video element from the document.
    const mediaHost = this.root.querySelector("[data-scene-media-host]");
    const nextMediaKey = view.media ? JSON.stringify(view.media) : null;
    if (nextMediaKey !== this.mediaKey || (nextMediaKey !== null && (!this.mediaElement?.isConnected || this.mediaElement.parentElement !== mediaHost))) {
      mediaHost.innerHTML = renderSceneMedia(view.media);
      this.mediaKey = nextMediaKey;
      this.mediaElement = mediaHost.querySelector("video, img");
    }

    this.root.querySelector("[data-scene-identity-host]").innerHTML =
      renderSceneIdentity(view.npc);

    const block = view.block;

    this.root.querySelector(".scene-stage").innerHTML = renderSceneBlock(view);

    const feedback = this.root.querySelector("[data-scene-feedback-host]");
    feedback.innerHTML = `
      ${view.lastCheckResult ? `<p class="scene-check-feedback" role="status">${escapeHtml(formatCheckFeedback(view.lastCheckResult))}</p>` : ""}
      ${notice ? `<p class="scene-notice" role="status">${escapeHtml(notice)}</p>` : ""}
    `;

    this.root.querySelector(".scene-screen__footer").innerHTML = renderSceneFooter(
      block,
      showPassTime && typeof this.onPassTime === "function",
    );

    if (this.actionPending) this.setActionPending(true);

    const releasePendingAction = () => this.setActionPending(false);
    const runAction = (button, action) => {
      button?.addEventListener("click", () => {
        if (this.actionPending || button.disabled) return;
        this.setActionPending(true);
        try {
          const result = action();
          if (result && typeof result.then === "function") {
            result.then(releasePendingAction, releasePendingAction);
          } else {
            releasePendingAction();
          }
        } catch (error) {
          releasePendingAction();
          throw error;
        }
      });
    };

    runAction(this.root.querySelector('[data-scene-action="continue"]'), () => this.onContinue());
    runAction(this.root.querySelector('[data-scene-action="check"]'), () => this.onResolveCheck?.());
    runAction(this.root.querySelector('[data-scene-action="end"]'), () => this.onEnd?.());
    runAction(this.root.querySelector('[data-scene-action="save-load"]'), () => this.onSaveLoad?.());
    runAction(this.root.querySelector('[data-scene-action="pass-time"]'), () => this.onPassTime?.());
    this.root.querySelectorAll("[data-scene-choice]").forEach((button) => {
      runAction(button, () => this.onChoose(button.dataset.sceneChoice));
    });
  }
}
