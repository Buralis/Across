import {
  renderGameScreen,
  renderPlayerSidebar,
} from "../ui/screens/GameScreen.js";
import { ScenePlayer } from "../ui/components/ScenePlayer.js";
import { ConversationPlayer } from "../ui/components/ConversationPlayer.js";
import { renderSaveLoadScreen } from "../ui/screens/SaveLoadScreen.js";

function formatCheckResult(result, includeTarget = true) {
  const outcome = result.outcome
    .split("_")
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
  return includeTarget
    ? `D100: ${String(result.roll).padStart(2, "0")} · Target ${result.target} · ${outcome}.`
    : `D100: ${String(result.roll).padStart(2, "0")} · ${outcome}.`;
}

export class App {
  constructor({ root, game }) {
    if (!root) {
      throw new Error("App requires a valid root element.");
    }
    if (!game) {
      throw new Error("App requires a Game instance.");
    }

    this.root = root;
    this.game = game;
    this.screen = "main-menu";
    this.characterDraft = null;
    this.gameSection = "home";
    this.gameMessage = null;
    this.notifications = [];
    this.notificationSequence = 0;
    this.relationshipFeedback = null;
    this.sceneMessage = null;
    this.saveLoadMessage = null;
    this.saveReturnScreen = "main-menu";
    const showQuestNotice = (message) => {
      queueMicrotask(() => {
        this.gameMessage = { success: false, message };
        if (this.screen === "game") this.renderGameScreen();
      });
    };
    this.game.events.subscribe("quest:outcome-failed", ({ message }) =>
      showQuestNotice(`Quest outcome effects could not be applied: ${message}`),
    );
    this.game.events.subscribe("quest:trigger-failed", ({ message }) =>
      showQuestNotice(message),
    );
    this.game.events.subscribe(
      "quest:objective-completed",
      ({ objectiveTitle }) => {
        if (!objectiveTitle) return;

        const notification = {
          id: ++this.notificationSequence,
          message: `Objective completed: ${objectiveTitle}`,
        };

        this.notifications.push(notification);

        if (this.screen === "game") {
          this.renderGameScreen();
        }

        setTimeout(() => {
          this.notifications = this.notifications.filter(
            (item) => item.id !== notification.id,
          );

          this.root
            .querySelector(`[data-toast-id="${notification.id}"]`)
            ?.remove();
        }, 5000);
      },
    );
    this.game.events.subscribe("game:domain-event", (event) => {
      if (event.type !== "relationship.changed") return;
      const sourceType = event.payload.source?.type;
      if (
        sourceType !== "dialogue" &&
        !(sourceType === "scene_choice" && this.screen === "conversation")
      ) {
        return;
      }
      const feedback = this.game.getRelationshipFeedback(
        event.payload.characterId,
        event.payload.change,
      );
      if (feedback) {
        this.relationshipFeedback = feedback;
        if (this.screen === "game") this.renderGameScreen();
      }
    });
    this.game.events.subscribe("player:appearance-changed", () => {
      if (this.screen === "game") this.renderGameScreen();
      if (this.screen === "conversation") this.renderConversationScreen();
    });
    this.scenePlayer = new ScenePlayer({
      root: this.root,
      onContinue: () =>
        this.handleSceneAction(() => this.game.continueScene()),
      onChoose: (choiceId) =>
        this.handleSceneAction(() =>
          this.game.chooseSceneOption(choiceId),
        ),
      onPassTime: () => this.handlePassTime(),
      onSaveLoad: () => this.openSaveLoad("scene"),
    });
    this.conversationPlayer = new ConversationPlayer({
      root: this.root,
      onContinue: () =>
        this.handleSceneAction(() => this.game.continueScene()),
      onChoose: (choiceId) =>
        this.handleSceneAction(() => this.game.chooseSceneOption(choiceId)),
      onResolveCheck: () =>
        this.handleSceneAction(() => this.game.resolveDialogueCheck()),
      onEnd: () =>
        this.handleSceneAction(() => this.game.endConversation()),
      onSaveLoad: () => this.openSaveLoad("conversation"),
    });

    this.game.events.subscribe("scene:started", () => {
      this.screen = this.game.getSnapshot().dialogue.active
        ? "conversation"
        : "scene";
      this.sceneMessage = null;
      this.render();
    });
    this.game.events.subscribe("scene:completed", (result) => {
      if (!["scene", "conversation"].includes(this.screen)) {
        return;
      }

      this.screen = "game";
      this.sceneMessage = null;
      this.gameMessage = result.completed
        ? null
        : {
            success: false,
            message: result.message,
          };
      this.render();
    });
    this.game.events.subscribe("check:resolved", (result) => {
      const notice = formatCheckResult(
        result,
        this.screen !== "conversation",
      );
      if (this.screen === "scene") {
        this.sceneMessage = notice;
        return;
      }
      if (this.screen === "conversation") {
        return;
      }
      if (this.screen === "game") {
        this.gameMessage = { success: result.success, message: notice };
        this.render();
      }
    });
    this.game.events.subscribe("effect:expired", ({ notification }) => {
      const previous =
        this.gameMessage?.success === true ? this.gameMessage.message : "";
      this.gameMessage = {
        success: true,
        message: [previous, notification].filter(Boolean).join(" "),
      };
    });
    this.game.events.subscribe("save:autosave-failed", ({ message }) => {
      this.gameMessage = {
        success: false,
        message: `Autosave failed: ${message}`,
      };
    });
  }

  initialize() {
    this.render();
  }

  navigate(screen) {
    const supportedScreens = new Set([
      "main-menu",
      "character-creation",
      "game",
    ]);
    if (!supportedScreens.has(screen)) {
      throw new Error(`Unknown application screen: ${screen}`);
    }

    this.screen = screen;
    this.render();
  }

  render() {
    if (this.screen === "game") {
      this.renderGameScreen();
      return;
    }
    if (this.screen === "scene") {
      this.renderSceneScreen();
      return;
    }
    if (this.screen === "conversation") {
      this.renderConversationScreen();
      return;
    }
    if (this.screen === "save-load") {
      this.renderSaveLoadScreen();
      return;
    }
    if (this.screen === "character-creation") {
      this.renderCharacterCreationScreen();
      return;
    }

    this.renderMainMenu();
  }

  renderMainMenu() {
    this.root.innerHTML = `
      <main class="app-shell app-shell--centered">
        <section class="panel main-menu" aria-labelledby="game-title">
          <h1 id="game-title">Across</h1>
          <p class="main-menu__subtitle">Life Simulation &amp; Investigation Sandbox</p>
          <nav class="main-menu__actions" aria-label="Main menu">
            <button type="button" data-action="create-character">New Game</button>
            <button type="button" class="button-secondary" data-action="open-saves">Save &amp; Load</button>
          </nav>
        </section>
      </main>
    `;

    this.root
      .querySelector('[data-action="create-character"]')
      .addEventListener("click", () => {
        this.characterDraft = this.game.getCharacterCreationDraft();
        this.navigate("character-creation");
      });
    this.root
      .querySelector('[data-action="open-saves"]')
      .addEventListener("click", () => this.openSaveLoad("main-menu"));
  }

  renderCharacterCreationScreen() {
    if (!this.characterDraft) {
      this.characterDraft = this.game.getCharacterCreationDraft();
    }

    const attributeNames =
      this.game.characterCreation.ATTRIBUTE_NAMES;
    const attributeIds =
      this.game.characterCreation.ATTRIBUTE_IDS;
    const remainingPoints =
      this.game.characterCreation.getRemainingPoints(
        this.characterDraft,
      );
    const validation =
      this.game.validateCharacterCreation(this.characterDraft);

    this.root.innerHTML = `
      <main class="app-shell app-shell--centered">
        <form class="panel character-creation" novalidate>
          <header class="character-creation__header">
            <button class="button-link" type="button" data-action="back">
              Back
            </button>
            <div>
              <p class="eyebrow">New Game</p>
              <h1>Create Your Character</h1>
            </div>
          </header>

          <fieldset class="character-creation__identity">
            <legend>Character Identity</legend>
            <label>
              <span>First name</span>
              <input
                type="text"
                name="firstName"
                maxlength="40"
                value="${this.escapeHtml(this.characterDraft.firstName)}"
                autocomplete="given-name"
                required
              />
            </label>
            <label>
              <span>Last name</span>
              <input
                type="text"
                name="lastName"
                maxlength="40"
                value="${this.escapeHtml(this.characterDraft.lastName)}"
                autocomplete="family-name"
                required
              />
            </label>
          </fieldset>

          <fieldset class="character-creation__attributes">
            <legend>Core Attributes</legend>
            <div class="attribute-summary">
              <div>
                <span>Bonus points left</span>
                <strong>${remainingPoints}</strong>
              </div>
              <div>
                <span>Allowed range</span>
                <strong>0 - 10</strong>
              </div>
            </div>
            <div class="attribute-list">
              ${attributeIds
                .map((attributeId) => {
                  const value =
                    this.characterDraft.attributes[attributeId];
                  return `
                    <div class="attribute-row">
                      <div>
                        <strong>${attributeNames[attributeId]}</strong>
                        <span>0 - 10</span>
                      </div>
                      <div class="attribute-controls">
                        <button
                          type="button"
                          data-adjust="${attributeId}"
                          data-change="-1"
                          aria-label="Decrease ${attributeNames[attributeId]}"
                          ${value <= 0 ? "disabled" : ""}
                        >−</button>
                        <output aria-live="polite">${value}</output>
                        <button
                          type="button"
                          data-adjust="${attributeId}"
                          data-change="1"
                          aria-label="Increase ${attributeNames[attributeId]}"
                          ${value >= 10 || remainingPoints <= 0 ? "disabled" : ""}
                        >+</button>
                      </div>
                    </div>
                  `;
                })
                .join("")}
            </div>
          </fieldset>

          <div class="validation-summary" aria-live="polite">
            ${
              validation.isValid
                ? '<p class="validation-summary__success">Character is ready.</p>'
                : validation.errors
                    .map((error) => `<p>${this.escapeHtml(error)}</p>`)
                    .join("")
            }
          </div>

          <footer class="character-creation__footer">
            <button type="submit" ${validation.isValid ? "" : "disabled"}>
              Confirm Character
            </button>
          </footer>
        </form>
      </main>
    `;

    this.root
      .querySelector('[data-action="back"]')
      .addEventListener("click", () => this.navigate("main-menu"));

    const firstNameInput = this.root.querySelector('[name="firstName"]');
    const lastNameInput = this.root.querySelector('[name="lastName"]');

    firstNameInput.addEventListener("input", (event) => {
      this.characterDraft.firstName = event.target.value;
      this.refreshCharacterValidation();
    });
    lastNameInput.addEventListener("input", (event) => {
      this.characterDraft.lastName = event.target.value;
      this.refreshCharacterValidation();
    });

    this.root
      .querySelectorAll("[data-adjust]")
      .forEach((button) => {
        button.addEventListener("click", () => {
          this.characterDraft =
            this.game.adjustCharacterAttribute(
              this.characterDraft,
              button.dataset.adjust,
              Number(button.dataset.change),
            );
          this.render();
        });
      });

    this.root
      .querySelector("form")
      .addEventListener("submit", (event) => {
        event.preventDefault();

        try {
          this.game.createCharacter(this.characterDraft);
          this.characterDraft = null;
          this.navigate("game");
        } catch (error) {
          this.renderCharacterCreationValidationError(error);
        }
      });
  }

  refreshCharacterValidation() {
    const validation =
      this.game.validateCharacterCreation(this.characterDraft);
    const submitButton =
      this.root.querySelector('[type="submit"]');
    const summary =
      this.root.querySelector(".validation-summary");

    submitButton.disabled = !validation.isValid;
    summary.innerHTML = validation.isValid
      ? '<p class="validation-summary__success">Character is ready.</p>'
      : validation.errors
          .map((error) => `<p>${this.escapeHtml(error)}</p>`)
          .join("");
  }

  renderCharacterCreationValidationError(error) {
    const summary = this.root.querySelector(".validation-summary");
    if (!summary) {
      return;
    }

    const errors =
      error.validationErrors?.length > 0
        ? error.validationErrors
        : [error.message];

    summary.innerHTML = errors
      .map((message) => `<p>${this.escapeHtml(message)}</p>`)
      .join("");
  }

  escapeHtml(value) {
    return String(value)
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#039;");
  }

  renderGameScreen() {
    const activityView = this.game.getActivityView();
    this.root.innerHTML = renderGameScreen(
      this.game.getSnapshot(),
      this.gameSection,
      activityView,
      this.gameMessage,
      this.game.getQuestJournalView(),
      this.game.getInfluenceView(),
      this.game.getPortraitView(),
      this.notifications,
      this.relationshipFeedback,
    );

    this.root.querySelectorAll("[data-game-panel]").forEach((control) => {
      control.addEventListener("click", (event) => {
        event.preventDefault();
        this.gameSection = control.dataset.gamePanel;
        this.renderGameScreen();
      });
    });

    this.root
      .querySelector('[data-action="inventory"]')
      ?.addEventListener("click", () => {
        this.gameSection = "inventory";
        this.renderGameScreen();
      });
    this.bindPassTimeAction();

    this.root
      .querySelector('[data-action="save-load"]')
      ?.addEventListener("click", () => this.openSaveLoad("game"));

    this.root
      .querySelectorAll("[data-main-activity]")
      .forEach((control) => {
        control.addEventListener("click", () => {
          this.gameMessage = this.game.selectMainActivity(
            control.dataset.mainActivity,
          );
          this.gameSection = "activities";
          this.renderGameScreen();
        });
      });

    this.root
      .querySelectorAll("[data-start-conversation]")
      .forEach((control) => {
        control.addEventListener("click", () => {
          const result = this.game.startConversation(
            control.dataset.conversationNpc,
            control.dataset.startConversation,
          );
          if (!result.success) {
            this.gameMessage = { success: false, message: result.message };
            this.render();
          }
        });
      });

    this.root
      .querySelectorAll("[data-start-unknown-conversation]")
      .forEach((control) => {
        control.addEventListener("click", () => {
          const result = this.game.startConversationAtUnknownSlot(
            Number(control.dataset.startUnknownConversation),
          );
          if (!result.success) {
            this.gameMessage = { success: false, message: result.message };
            this.render();
          }
        });
      });

    this.root
      .querySelectorAll("[data-sub-activity]")
      .forEach((control) => {
        control.addEventListener("click", () => {
          const result = this.game.performSubActivity(
            control.dataset.subActivity,
          );

          this.gameMessage = result.success ? null : result;

          if (this.screen !== "scene") {
            this.renderGameScreen();
          }
        });
      });
    this.root
      .querySelectorAll('[data-action="sleep"]')
      .forEach((control) => {
        control.addEventListener("click", () => {
          this.gameMessage = this.game.sleep();
          this.renderGameScreen();
        });
      });

    this.bindPortraitFallbacks();
  }

  bindPortraitFallbacks() {
    this.root.querySelectorAll("[data-portrait-image]").forEach((image) => {
      image.addEventListener(
        "error",
        () => {
          image.remove();

          const portrait = this.root.querySelector(".player-portrait");

          if (
            portrait &&
            !portrait.querySelector("[data-portrait-image]")
          ) {
            portrait.classList.replace("has-image", "is-fallback");
          }
        },
        { once: true },
      );
    });
  }

  renderSceneScreen() {
    if (this.game.getSnapshot().dialogue.active) {
      this.screen = "conversation";
      this.renderConversationScreen();
      return;
    }
    const view = this.game.getSceneView();
    if (!view.active) {
      this.screen = "game";
      this.renderGameScreen();
      return;
    }

    this.scenePlayer.render(
      view,
      this.sceneMessage,
      view.source?.type === "activity" &&
        Boolean(this.game.getSnapshot().activity.mainActivityId),
    );
  }

  renderConversationScreen() {
    const view = this.game.getDialogueView();
    if (!view.active) {
      this.screen = "game";
      this.renderGameScreen();
      return;
    }
    const snapshot = this.game.getSnapshot();
    const activityView = this.game.getActivityView();
    const sidebar = snapshot.player
      ? renderPlayerSidebar(
          snapshot,
          activityView.locations,
          this.game.getInfluenceView(),
          this.game.getPortraitView(),
        )
      : "";
    this.conversationPlayer.render(
      view,
      this.sceneMessage,
      sidebar,
      this.relationshipFeedback,
    );
    this.bindPassTimeAction();
    this.bindPortraitFallbacks();
  }

  bindPassTimeAction() {
    this.root
      .querySelector('[data-action="pass-time"]')
      ?.addEventListener("click", () => this.handlePassTime());
  }

  handlePassTime() {
    const result = this.game.passTime();
    this.gameMessage = result;
    if (result.success) {
      this.screen = "game";
      this.gameSection = "activities";
      this.sceneMessage = null;
    }
    this.render();
  }

  openSaveLoad(returnScreen) {
    this.saveReturnScreen = returnScreen;
    this.saveLoadMessage = null;
    this.screen = "save-load";
    this.render();
  }

  renderSaveLoadScreen() {
    const listing = this.game.listSaves();
    const saves = listing.success ? listing.saves : [];
    const message =
      this.saveLoadMessage ??
      (!listing.success
        ? { success: false, text: listing.message }
        : null);
    this.root.innerHTML = renderSaveLoadScreen({
      saves,
      canSave: Boolean(this.game.getSnapshot().player),
      message,
      returnLabel:
        this.saveReturnScreen === "conversation"
          ? "Return to Conversation"
          : this.saveReturnScreen === "scene"
          ? "Return to Scene"
          : this.saveReturnScreen === "game"
            ? "Return to Game"
            : "Main Menu",
    });

    this.root
      .querySelector('[data-action="save-back"]')
      .addEventListener("click", () => {
        const state = this.game.getSnapshot();
        this.screen =
          this.saveReturnScreen === "conversation" &&
          state.scene.active &&
          state.dialogue.active
            ? "conversation"
            : this.saveReturnScreen === "scene" && state.scene.active
            ? state.dialogue.active
              ? "conversation"
              : "scene"
            : this.saveReturnScreen === "game" && state.player
              ? "game"
              : "main-menu";
        this.saveLoadMessage = null;
        this.render();
      });

    this.root
      .querySelector('[data-action="save-create"]')
      ?.addEventListener("click", () => {
        const result = this.game.createSave();
        this.saveLoadMessage = {
          success: result.success,
          text: result.success
            ? "Game saved to a new slot."
            : result.message,
        };
        this.renderSaveLoadScreen();
      });

    this.root.querySelectorAll("[data-save-load]").forEach((button) => {
      button.addEventListener("click", () => {
        const result = this.game.loadSave(button.dataset.saveLoad);
        if (!result.success) {
          this.saveLoadMessage = { success: false, text: result.message };
          this.renderSaveLoadScreen();
          return;
        }

        const state = this.game.getSnapshot();
        this.gameSection = "home";
        if (state.scene.active) {
          this.sceneMessage = "Game loaded.";
          this.screen = state.dialogue.active ? "conversation" : "scene";
        } else {
          this.gameMessage = { success: true, message: "Game loaded." };
          this.screen = "game";
        }
        this.saveLoadMessage = null;
        this.render();
      });
    });

    this.root
      .querySelectorAll("[data-save-overwrite]")
      .forEach((button) => {
        button.addEventListener("click", () => {
          const slotId = button.dataset.saveOverwrite;
          if (!globalThis.confirm("Overwrite this save slot?")) {
            return;
          }
          const result = this.game.overwriteSave(slotId);
          this.saveLoadMessage = {
            success: result.success,
            text: result.success ? "Save overwritten." : result.message,
          };
          this.renderSaveLoadScreen();
        });
      });

    this.root.querySelectorAll("[data-save-delete]").forEach((button) => {
      button.addEventListener("click", () => {
        if (!globalThis.confirm("Delete this save? This cannot be undone.")) {
          return;
        }
        const result = this.game.deleteSave(button.dataset.saveDelete);
        this.saveLoadMessage = {
          success: result.success,
          text: result.success ? "Save deleted." : result.message,
        };
        this.renderSaveLoadScreen();
      });
    });
  }

  handleSceneAction(action) {
    const result = action();
    if (result.checkResult) {
      const notice = formatCheckResult(
        result.checkResult,
        this.screen !== "conversation",
      );
      if (this.screen === "scene") {
        this.sceneMessage = notice;
      } else if (this.screen === "conversation") {
        this.sceneMessage = null;
      } else {
        this.gameMessage = {
          success: result.checkResult.success,
          message: notice,
        };
      }
    } else {
      const notice = result.notifications?.length
        ? result.notifications.join(" ")
        : result.message;

      if (this.screen === "scene") {
        this.sceneMessage = result.success ? null : notice;
      } else if (this.screen === "conversation") {
        this.sceneMessage = result.success ? null : notice;
      } else {
        this.gameMessage = result.success
          ? null
          : { success: false, message: notice };
      }
    }

    if (
      this.screen === "conversation" &&
      this.game.getDialogueView().active
    ) {
      this.renderConversationScreen();
    } else if (this.screen === "scene" && this.game.getSceneView().active) {
      this.renderSceneScreen();
    } else if (
      this.screen === "game" &&
      (result.checkResult || !result.success)
    ) {
      this.renderGameScreen();
    }
  }
}
