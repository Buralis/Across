import { escapeHtml } from "./escapeHtml.js";

function renderResponseChoices(choices) {
  return `
    <section class="scene-choices" aria-labelledby="conversation-choice-heading">
      <span class="scene-kicker">YOUR RESPONSE</span>
      <h2 id="conversation-choice-heading">What do you say?</h2>
      <div class="scene-choices__list">
        ${choices
          .map(
            (choice) => `
              <div class="scene-choice">
                <button
                  type="button"
                  class="scene-choice__button"
                  data-conversation-choice="${escapeHtml(choice.id)}"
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

function renderCurrentBlock(view) {
  const { block } = view.scene;
  if (block.type === "choice") {
    return renderResponseChoices(view.scene.choices);
  }
  if (block.type === "check") {
    return `
      <article class="scene-text conversation-check">
        <span class="scene-kicker">D100 CHECK</span>
        <p>${escapeHtml(block.prompt ?? "Resolve the check to continue.")}</p>
        <span class="conversation-check__hint">The result will determine how the conversation continues.</span>
      </article>
    `;
  }
  if (block.type === "text" || block.type === "end") {
    const speaker =
      block.type === "end"
        ? "Narration"
        : block.speaker === "npc"
          ? view.npc.name
          : block.speaker === "player"
            ? "You"
            : block.speaker === "narrator"
              ? "Narration"
              : block.speaker;
    return `
      <article class="scene-text scene-text--dialogue">
        ${speaker ? `<span class="scene-text__speaker">${escapeHtml(speaker)}</span>` : ""}
        <p>${escapeHtml(block.type === "end" ? block.text ?? "" : block.content)}</p>
      </article>
    `;
  }
  return '<p class="scene-error">This conversation block is not supported.</p>';
}

function formatCheckFeedback(result) {
  const outcome = result.outcome
    .split("_")
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
  return `D100: ${String(result.roll).padStart(2, "0")} · ${outcome}.`;
}

export class ConversationPlayer {
  constructor({
    root,
    onContinue,
    onChoose,
    onResolveCheck,
    onEnd,
    onSaveLoad = null,
  }) {
    if (!root) {
      throw new Error("ConversationPlayer requires a root element.");
    }

    this.root = root;
    this.onContinue = onContinue;
    this.onChoose = onChoose;
    this.onResolveCheck = onResolveCheck;
    this.onEnd = onEnd;
    this.onSaveLoad = onSaveLoad;
  }

  render(view, notice = null, playerSidebar = "", relationshipFeedback = null) {
    if (!view?.active || !view.scene?.active || !view.scene.block) {
      throw new Error("ConversationPlayer requires an active conversation view.");
    }

    const block = view.scene.block;
    const canContinue =
      block.type === "text" ||
      (block.type === "end" && typeof block.text === "string");
    const isChoice = block.type === "choice";
    const isCheck = block.type === "check";
    const portrait = view.npc.portrait
      ? `<img class="conversation-screen__portrait" src="/${escapeHtml(view.npc.portrait)}" alt="" />`
      : `<span class="conversation-screen__portrait conversation-screen__portrait--placeholder" aria-hidden="true">${escapeHtml(view.npc.name.slice(0, 1))}</span>`;

    this.root.innerHTML = `
      ${playerSidebar ? '<div class="life-game conversation-game">' : ""}
      ${playerSidebar}
      ${playerSidebar ? '<div class="life-game__main conversation-game__main">' : ""}
      <main class="scene-screen conversation-screen">
        <header class="scene-screen__header conversation-screen__header">
          <a class="scene-screen__brand" href="#" aria-label="Across">ACROSS</a>
          <div class="scene-screen__title">
            <span class="scene-kicker">IN CONVERSATION</span>
            <strong>${escapeHtml(view.title)}</strong>
          </div>
          <div class="scene-screen__tools">
            <button type="button" class="scene-screen__save" data-conversation-action="save-load">Save &amp; Load</button>
            <button type="button" class="scene-screen__save" data-conversation-action="end">End conversation</button>
          </div>
        </header>
        <section class="conversation-screen__identity">
          ${portrait}
          <div>
            <h1>${escapeHtml(view.npc.name)}</h1>
            <p>${view.activityName ? `At ${escapeHtml(view.activityName)}` : "Conversation"}</p>
          </div>
        </section>
        ${
          relationshipFeedback
            ? `<p class="relationship-feedback" role="status">${escapeHtml(relationshipFeedback)}</p>`
            : ""
        }
        <section class="scene-stage conversation-screen__stage" aria-live="polite">
          ${
            view.lastResponseText
              ? `<article class="scene-text scene-text--player"><span class="scene-text__speaker">You</span><p>${escapeHtml(view.lastResponseText)}</p></article>`
              : ""
          }
          ${renderCurrentBlock(view)}
        </section>
        ${
          view.scene.lastCheckResult
            ? `<p class="conversation-screen__check-feedback" role="status">${escapeHtml(formatCheckFeedback(view.scene.lastCheckResult))}</p>`
            : ""
        }
        ${notice ? `<p class="scene-notice" role="status">${escapeHtml(notice)}</p>` : ""}
        <footer class="scene-screen__footer">
          ${
            canContinue
              ? `<button type="button" class="scene-continue" data-conversation-action="continue">${block.type === "end" ? "Return to activity" : "Continue"} <span aria-hidden="true">→</span></button>`
              : isCheck
                ? '<button type="button" class="scene-continue" data-conversation-action="check">Resolve check <span aria-hidden="true">→</span></button>'
                : isChoice
                  ? '<span class="scene-screen__prompt">Choose how to respond.</span>'
                  : '<span class="scene-screen__prompt">Conversation</span>'
          }
        </footer>
      </main>
      ${playerSidebar ? "</div></div>" : ""}
    `;

    this.root
      .querySelector('[data-conversation-action="continue"]')
      ?.addEventListener("click", () => this.onContinue());
    this.root
      .querySelector('[data-conversation-action="check"]')
      ?.addEventListener("click", () => this.onResolveCheck());
    this.root
      .querySelector('[data-conversation-action="end"]')
      ?.addEventListener("click", () => this.onEnd());
    this.root
      .querySelector('[data-conversation-action="save-load"]')
      ?.addEventListener("click", () => this.onSaveLoad?.());
    this.root
      .querySelectorAll("[data-conversation-choice]")
      .forEach((button) => {
        button.addEventListener("click", () =>
          this.onChoose(button.dataset.conversationChoice),
        );
      });
  }
}
