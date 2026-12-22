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
  constructor({ root, game, settings = {}, settingsStorage = null }) {
    if (!root) {
      throw new Error("App requires a valid root element.");
    }
    if (!game) {
      throw new Error("App requires a Game instance.");
    }

    this.root = root;
    this.game = game;
    this.settings = settings;
    this.settingsStorage = settingsStorage;
    this.screen = "main-menu";
    this.characterDraft = null;
    this.gameSection = "home";
    this.notificationSequence = 0;
    this.notificationHost = document.createElement("div");
    this.notificationHost.className = "toast-stack";
    this.notificationHost.setAttribute("aria-live", "polite");
    this.notificationHost.setAttribute("aria-relevant", "additions");
    document.body.appendChild(this.notificationHost);

    this.saveReturnScreen = "main-menu";
    const showQuestNotice = (message) => {
      queueMicrotask(() => {
        if (this.screen === "game") this.renderGameScreen();
      });
    };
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
      this.render();
    });

    this.game.events.subscribe("quest:outcome-failed", ({ message }) => {
      this.notify(
        `Quest outcome effects could not be applied: ${message}`,
        "error",
      );
    });

    this.game.events.subscribe("quest:trigger-failed", ({ message }) => {
      this.notify(message, "error");
    });

    this.game.events.subscribe(
      "quest:objective-completed",
      ({ objectiveTitle }) => {
        if (!objectiveTitle) return;

        this.notify(
          `Objective completed: ${objectiveTitle}`,
          "success",
        );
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
        this.notify(feedback, "info");
      }
    });

    this.game.events.subscribe("scene:completed", (result) => {
      if (!["scene", "conversation"].includes(this.screen)) {
        return;
      }

      this.screen = "game";

      if (!result.completed && result.message) {
        this.notify(result.message, "error");
      }

      this.render();
    });

    this.game.events.subscribe("check:resolved", (result) => {
      this.notify(
        formatCheckResult(result, this.screen !== "conversation"),
        result.success ? "success" : "warning",
      );
    });

    this.game.events.subscribe("effect:expired", ({ notification }) => {
      this.notify(notification, "info");
    });

    this.game.events.subscribe("save:autosave-failed", ({ message }) => {
      this.notify(`Autosave failed: ${message}`, "error");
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
      "settings",
    ]);
    if (!supportedScreens.has(screen)) {
      throw new Error(`Unknown application screen: ${screen}`);
    }

    this.screen = screen;
    this.render();
  }

  notify(message, type = "info") {
    if (!message) return;

    const id = ++this.notificationSequence;

    const toast = document.createElement("div");
    toast.className = `toast-notification toast-notification--${type}`;
    toast.dataset.toastId = String(id);
    toast.setAttribute("role", type === "error" ? "alert" : "status");

    const icon = document.createElement("span");
    icon.className = "toast-notification__icon";
    icon.setAttribute("aria-hidden", "true");
    icon.textContent =
      type === "success" ? "✓" :
        type === "error" ? "!" :
          type === "warning" ? "⚠" : "i";

    const content = document.createElement("span");
    content.className = "toast-notification__message";
    content.textContent = String(message);

    toast.append(icon, content);
    this.notificationHost.appendChild(toast);

    setTimeout(() => {
      toast.classList.add("is-leaving");

      setTimeout(() => {
        toast.remove();
      }, 200);
    }, 5000);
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
    if (this.screen === "settings") {
      this.renderSettingsScreen();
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
            <button type="button" class="button-secondary" data-action="open-settings">Settings</button>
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
    this.root
      .querySelector('[data-action="open-settings"]')
      .addEventListener("click", () => this.navigate("settings"));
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
            ${validation.isValid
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

  bindCardActivation(selector, callback) {
    this.root.querySelectorAll(selector).forEach((card) => {
      const activate = () => {
        if (card.classList.contains("is-unavailable")) return;
        callback(card);
      };

      card.addEventListener("click", activate);

      card.addEventListener("keydown", (event) => {
        if (event.key !== "Enter" && event.key !== " ") return;

        event.preventDefault();
        activate();
      });
    });
  }

  renderGameScreen() {
    const activityView = this.game.getActivityView();
    this.root.innerHTML = renderGameScreen(
      this.game.getSnapshot(),
      this.gameSection,
      activityView,
      this.game.getQuestJournalView(),
      this.game.getInfluenceView(),
      this.game.getPortraitView(),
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


    this.bindCardActivation("[data-main-activity]", (card) => {
      const result = this.game.selectMainActivity(
        card.dataset.mainActivity,
      );

      if (result?.message) {
        this.notify(
          result.message,
          result.success === false ? "error" : "info",
        );
      }

      this.gameSection = "activities";
      this.renderGameScreen();
    });

    this.bindCardActivation("[data-start-conversation]", (card) => {
      const result = this.game.startConversation(
        card.dataset.conversationNpc,
        card.dataset.startConversation,
      );

      if (!result.success) {
        this.notify(result.message, "error");
      }
    });

    this.bindCardActivation(
      "[data-start-unknown-conversation]",
      (card) => {
        const result = this.game.startConversationAtUnknownSlot(
          Number(card.dataset.startUnknownConversation),
        );

        if (!result.success) {
          this.notify(result.message, "error");
        }
      },
    );

    this.bindCardActivation("[data-sub-activity]", (card) => {
      const result = this.game.performSubActivity(
        card.dataset.subActivity,
      );

      if (!result.success) {
        this.notify(result.message, "error");
      }

      if (result.notifications?.length) {
        result.notifications.forEach((message) => {
          this.notify(message, "info");
        });
      }

      if (this.screen !== "scene") {
        this.renderGameScreen();
      }
    });

    this.root
      .querySelectorAll('[data-action="sleep"]')
      .forEach((control) => {
        control.addEventListener("click", () => {
          const result = this.game.sleep();

          if (!result.success) {
            this.notify(result.message, "error");
          }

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

    const snapshot = this.game.getSnapshot();
    const activityView = this.game.getActivityView();

    this.root.innerHTML = renderGameScreen(
      snapshot,
      "scene",
      activityView,
      this.game.getQuestJournalView(),
      this.game.getInfluenceView(),
      this.game.getPortraitView(),
    );

    this.scenePlayer.root = this.root.querySelector(".scene-host");

    this.scenePlayer.render(
      view,
      null,
      view.source?.type === "activity" &&
      Boolean(snapshot.activity.mainActivityId),
    );

    this.bindPortraitFallbacks();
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

    this.root.innerHTML = renderGameScreen(
      snapshot,
      "scene",
      activityView,
      this.game.getQuestJournalView(),
      this.game.getInfluenceView(),
      this.game.getPortraitView(),
    );

    this.conversationPlayer.root =
      this.root.querySelector(".scene-host");

    this.conversationPlayer.render(view);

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

    if (!result.success) {
      this.notify(result.message, "error");
    } else {
      this.screen = "game";
      this.gameSection = "activities";
    }

    this.render();
  }

  openSaveLoad(returnScreen) {
    this.saveReturnScreen = returnScreen;
    this.screen = "save-load";
    this.render();
  }

  async renderSaveLoadScreen() {
    this.root.innerHTML = `
      <main class="app-shell app-shell--centered">
        <section class="panel">
          <p>Loading saves...</p>
        </section>
      </main>
    `;

    const listing = await this.game.listSaves();

    // L'utilisateur a pu quitter l'écran pendant le chargement.
    if (this.screen !== "save-load") return;

    const saves = listing.success ? listing.saves : [];
    const message = !listing.success
      ? { success: false, text: listing.message }
      : null;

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

        this.render();
      });

    this.root
      .querySelector('[data-action="save-create"]')
      ?.addEventListener("click", async () => {
        const result = await this.game.createSave();

        this.notify(
          result.success ? "Game saved to a new slot." : result.message,
          result.success ? "success" : "error",
        );

        await this.renderSaveLoadScreen();
      });

    this.root.querySelectorAll("[data-save-load]").forEach((button) => {
      button.addEventListener("click", async () => {
        const result = await this.game.loadSave(button.dataset.saveLoad);

        if (!result.success) {
          this.notify(result.message, "error");
          return;
        }

        const state = this.game.getSnapshot();
        this.gameSection = "home";

        if (state.scene.active) {
          this.screen = state.dialogue.active ? "conversation" : "scene";
        } else {
          this.screen = "game";
        }

        this.notify("Game loaded.", "success");
        this.render();
      });
    });

    this.root
      .querySelectorAll("[data-save-overwrite]")
      .forEach((button) => {
        button.addEventListener("click", async () => {
          const slotId = button.dataset.saveOverwrite;

          if (!globalThis.confirm("Overwrite this save slot?")) {
            return;
          }

          const result = await this.game.overwriteSave(slotId);

          this.notify(
            result.success ? "Save overwritten." : result.message,
            result.success ? "success" : "error",
          );

          await this.renderSaveLoadScreen();
        });
      });

    this.root.querySelectorAll("[data-save-delete]").forEach((button) => {
      button.addEventListener("click", async () => {
        if (!globalThis.confirm("Delete this save? This cannot be undone.")) {
          return;
        }

        const result = await this.game.deleteSave(button.dataset.saveDelete);

        this.notify(
          result.success ? "Save deleted." : result.message,
          result.success ? "success" : "error",
        );

        await this.renderSaveLoadScreen();
      });
    });
  }

  handleSceneAction(action) {
    const result = action();

    if (result.checkResult) {
      // The check:resolved event handles this notification.
    } else {
      if (result.notifications?.length) {
        result.notifications.forEach((message) => {
          this.notify(message, "info");
        });
      } else if (!result.success && result.message) {
        this.notify(result.message, "error");
      }
    }

    if (
      this.screen === "conversation" &&
      this.game.getDialogueView().active
    ) {
      this.renderConversationScreen();
    } else if (
      this.screen === "scene" &&
      this.game.getSceneView().active
    ) {
      this.renderSceneScreen();
    } else if (this.screen === "game") {
      this.renderGameScreen();
    }
  }
}
