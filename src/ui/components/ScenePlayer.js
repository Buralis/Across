import { escapeHtml } from "./escapeHtml.js";

function renderMediaFallback(kind) {
  const label =
    kind === "image" ? "This image could not be loaded." : "This video could not be loaded.";

  return `
    <div class="scene-media-fallback" role="status" hidden>
      <span class="scene-media-fallback__symbol" aria-hidden="true">!</span>
      <p>${label}</p>
    </div>
  `;
}

function renderSceneBlock(block, choices) {
  if (block.type === "text") {
    const presentation =
      ["dialogue", "thought"].includes(block.presentationStyle)
        ? ` scene-text--${block.presentationStyle}`
        : "";

    return `
      <article class="scene-text${presentation}">
        ${block.speaker ? `<span class="scene-text__speaker">${escapeHtml(block.speaker)}</span>` : ""}
        <p>${escapeHtml(block.content)}</p>
      </article>
    `;
  }

  if (block.type === "image") {
    return `
      <figure class="scene-media">
        <img
          src="/${escapeHtml(block.src)}"
          alt="${escapeHtml(block.alt ?? "")}"
          loading="eager"
        />
        ${renderMediaFallback("image")}
      </figure>
    `;
  }

  if (block.type === "video") {
    return `
      <div class="scene-media scene-media--video">
        <video
          src="/${escapeHtml(block.src)}"
          ${block.controls === false ? "" : "controls"}
          ${block.autoplay ? "autoplay" : ""}
          playsinline
          preload="metadata"
        ></video>
        ${renderMediaFallback("video")}
      </div>
    `;
  }

  if (block.type === "choice") {
    return `
      <section class="scene-choices" aria-labelledby="scene-choice-heading">
        <span class="scene-kicker">YOUR RESPONSE</span>
        <h2 id="scene-choice-heading">What do you do?</h2>
        <div class="scene-choices__list">
          ${choices
            .map(
              (choice) => `
                <div class="scene-choice">
                  <button
                    type="button"
                    class="scene-choice__button"
                    data-scene-choice="${escapeHtml(choice.id)}"
                    ${choice.available ? "" : "disabled"}
                  >
                    <span>${escapeHtml(choice.text)}</span>
                    <span class="scene-choice__arrow" aria-hidden="true">→</span>
                  </button>
                  ${
                    choice.available
                      ? ""
                      : `<p class="scene-choice__reason">${escapeHtml(choice.unavailableReason)}</p>`
                  }
                </div>
              `,
            )
            .join("")}
        </div>
      </section>
    `;
  }

  return '<p class="scene-error">This scene block is not supported.</p>';
}

export class ScenePlayer {
  constructor({
    root,
    onContinue,
    onChoose,
    onPassTime = null,
    onSaveLoad = null,
  }) {
    if (!root) {
      throw new Error("ScenePlayer requires a root element.");
    }

    this.root = root;
    this.onContinue = onContinue;
    this.onChoose = onChoose;
    this.onPassTime = onPassTime;
    this.onSaveLoad = onSaveLoad;
  }

  render(view, notice = null, showPassTime = false) {
    if (!view?.active || !view.scene || !view.block) {
      throw new Error("ScenePlayer requires an active scene view.");
    }

    const blockIndex = view.scene.blocks.findIndex(
      (block) => block.id === view.blockId,
    );
    const canContinue = ["text", "image", "video"].includes(
      view.block.type,
    );

    this.root.innerHTML = `
      <main class="scene-screen">
        <header class="scene-screen__header">
          <a class="scene-screen__brand" href="#" aria-label="Across">ACROSS</a>
          <div class="scene-screen__title">
            <span class="scene-kicker">SCENE</span>
            <strong>${escapeHtml(view.scene.title ?? view.scene.id)}</strong>
          </div>
          <div class="scene-screen__tools">
            ${showPassTime ? '<button type="button" class="scene-screen__save" data-scene-action="pass-time">Pass Time</button>' : ""}
            <button type="button" class="scene-screen__save" data-scene-action="save-load">Save &amp; Load</button>
            <span class="scene-screen__progress">${blockIndex + 1} / ${view.scene.blocks.length}</span>
          </div>
        </header>
        <section class="scene-stage" aria-live="polite">
          ${renderSceneBlock(view.block, view.choices)}
        </section>
        ${notice ? `<p class="scene-notice" role="status">${escapeHtml(notice)}</p>` : ""}
        <footer class="scene-screen__footer">
          ${
            canContinue
              ? '<button type="button" class="scene-continue" data-scene-action="continue">Continue <span aria-hidden="true">→</span></button>'
              : '<span class="scene-screen__prompt">Choose how to respond.</span>'
          }
        </footer>
      </main>
    `;

    this.root
      .querySelector('[data-scene-action="continue"]')
      ?.addEventListener("click", () => this.onContinue());
    this.root
      .querySelector('[data-scene-action="save-load"]')
      ?.addEventListener("click", () => this.onSaveLoad?.());
    this.root
      .querySelector('[data-scene-action="pass-time"]')
      ?.addEventListener("click", () => this.onPassTime?.());

    this.root.querySelectorAll("[data-scene-choice]").forEach((button) => {
      button.addEventListener("click", () =>
        this.onChoose(button.dataset.sceneChoice),
      );
    });

    this.root
      .querySelectorAll(".scene-media img, .scene-media video")
      .forEach((media) => {
        media.addEventListener("error", () => {
          media.hidden = true;
          const fallback = media.parentElement.querySelector(
            ".scene-media-fallback",
          );
          fallback.hidden = false;
        });
      });
  }
}
