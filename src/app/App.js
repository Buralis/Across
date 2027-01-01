import {
  renderGameScreen,
  renderPlayerSidebar,
} from "../ui/screens/GameScreen.js";
import { ScenePlayer } from "../ui/components/ScenePlayer.js";
import { escapeHtml } from "../ui/components/escapeHtml.js";
import { analyzeSceneFlow, analyzeSceneJumpTargets, analyzeSceneChoiceReferences, analyzeSceneVisitReferences } from "../systems/SceneFlowAnalyzer.js";
import { renderSaveLoadScreen } from "../ui/screens/SaveLoadScreen.js";
import { renderContentPacksScreen, renderContentPackBrowser, renderMediaLibraryScreen, renderMediaPicker, renderMediaImportDialog, renderPackEditor, renderNpcEditor, renderLocationEditor, renderSceneEditor, renderActivityEditor, renderQuestEditor, renderSceneBlockEditor, renderSceneChoiceEditor, renderSceneEffectEditor, renderCheckModifierEditor, renderQuestEntryEditor, renderQuestStringEntryEditor, renderSceneVariableEditor, getReferenceItems, renderReferenceSelect, renderSceneDestinationSelect, renderNpcPresenceEntry, renderPresenceModifierEntry, renderPresenceConditionEntry, renderConditionFields, renderAutoTriggerEntry, renderAutoTriggerStep, renderAutoTriggerMatchEntry, renderAutoTriggerCondition } from "../ui/screens/ContentPacksScreen.js";

const EFFECT_MODIFIER_TYPES_FOR_EDITOR = new Set(["stat_modifier","attribute_modifier","skill_modifier","relationship_modifier"]);

function formatCheckResult(result, includeTarget = true) {
  const outcome = result.outcome
    .split("_")
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
  return includeTarget
    ? `D100: ${String(result.roll).padStart(2, "0")} · Target ${result.target} · ${outcome}.`
    : `D100: ${String(result.roll).padStart(2, "0")} · ${outcome}.`;
}

function parseQuestConditionCard(card, index) {
  const root = card.querySelector("[data-condition-root]")?.value ?? "";
  const suffix = card.querySelector("[data-condition-path]")?.value.trim() ?? "";
  const operator = card.querySelector("[data-condition-operator]")?.value ?? "";
  if (!root || !operator) throw new Error("Condition " + (index + 1) + " is incomplete.");
  if (!suffix && !["money", "location"].includes(root)) throw new Error("Choose a property for condition " + (index + 1) + ".");
  const path = suffix ? root + "." + suffix : root;
  const condition = { path, operator };
  if (!["hasFlag", "notHasFlag"].includes(operator)) {
    const control = card.querySelector("[data-condition-value]");
    const raw = control?.value ?? "";
    if (raw === "") throw new Error("Condition " + (index + 1) + " needs a comparison value.");
    condition.value = control.type === "number" ? Number(raw)
      : control.tagName === "SELECT" && ["true", "false"].includes(raw) ? raw === "true"
      : raw;
  }
  return condition;
}

function withSceneChoiceConditionOptions(pack) {
  if (!pack) return pack;
  const scenesById = new Map();
  for (const scene of pack.references?.scenes ?? []) {
    if (scene?.id && Array.isArray(scene.blocks)) scenesById.set(scene.id, scene);
  }
  for (const item of pack.categories?.scenes ?? []) {
    const scene = item.definition ?? item;
    if (scene?.id && Array.isArray(scene.blocks)) {
      scenesById.set(scene.id, { ...scene, editorLabel: item.title || scene.title || scene.id });
    }
  }
  const properties = [];
  for (const scene of scenesById.values()) {
    for (const block of scene.blocks) {
      if (block?.type !== "choice" || !Array.isArray(block.choices) || block.choices.length === 0) continue;
      properties.push({
        path: scene.id + "." + block.id,
        label: (scene.editorLabel || scene.title || scene.id) + " — " + block.id,
        valueType: "string",
        values: block.choices.filter((choice) => choice?.id).map((choice) => ({
          value: choice.id,
          label: choice.text || choice.id,
        })),
      });
    }
  }
  const visitProperties = [...scenesById.values()].map((scene) => ({
    path: scene.id,
    label: scene.editorLabel || scene.title || scene.id,
    valueType: "number",
  }));
  const editorOptions = pack.editorOptions ?? {};
  return {
    ...pack,
    editorOptions: {
      ...editorOptions,
      conditionCategories: [
        ...(editorOptions.conditionCategories ?? []).filter((category) => !["sceneChoices", "sceneVisits"].includes(category.id)),
        { id: "sceneChoices", label: "Past scene choices", properties },
        { id: "sceneVisits", label: "Past scene visits", properties: visitProperties },
      ],
    },
  };
}
function parseQuestEffectCard(effectCard, effectIndex) {
  const effectType = effectCard.querySelector("[data-effect-type]")?.value;
  if (!effectType) throw new Error("Effect " + (effectIndex + 1) + " has no type.");
  const value = (name) => effectCard.querySelector('[data-effect-field="' + name + '"]')?.value ?? "";
  const number = (name) => {
    const parsed = Number(value(name));
    if (!Number.isFinite(parsed)) throw new Error("Effect " + (effectIndex + 1) + " needs a numeric " + name + ".");
    return parsed;
  };
  const effect = { type: effectType };
  if (["relationship", "relationship_modifier"].includes(effectType)) {
    const characterId = value("characterId").trim(), metric = value("metric").trim();
    if (!characterId || !metric) throw new Error("Relationship effects need a character and metric.");
    effect.target = { characterId, metric };
  } else if (effectType !== "money") {
    effect.target = value("target").trim();
    if (!effect.target) throw new Error("Effect " + (effectIndex + 1) + " needs a target.");
  } else effect.target = "money";
  if (effectType === "story_flag") effect.value = value("booleanValue") === "true";
  else if (effectType !== "remove_story_flag") effect.value = number("value");
  if (["influence", "game_variable"].includes(effectType)) effect.operation = value("operation") || "add";
  if (EFFECT_MODIFIER_TYPES_FOR_EDITOR.has(effectType)) {
    effect.duration = { type: value("durationType") || "permanent" };
    if (effect.duration.type === "temporary") effect.duration.days = number("durationDays");
    effect.stacking = value("stacking") || "stack";
    const key = value("stackingKey").trim();
    if (key) effect.stackingKey = key;
  } else if (effectType === "influence") {
    effect.duration = { type: value("durationType") || "permanent" };
    if (effect.duration.type === "temporary") effect.duration.days = number("durationDays");
  }
  const extra = effectCard.querySelector("[data-effect-extra]");
  if (extra) {
    const additional = JSON.parse(extra.value || "{}");
    if (!additional || typeof additional !== "object" || Array.isArray(additional)) throw new Error("Effect additional properties must be an object.");
    Object.assign(effect, additional);
  }
  return effect;
}

function validateEditorReferences(definition, pack, contentType) {
  const ids = (category) => new Set(getReferenceItems(pack, category).map((item) => item.id));
  const characters = ids("characters");
  const locations = ids("locations");
  const scenes = ids("scenes");
  const quests = ids("quests");
  const activities = pack.references?.activities ?? pack.categories?.activities ?? [];
  const subActivities = new Set(activities.filter((item) => item.contentType === "subActivity").map((item) => item.id));

  const requireReference = (value, known, label) => {
    if (typeof value !== "string" || !known.has(value)) {
      throw new Error(label + ' references an unknown item "' + String(value ?? "") + '".');
    }
  };
  const validateEffects = (effects, label) => {
    for (const effect of effects ?? []) {
      if (["relationship", "relationship_modifier"].includes(effect?.type)) {
        requireReference(effect.target?.characterId, characters, label + " relationship effect");
      }
    }
  };

  if (contentType === "npc") {
    requireReference(definition.residenceId, locations, "Character residence");
    if (definition.workplaceId) requireReference(definition.workplaceId, locations, "Character workplace");
    for (const locationId of Object.keys(definition.presence?.locations ?? {})) {
      requireReference(locationId, locations, "Character presence location");
    }
    return;
  }

  if (contentType === "scene") {
    if (definition.interaction?.npcId && definition.interaction.npcId !== "*") {
      requireReference(definition.interaction.npcId, characters, "Scene interaction character");
    }
    for (const block of definition.blocks ?? []) validateEffects(block.effects, "Scene block " + block.id);
    return;
  }

  if (contentType === "mainActivity") {
    if (definition.locationId !== null && definition.locationId !== undefined) {
      requireReference(definition.locationId, locations, "Main activity location");
    }
    for (const id of definition.subActivityIds ?? []) requireReference(id, subActivities, "Main activity sub-activity");
    return;
  }

  if (contentType === "subActivity") {
    if (definition.sceneId) requireReference(definition.sceneId, scenes, "Sub-activity scene");
    validateEffects(definition.effects, "Sub-activity");
    return;
  }

  if (contentType === "quest") {
    for (const id of definition.associatedNpcIds ?? []) requireReference(id, characters, "Quest associated character");
    for (const id of definition.associatedLocations ?? []) requireReference(id, locations, "Quest associated location");
    for (const stage of definition.stages ?? []) {
      for (const id of stage.unlockQuestIds ?? []) requireReference(id, quests, "Quest unlock");
      for (const trigger of stage.triggers ?? []) {
        if (trigger.type === "scene") requireReference(trigger.sceneId, scenes, "Quest stage scene trigger");
      }
      validateEffects(stage.effects, "Quest stage");
    }
    for (const key of ["rewards", "consequences", "abandonConsequences"]) {
      validateEffects(definition[key], "Quest " + key);
    }
  }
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
    this.packManagerMessage = null;
    this.selectedPackId = null;
    this.selectedPackCategory = "characters";
    this.selectedPackItemId = null;
    this.packEditorMode = null;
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
      if (this.screen === "scene") this.renderSceneScreen({ refreshShell: true });
    });
    this.scenePlayer = new ScenePlayer({
      root: this.root,
      onContinue: () =>
        this.handleSceneAction(() => this.game.continueScene()),
      onChoose: (choiceId) =>
        this.handleSceneAction(() => this.game.chooseSceneOption(choiceId)),
      onResolveCheck: () =>
        this.handleSceneAction(() => this.game.resolveSceneCheck()),
      onEnd: () =>
        this.handleSceneAction(() => this.game.endScene()),
      onSaveLoad: () => this.openSaveLoad("scene"),
    });

    this.game.events.subscribe("scene:started", () => {
      this.screen = "scene";
    });

    this.game.events.subscribe("scene:ready", () => {
      if (this.screen === "scene") this.renderSceneScreen();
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
        !["scene_choice", "scene_effect"].includes(sourceType) ||
        this.screen !== "scene"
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

    const handleSceneTermination = (result) => {
      if (this.screen !== "scene") {
        return;
      }

      this.screen = "game";

      if (!result.completed && result.message) {
        this.notify(result.message, "error");
      }

      this.render();
    };
    this.game.events.subscribe("scene:completed", handleSceneTermination);
    this.game.events.subscribe("scene:failed", handleSceneTermination);

    this.game.events.subscribe("check:resolved", (result) => {
      this.notify(
        formatCheckResult(result),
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
      "content-packs",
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
    if (this.screen === "content-packs") {
      this.renderContentPacksScreen();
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
            <button type="button" class="button-secondary" data-action="open-packs">Content Packs</button>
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
      .querySelector('[data-action="open-packs"]')
      .addEventListener("click", () => this.navigate("content-packs"));
    this.root
      .querySelector('[data-action="open-settings"]')
      .addEventListener("click", () => this.navigate("settings"));
  }


  async openMediaPicker(mediaType, onSelect, packId = null) {
    let assets;
    try { assets = await this.game.listMediaAssets(packId, true); }
    catch (error) { this.notify(error.message || "Unable to load the media library.", "error"); return; }
    this.root.insertAdjacentHTML("beforeend", renderMediaPicker(assets, mediaType, packId));
    const modal = this.root.querySelector("[data-media-picker]");
    modal.querySelector('[data-action="media-picker-close"]').addEventListener("click", () => modal.remove());
    modal.querySelector('[data-action="media-picker-add"]')?.addEventListener("click", () => {
      this.openMediaImportDialog(packId, async () => {
        modal.remove();
        await this.openMediaPicker(mediaType, onSelect, packId);
      });
    });
    const previewStage = modal.querySelector(".media-picker-preview__stage");
    const previewName = modal.querySelector("[data-media-preview-name]");
    const previewItems = [...modal.querySelectorAll('[data-action="media-pick"]')];
    const showPreview = (item) => {
      if (!item || !previewStage) return;
      previewItems.forEach((candidate) => {
        const active = candidate === item;
        candidate.classList.toggle("is-previewing", active);
        candidate.setAttribute("aria-pressed", String(active));
      });
      const media = document.createElement(item.dataset.mediaType === "video" ? "video" : "img");
      media.className = "media-picker-preview__media";
      media.src = item.dataset.url;
      if (item.dataset.mediaType === "video") {
        media.controls = true;
        media.muted = true;
        media.preload = "metadata";
      } else {
        media.alt = item.dataset.filename;
      }
      previewStage.replaceChildren(media);
      if (previewName) previewName.textContent = item.dataset.filename;
    };
    previewItems.forEach((item) => {
      item.addEventListener("pointerenter", () => showPreview(item));
      item.addEventListener("focus", () => showPreview(item));
      item.addEventListener("click", () => {
        onSelect({ path: item.dataset.path, url: item.dataset.url, filename: item.dataset.filename });
        modal.remove();
      });
    });
  }

  async openMediaImportDialog(packId, onImported) {
    let existingAssets = [], existingFolders = [];
    try {
      [existingAssets, existingFolders] = await Promise.all([
        this.game.listMediaAssets(packId),
        this.game.listMediaFolders(packId),
      ]);
    } catch (error) { this.notify(error.message || "Unable to load existing media folders.", "error"); return; }
    const pack = this.game.getPackContentView(packId);
    this.root.insertAdjacentHTML("beforeend", renderMediaImportDialog(pack, existingAssets, existingFolders));
    const modal = this.root.querySelector("[data-media-import-dialog]");
    const form = modal.querySelector('[data-role="media-import-form"]');
    const mediaTypeSelect = form.querySelector('[name="mediaType"]');
    const folderIdInput = form.querySelector('[name="folderId"]');
    const existingFolderSelect = form.querySelector('[name="existingFolderId"]');
    const allExistingOptions = [...existingFolderSelect.querySelectorAll("[data-existing-folder-option]")].map((option) => ({
      type: option.dataset.contentType,
      id: option.value,
      label: option.textContent,
    }));
    const updateFolderIdAvailability = () => {
      const type = mediaTypeSelect.value;
      const disabled = type === "portraits";
      form.querySelector("[data-folder-controls]").hidden = disabled;
      folderIdInput.disabled = disabled;
      existingFolderSelect.disabled = disabled;
      if (disabled) { folderIdInput.value = ""; existingFolderSelect.value = ""; }
      else {
        existingFolderSelect.innerHTML = '<option value="">Do not use an existing ID</option>' +
          allExistingOptions.filter((option) => option.type === type)
            .map((option) => '<option value="' + escapeHtml(option.id) + '">' + escapeHtml(option.label) + '</option>').join("");
        if (folderIdInput.value && !allExistingOptions.some((option) => option.type === type && option.id === folderIdInput.value)) {
          folderIdInput.value = "";
        }
      }
    };
    existingFolderSelect.addEventListener("change", () => { folderIdInput.value = existingFolderSelect.value; });
    folderIdInput.addEventListener("input", () => { if (folderIdInput.value !== existingFolderSelect.value) existingFolderSelect.value = ""; });
    form.querySelectorAll("[data-select-content-id]").forEach((button) => button.addEventListener("click", () => {
      if (button.dataset.contentType !== mediaTypeSelect.value) mediaTypeSelect.value = button.dataset.contentType;
      updateFolderIdAvailability();
      folderIdInput.value = button.dataset.selectContentId;
      existingFolderSelect.value = button.dataset.selectContentId;
      form.querySelectorAll("[data-select-content-id]").forEach((item) => item.classList.toggle("is-selected", item === button));
    }));
    mediaTypeSelect.addEventListener("change", updateFolderIdAvailability);
    updateFolderIdAvailability();
    modal.querySelector('[data-action="media-import-close"]').addEventListener("click", () => modal.remove());
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const submit = form.querySelector('[type="submit"]');
      const data = new FormData(form);
      submit.disabled = true;
      try {
        const result = await this.game.importMediaAsset(packId, String(data.get("mediaType") || ""), String(data.get("folderId") || "").trim());
        if (result.canceled) return;
        modal.remove();
        await onImported?.(result);
      } catch (error) { this.notify(error.message || "Unable to add media.", "error"); }
      finally { submit.disabled = false; }
    });
  }
  async renderMediaLibraryScreen() {
    const packId = this.mediaLibraryPackId || null;
    const pack = packId ? this.game.getPackContentView(packId) : null;
    const assets = await this.game.listMediaAssets(packId);
    this.root.innerHTML = renderMediaLibraryScreen(assets, this.mediaLibraryMessage, packId, pack?.name || packId);
    this.root.querySelector('[data-action="media-back"]')?.addEventListener("click", () => { this.mediaLibraryOpen = false; this.mediaLibraryPackId = null; this.renderContentPacksScreen(); });
    const mediaCards = [...this.root.querySelectorAll("[data-media-card]")];
    const previewLayer = document.createElement("div");
    previewLayer.className = "media-preview-backdrop";
    previewLayer.hidden = true;
    previewLayer.setAttribute("role", "dialog");
    previewLayer.setAttribute("aria-modal", "true");
    previewLayer.setAttribute("aria-label", "Media preview");
    previewLayer.innerHTML = '<div class="media-preview"><header><strong data-media-preview-title></strong><button type="button" class="button-secondary" data-action="media-preview-close" aria-label="Close preview">Close</button></header><div class="media-preview__stage" data-media-preview-stage></div><footer data-media-preview-info></footer></div>';
    this.root.append(previewLayer);
    const closeMediaPreview = () => {
      const activeVideo = previewLayer.querySelector("video");
      if (activeVideo) activeVideo.pause();
      previewLayer.hidden = true;
      document.removeEventListener("keydown", onPreviewKeydown);
      previewLayer.querySelector("[data-media-preview-stage]").replaceChildren();
    };
    const openMediaPreview = (card) => {
      const source = card.querySelector(".media-library-card__preview img, .media-library-card__preview video");
      if (!source) return;
      const title = card.querySelector(".media-library-card__details strong")?.textContent || "Media preview";
      const media = document.createElement(source instanceof HTMLVideoElement ? "video" : "img");
      media.src = source.currentSrc || source.src;
      if (media instanceof HTMLVideoElement) {
        media.controls = true;
        media.autoplay = true;
        media.playsInline = true;
        media.preload = "metadata";
      } else {
        media.alt = title;
      }
      previewLayer.querySelector("[data-media-preview-title]").textContent = title;
      previewLayer.querySelector("[data-media-preview-stage]").replaceChildren(media);
      previewLayer.querySelector("[data-media-preview-info]").textContent =
        card.querySelector("[data-media-metadata]")?.textContent || "";
      previewLayer.hidden = false;
      previewLayer.querySelector("[data-action='media-preview-close']").focus();
    };
    mediaCards.forEach((card) => {
      const preview = card.querySelector(".media-library-card__preview");
      if (!preview) return;
      preview.tabIndex = 0;
      preview.setAttribute("role", "button");
      preview.setAttribute("aria-label", "Open preview: " + (card.querySelector(".media-library-card__details strong")?.textContent || "media"));
      preview.addEventListener("click", () => openMediaPreview(card));
      preview.addEventListener("keydown", (event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          openMediaPreview(card);
        }
      });
    });
    previewLayer.querySelector("[data-action='media-preview-close']").addEventListener("click", closeMediaPreview);
    previewLayer.addEventListener("click", (event) => {
      if (event.target === previewLayer) closeMediaPreview();
    });
    const onPreviewKeydown = (event) => {
      if (event.key === "Escape" && !previewLayer.hidden) closeMediaPreview();
    };
    document.addEventListener("keydown", onPreviewKeydown);

    const formatDuration = (seconds) => {
      if (!Number.isFinite(seconds) || seconds < 0) return "Unknown duration";
      const total = Math.floor(seconds);
      const hours = Math.floor(total / 3600);
      const minutes = Math.floor((total % 3600) / 60);
      const remainingSeconds = total % 60;
      return hours
        ? hours + ":" + String(minutes).padStart(2, "0") + ":" + String(remainingSeconds).padStart(2, "0")
        : minutes + ":" + String(remainingSeconds).padStart(2, "0");
    };
    this.root.querySelectorAll(".media-library-card__preview img, .media-library-card__preview video").forEach((media) => {
      const metadata = media.closest("[data-media-card]")?.querySelector("[data-media-metadata]");
      if (!metadata) return;
      const update = () => {
        const card = media.closest("[data-media-card]");
        if (media instanceof HTMLVideoElement) {
          const width = media.videoWidth || 0;
          const height = media.videoHeight || 0;
          const duration = Number.isFinite(media.duration) ? media.duration : -1;
          if (card) {
            card.dataset.mediaWidth = String(width);
            card.dataset.mediaHeight = String(height);
            card.dataset.mediaDuration = String(duration);
          }
          const dimensions = width && height ? width + " × " + height : "Unknown dimensions";
          metadata.textContent = dimensions + " · " + formatDuration(duration);
        } else {
          const width = media.naturalWidth || 0;
          const height = media.naturalHeight || 0;
          if (card) {
            card.dataset.mediaWidth = String(width);
            card.dataset.mediaHeight = String(height);
          }
          metadata.textContent = width && height ? width + " × " + height + " px" : "Dimensions unavailable";
        }
      };
      media.addEventListener(media instanceof HTMLVideoElement ? "loadedmetadata" : "load", update, { once: true });
      media.addEventListener("error", () => { metadata.textContent = "Preview unavailable"; }, { once: true });
      if (media instanceof HTMLVideoElement ? media.readyState >= 1 : media.complete) update();
    });
    const searchInput = this.root.querySelector("[data-media-search]");
    const typeFilter = this.root.querySelector("[data-media-type-filter]");
    const packFilter = this.root.querySelector("[data-media-pack-filter]");
    const sortFilter = this.root.querySelector("[data-media-sort]");
    const sortDirection = this.root.querySelector("[data-media-sort-direction]");
    const grid = this.root.querySelector(".media-library-grid");
    const selectedMedia = new Set();
    const updateMediaSelection = () => {
      for (const card of mediaCards) {
        const checkbox = card.querySelector("[data-media-select]");
        if (!checkbox) continue;
        checkbox.checked = selectedMedia.has(card.dataset.relativePath || card.querySelector('[data-action="media-delete"]')?.dataset.relativePath || "");
        card.classList.toggle("is-selected", checkbox.checked);
      }
      const count = this.root.querySelector("[data-media-selection-count]");
      const remove = this.root.querySelector('[data-action="media-delete-selected"]');
      if (count) count.textContent = selectedMedia.size + " selected";
      if (remove) remove.disabled = selectedMedia.size === 0;
    };
    this.root.querySelectorAll("[data-media-select]").forEach((checkbox) => {
      const card = checkbox.closest("[data-media-card]");
      const key = card?.querySelector('[data-action="media-delete"]')?.dataset.relativePath;
      if (!key) return;
      checkbox.addEventListener("change", () => {
        if (checkbox.checked) selectedMedia.add(key);
        else selectedMedia.delete(key);
        updateMediaSelection();
      });
    });
    this.root.querySelector('[data-action="media-select-visible"]')?.addEventListener("click", () => {
      for (const card of filteredMediaCards) {
        if (!card.hidden) {
          const key = card.querySelector('[data-action="media-delete"]')?.dataset.relativePath;
          if (key) selectedMedia.add(key);
        }
      }
      updateMediaSelection();
    });
    this.root.querySelector('[data-action="media-clear-selection"]')?.addEventListener("click", () => {
      selectedMedia.clear();
      updateMediaSelection();
    });

    this.root.querySelectorAll("[data-media-view]").forEach((button) => {
      button.addEventListener("click", () => {
        const view = button.dataset.mediaView === "list" ? "list" : "grid";
        if (grid) grid.classList.toggle("is-list-view", view === "list");
        this.root.querySelectorAll("[data-media-view]").forEach((control) => {
          const active = control.dataset.mediaView === view;
          control.classList.toggle("is-active", active);
          control.setAttribute("aria-pressed", String(active));
        });
      });
    });
    const sortMediaCards = () => {
      const key = sortFilter?.value || "name";
      const direction = sortDirection?.value === "desc" ? -1 : 1;
      const valueFor = (card) => {
        if (key === "name") return (card.querySelector(".media-library-card__details strong")?.textContent || "").toLocaleLowerCase();
        if (key === "size") return Number(card.dataset.mediaSize) || 0;
        if (key === "duration") return Number(card.dataset.mediaDuration ?? -1);
        const width = Number(card.dataset.mediaWidth) || 0;
        const height = Number(card.dataset.mediaHeight) || 0;
        return width && height ? width * height : -1;
      };
      const sorted = [...mediaCards].sort((a, b) => {
        const av = valueFor(a), bv = valueFor(b);
        const unknownA = av === -1 || av === 0;
        const unknownB = bv === -1 || bv === 0;
        if (key !== "name" && unknownA !== unknownB) return unknownA ? 1 : -1;
        const comparison = typeof av === "string" ? av.localeCompare(bv) : av - bv;
        return comparison * direction;
      });
      if (grid) grid.append(...sorted);
    };
    const mediaPageSize = 60;
    let currentMediaPage = 0;
    let filteredMediaCards = [...mediaCards];
    const pagination = this.root.querySelector("[data-media-pagination]");
    const pageInfo = this.root.querySelector("[data-media-page-info]");
    const previousPage = this.root.querySelector('[data-action="media-page-prev"]');
    const nextPage = this.root.querySelector('[data-action="media-page-next"]');
    const renderMediaPage = () => {
      const pageCount = Math.max(1, Math.ceil(filteredMediaCards.length / mediaPageSize));
      currentMediaPage = Math.min(currentMediaPage, pageCount - 1);
      const start = currentMediaPage * mediaPageSize;
      const end = Math.min(start + mediaPageSize, filteredMediaCards.length);
      const pageSet = new Set(filteredMediaCards.slice(start, end));
      for (const card of mediaCards) card.hidden = !pageSet.has(card);
      if (pagination) pagination.hidden = filteredMediaCards.length <= mediaPageSize;
      if (pageInfo) pageInfo.textContent = filteredMediaCards.length
        ? "Showing " + (start + 1) + "–" + end + " of " + filteredMediaCards.length
        : "No files";
      if (previousPage) previousPage.disabled = currentMediaPage === 0;
      if (nextPage) nextPage.disabled = currentMediaPage >= pageCount - 1;
    };
    const applyMediaFilters = () => {
      const query = (searchInput?.value || "").trim().toLowerCase();
      const type = typeFilter?.value || "all";
      const sourcePack = packFilter?.value || "all";
      filteredMediaCards = mediaCards.filter((card) =>
        (!query || card.dataset.search.includes(query)) &&
        (type === "all" || card.dataset.mediaType === type) &&
        (sourcePack === "all" || card.dataset.packId === sourcePack)
      );
      currentMediaPage = 0;
      const count = this.root.querySelector("[data-media-count]");
      if (count) count.textContent = String(filteredMediaCards.length);
      const empty = this.root.querySelector("[data-media-no-results]");
      if (empty) empty.hidden = filteredMediaCards.length !== 0 || mediaCards.length === 0;
      renderMediaPage();
    };
    previousPage?.addEventListener("click", () => { currentMediaPage -= 1; renderMediaPage(); });
    nextPage?.addEventListener("click", () => { currentMediaPage += 1; renderMediaPage(); });
    searchInput?.addEventListener("input", applyMediaFilters);
    typeFilter?.addEventListener("change", applyMediaFilters);
    packFilter?.addEventListener("change", applyMediaFilters);
    sortFilter?.addEventListener("change", sortMediaCards);
    sortDirection?.addEventListener("change", sortMediaCards);
    this.root.querySelector('[data-action="media-filter-reset"]')?.addEventListener("click", () => {
      if (searchInput) searchInput.value = "";
      if (typeFilter) typeFilter.value = "all";
      if (packFilter) packFilter.value = "all";
      if (sortFilter) sortFilter.value = "name";
      if (sortDirection) sortDirection.value = "asc";
      sortMediaCards();
      applyMediaFilters();
    });

    this.root.querySelector('[data-action="media-add"]')?.addEventListener("click", () => this.openMediaImportDialog(packId, async () => { this.mediaLibraryMessage = { success: true, text: "Media added to this pack." }; await this.renderMediaLibraryScreen(); }));
    this.root.querySelectorAll('[data-action="media-reveal"]').forEach((button) => button.addEventListener("click", async () => {
      try { await this.game.revealMediaAsset(button.dataset.relativePath || button.dataset.filename, button.dataset.packId || null); } catch (error) { this.notify(error.message || "Unable to locate media.", "error"); }
    }));

    this.root.querySelector('[data-action="media-delete-selected"]')?.addEventListener("click", async (event) => {
      const button = event.currentTarget;
      const selectedCards = mediaCards.filter((card) => {
        const key = card.querySelector('[data-action="media-delete"]')?.dataset.relativePath;
        return key && selectedMedia.has(key);
      });
      if (!selectedCards.length) return;
      button.disabled = true;
      const removable = [];
      const blocked = [];
      try {
        for (const card of selectedCards) {
          const action = card.querySelector('[data-action="media-delete"]');
          const relativePath = action.dataset.relativePath || action.dataset.filename;
          const assetPackId = action.dataset.packId;
          const references = await this.game.listMediaReferences(relativePath, assetPackId);
          if (references.length) blocked.push({ filename: action.dataset.filename, references });
          else removable.push({ relativePath, assetPackId, filename: action.dataset.filename });
        }
        if (!removable.length) {
          const names = blocked.slice(0, 5).map((item) => item.filename + " (" + item.references.length + " reference(s))").join(", ");
          this.mediaLibraryMessage = { success: false, text: "None of the selected files can be deleted because they are still referenced: " + names + "." };
          await this.renderMediaLibraryScreen();
          return;
        }
        const blockedCount = blocked.length;
        const prompt = "Delete " + removable.length + " selected file(s)? This cannot be undone." +
          (blockedCount ? "\\n" + blockedCount + " referenced file(s) will be kept." : "");
        if (!globalThis.confirm(prompt)) { button.disabled = false; return; }
        const failures = [];
        for (const item of removable) {
          try { await this.game.deleteMediaAsset(item.relativePath, item.assetPackId); }
          catch (error) { failures.push(item.filename + ": " + (error.message || "deletion failed")); }
        }
        const deleted = removable.length - failures.length;
        const blockedNames = blocked.slice(0, 5).map((item) => item.filename).join(", ");
        this.mediaLibraryMessage = {
          success: failures.length === 0 && blocked.length === 0,
          text: deleted + " file(s) deleted." +
            (blocked.length ? " Kept " + blocked.length + " referenced file(s): " + blockedNames + (blocked.length > 5 ? ", …" : "") + "." : "") +
            (failures.length ? " Failed: " + failures.join("; ") : ""),
        };
        await this.renderMediaLibraryScreen();
      } catch (error) {
        this.mediaLibraryMessage = { success: false, text: error.message || "Unable to delete selected media." };
        await this.renderMediaLibraryScreen();
      }
    });
    this.root.querySelectorAll('[data-action="media-delete"]').forEach((button) => button.addEventListener("click", async () => {
      const relativePath = button.dataset.relativePath || button.dataset.filename;
      const assetPackId = button.dataset.packId;
      button.disabled = true;
      try {
        const references = await this.game.listMediaReferences(relativePath, assetPackId);
        if (references.length) {
          const details = references.slice(0, 8).map((reference) =>
            "- " + reference.type + ": " + reference.name + " (" + reference.id + ")"
          ).join("\n");
          const remaining = references.length > 8 ? "\n- ...and " + (references.length - 8) + " more" : "";
          this.mediaLibraryMessage = {
            success: false,
            text: '"' + button.dataset.filename + '" is still used by ' + references.length +
              " content item(s). Update those references before deleting this file.\n" + details + remaining,
          };
          await this.renderMediaLibraryScreen();
          return;
        }
        if (!globalThis.confirm('Delete "' + button.dataset.filename + '" from this pack? This cannot be undone.')) return;
        await this.game.deleteMediaAsset(relativePath, assetPackId);
        this.mediaLibraryMessage = { success: true, text: "Media deleted." };
      } catch (error) {
        this.mediaLibraryMessage = { success: false, text: error.message || "Unable to delete media." };
      }
      await this.renderMediaLibraryScreen();
    }));
  }

  async renderContentPacksScreen() {
    if (this.mediaLibraryOpen) { this.renderMediaLibraryScreen(); return; }
    if (this.selectedPackId) {
      const pack = withSceneChoiceConditionOptions(this.game.getPackContentView(this.selectedPackId));
      if (pack) {
        if (this.packEditorMode === "manifest") {
          this.root.innerHTML = renderPackEditor(pack);
          const back = () => {
            this.packEditorMode = null;
            this.selectedPackId = null;
            this.renderContentPacksScreen();
          };
          this.root.querySelector('[data-action="pack-editor-back"]').addEventListener("click", back);
          this.root.querySelector('[data-action="pack-editor-cancel"]').addEventListener("click", back);
          this.root.querySelector(".content-item-editor").addEventListener("submit", async (event) => {
            event.preventDefault();
            const form = event.currentTarget;
            const submit = form.querySelector('[type="submit"]');
            const message = form.querySelector('[data-role="editor-message"]');
            submit.disabled = true;
            try {
              const data = new FormData(form);
              const manifest = {
                ...pack.manifest,
                id: pack.id,
                name: String(data.get("name") || "").trim(),
                author: String(data.get("author") || "").trim(),
                version: String(data.get("version") || "").trim(),
                minimumGameVersion: String(data.get("minimumGameVersion") || "").trim(),
                description: String(data.get("description") || "").trim(),
              };
              if (!manifest.name || !manifest.author) throw new Error("Pack name and author are required.");
              if (!/^\d+\.\d+\.\d+$/.test(manifest.version)) throw new Error("Version must use semantic versioning (for example 1.0.0).");
              if (!/^\d+\.\d+\.\d+$/.test(manifest.minimumGameVersion)) throw new Error("Minimum Across version must use semantic versioning (for example 1.0.0).");
              await this.game.savePackManifest(this.selectedPackId, manifest);
              this.packEditorMode = null;
              this.selectedPackId = null;
              this.packManagerMessage = { success: true, text: "Pack details saved." };
              this.renderContentPacksScreen();
            } catch (error) {
              message.hidden = false;
              message.className = "content-pack-message content-pack-message--error";
              message.textContent = error.message || "Unable to save pack details.";
              submit.disabled = false;
            }
          });
          return;
        }
        const category = this.selectedPackCategory;
        const isNpc = category === "characters";
        const isLocation = category === "locations";
        const isScene = category === "scenes";
        const isActivity = category === "activities";
        const isQuest = category === "quests";
        const editable = isNpc || isLocation || isScene || isActivity || isQuest;
        const contentType = isNpc ? "npc" : isLocation ? "location" : isScene ? "scene" : isQuest ? "quest" : this.selectedPackContentType || "mainActivity";
        const collection = isNpc ? pack.categories.characters : isLocation ? pack.categories.locations : isScene ? pack.categories.scenes : isQuest ? pack.categories.quests : pack.categories.activities;
        if (editable && (this.selectedPackItemId !== null || this.packEditorMode === "create")) {
          const definition = collection.find((entry) => entry.id === this.selectedPackItemId)?.definition ?? null;
          this.root.innerHTML = isNpc ? renderNpcEditor(pack, definition) : isLocation ? renderLocationEditor(pack, definition) : isScene ? renderSceneEditor(pack, definition) : isActivity ? renderActivityEditor(pack, definition, contentType) : renderQuestEditor(pack, definition);
          const editorForm = this.root.querySelector(".content-item-editor");
          let editorDirty = false;
          const markEditorDirty = () => {
            if (editorDirty) return;
            editorDirty = true;
            const submit = editorForm.querySelector('[type="submit"]');
            if (submit) submit.textContent = "Save changes *";
            const message = editorForm.querySelector('[data-role="editor-message"]');
            if (message) {
              message.hidden = false;
              message.className = "content-pack-message";
              message.textContent = "You have unsaved changes.";
            }
          };
          editorForm.addEventListener("input", (event) => {
            if (event.target.matches('[type="submit"], [type="button"]')) return;
            markEditorDirty();
          });
          editorForm.addEventListener("change", (event) => {
            if (event.target.matches('[type="submit"], [type="button"]')) return;
            markEditorDirty();
          });
          editorForm.addEventListener("click", (event) => {
            const control = event.target.closest("button");
            if (control && control.type !== "submit" && !control.matches('[data-action="editor-cancel"], [data-action="editor-back"]')) {
              markEditorDirty();
            }
          });
          const backToList = () => {
            if (editorDirty && !globalThis.confirm("Discard your unsaved changes and leave this editor?")) return;
            this.selectedPackItemId = null;
            this.packEditorMode = null;
            this.renderContentPacksScreen();
          };
          this.root.querySelector('[data-action="editor-back"]').addEventListener("click", backToList);
          this.root.querySelector('[data-action="editor-cancel"]').addEventListener("click", backToList);
          editorForm.addEventListener("change", (event) => {
            const categorySelect = event.target.closest("[data-condition-root]");
            const propertySelect = event.target.closest("[data-condition-path]");
            if (!categorySelect && !propertySelect) return;
            const editor = event.target.closest("[data-condition-editor]");
            if (!editor) return;

            const category = editor.querySelector("[data-condition-root]")?.value ?? "";
            const property = editor.querySelector("[data-condition-path]")?.value ?? "";
            const path = property ? [category, property].filter(Boolean).join(".") : category;
            const previousOperator = editor.querySelector("[data-condition-operator]")?.value ?? "";
            const previousValue = editor.querySelector("[data-condition-value]")?.value ?? "";
            const previousValueType = editor.querySelector("[data-condition-value]")?.type ?? "";
            const nextCategory = (pack.editorOptions?.conditionCategories ?? []).find((entry) => entry.id === category);
            const nextProperty = nextCategory?.properties?.find((entry) => entry.path === property);
            const operators = category === "storyFlags"
              ? ["hasFlag", "notHasFlag"]
              : nextProperty?.valueType === "number" ? ["eq", "ne", "gt", "gte", "lt", "lte"] : ["eq", "ne"];
            const operator = operators.includes(previousOperator)
              ? previousOperator
              : category === "storyFlags" ? "hasFlag" : nextProperty?.valueType === "number" ? "gte" : "eq";
            const compatibleValue = nextProperty?.valueType === "number"
              ? previousValue !== "" && Number.isFinite(Number(previousValue)) ? Number(previousValue) : 0
              : nextProperty?.valueType === "boolean"
                ? ["true", "false"].includes(previousValue) ? previousValue === "true" : false
                : nextProperty?.values?.length
                  ? nextProperty.values.some((item) => String(item.value) === previousValue) ? previousValue : nextProperty.values[0].value
                  : previousValueType === "number" ? String(previousValue) : previousValue;

            editor.outerHTML = renderConditionFields({
              path,
              operator,
              ...(["hasFlag", "notHasFlag"].includes(operator) ? {} : { value: compatibleValue }),
            }, pack.editorOptions);
          });
          const activityTypeSelect = this.root.querySelector('select[name="contentType"]');
          if (activityTypeSelect && this.packEditorMode === "create") {
            activityTypeSelect.addEventListener("change", () => {
              const currentForm = this.root.querySelector(".content-item-editor");
              const preserved = Object.fromEntries(["id", "name", "description"].map((name) => [name, currentForm.querySelector('[name="' + name + '"]')?.value ?? ""]));
              this.selectedPackContentType = activityTypeSelect.value;
              this.renderContentPacksScreen();
              const nextForm = this.root.querySelector(".content-item-editor");
              for (const [name, value] of Object.entries(preserved)) {
                const field = nextForm?.querySelector('[name="' + name + '"]');
                if (field) field.value = value;
              }
            });
          }
          editorForm.querySelectorAll("[data-image-picker]").forEach((picker) => {
            const preview = picker.querySelector("[data-image-preview]");
            const placeholder = picker.querySelector("[data-image-placeholder]");
            const select = picker.querySelector("[data-image-select]");
            const remove = picker.querySelector("[data-image-remove]");
            const getInput = () => picker.querySelector("[data-image-value]") ??
              picker.closest("[data-scene-block]")?.querySelector('[data-block-field="src"]');
            const update = (value) => {
              const input = getInput();
              if (input) input.value = value;
              if (preview) {
                if (value) { preview.src = value.startsWith("data:image/") ? value : "/" + value; preview.hidden = false; }
                else { preview.removeAttribute("src"); preview.hidden = true; }
              }
              if (placeholder) placeholder.hidden = Boolean(value);
              if (remove) remove.disabled = !value;
              if (input) input.dispatchEvent(new Event("change", { bubbles: true }));
            };
            select?.addEventListener("click", async () => {
              if (select.disabled) return;
              const mediaType = picker.closest("[data-scene-block]")?.querySelector('[data-block-field="mediaType"]')?.value ?? "image";
              await this.openMediaPicker(mediaType, (asset) => {
                update(asset.path);
                if (preview) preview.src = asset.url;
              }, pack.isBaseGame ? "base_game" : pack.id);
            });
            remove?.addEventListener("click", () => update(""));
            const mediaType = picker.closest("[data-scene-block]")?.querySelector('[data-block-field="mediaType"]');
            mediaType?.addEventListener("change", () => {
              const imageMode = mediaType.value === "image";
              if (select) select.disabled = false;
              if (preview) preview.hidden = !imageMode || !getInput()?.value;
              if (placeholder) placeholder.hidden = !imageMode || Boolean(getInput()?.value);
            });
          });
          if (isNpc) {
            const portraitEditor = this.root.querySelector("[data-npc-portrait-editor]");
            const portraitInput = portraitEditor?.querySelector('[name="portraitCard"]');
            const portraitPreview = portraitEditor?.querySelector("[data-portrait-preview]");
            const portraitPlaceholder = portraitEditor?.querySelector("[data-portrait-placeholder]");
            const portraitRemove = portraitEditor?.querySelector('[data-action="portrait-remove"]');
            portraitEditor?.querySelector('[data-action="portrait-select"]')?.addEventListener("click", async (event) => {
              const button = event.currentTarget;
              button.disabled = true;
              try {
                await this.openMediaPicker("image", (asset) => {
                  portraitInput.value = asset.path;
                  portraitPreview.src = asset.url;
                  portraitPreview.hidden = false;
                  portraitPlaceholder.hidden = true;
                  portraitRemove.disabled = false;
                  portraitInput.dispatchEvent(new Event("change", { bubbles: true }));
                }, pack.isBaseGame ? "base_game" : pack.id);
              } finally { button.disabled = false; }
            });
            portraitRemove?.addEventListener("click", () => {
              portraitInput.value = "";
              portraitPreview.removeAttribute("src");
              portraitPreview.hidden = true;
              portraitPlaceholder.hidden = false;
              portraitRemove.disabled = true;
              portraitInput.dispatchEvent(new Event("change", { bubbles: true }));
            });
            const presenceList = this.root.querySelector("[data-presence-list]");
            this.root.querySelector("[data-presence-add]")?.addEventListener("click", () => {
              presenceList.insertAdjacentHTML("beforeend", renderNpcPresenceEntry("", { baseChance: 50, interactionAvailability: "available" }, pack));
            });
            presenceList?.addEventListener("click", (event) => {
              const target = event.target.closest("button");
              if (!target) return;
              if (target.hasAttribute("data-presence-remove")) {
                target.closest("[data-npc-presence-entry]").remove();
                return;
              }
              const entry = target.closest("[data-npc-presence-entry]");
              if (!entry) return;
              if (target.hasAttribute("data-presence-modifier-add")) {
                const type = target.dataset.presenceModifierAdd;
                const list = entry.querySelector('[data-presence-modifier-list="' + type + '"] .scene-block-list__entries');
                list.insertAdjacentHTML("beforeend", renderPresenceModifierEntry(type, "", null, pack));
              } else if (target.hasAttribute("data-presence-modifier-remove")) {
                target.closest("[data-presence-modifier-entry]").remove();
              } else if (target.hasAttribute("data-presence-condition-add")) {
                entry.querySelector("[data-presence-condition-list] .scene-block-list__entries").insertAdjacentHTML("beforeend", renderPresenceConditionEntry({}, pack));
              } else if (target.hasAttribute("data-presence-condition-remove")) {
                target.closest("[data-presence-condition-entry]").remove();
              }
            });
            this.root.querySelectorAll("[data-npc-string-add]").forEach((button) => {
              button.addEventListener("click", () => {
                const list = this.root.querySelector('[data-npc-string-list="' + button.dataset.npcStringAdd + '"] .scene-block-list__entries');
                const options = button.dataset.npcStringAdd === "initialStatuses" ? (pack.editorOptions?.relationshipStatuses ?? []) : [];
                const valueControl = options.length
                  ? '<label><span>Relationship status</span><select data-npc-string-value>' + options.map((item) => '<option value="' + escapeHtml(item.id) + '">' + escapeHtml(item.label) + '</option>').join("") + '</select></label>'
                  : '<label><span>Tag</span><input data-npc-string-value /></label>';
                list.insertAdjacentHTML("beforeend", '<article class="scene-block-editor" data-npc-string-entry><div class="scene-block-fields">' + valueControl + '</div><div class="scene-block-editor__heading"><span></span><button type="button" class="button-secondary" data-npc-string-remove>Remove</button></div></article>');
              });
            });
            this.root.querySelectorAll("[data-npc-string-list]").forEach((list) => {
              list.addEventListener("click", (event) => {
                const remove = event.target.closest("[data-npc-string-remove]");
                if (remove) remove.closest("[data-npc-string-entry]").remove();
              });
            });
            this.root.querySelectorAll("[data-npc-map-add]").forEach((button) => {
              button.addEventListener("click", () => {
                const type = button.dataset.npcMapAdd;
                const list = this.root.querySelector('[data-npc-map-list="' + type + '"]');
                const mapOptions = type === "personality" ? (pack.editorOptions?.personalityTraits ?? []) : type === "initialAttributes" ? (pack.editorOptions?.attributes ?? []) : type === "initialRelationships" ? (pack.editorOptions?.relationshipMetrics ?? []) : [];
                const keyControl = mapOptions.length
                  ? '<label><span>Property</span><select data-npc-map-key>' + mapOptions.map((item) => '<option value="' + escapeHtml(item.id) + '">' + escapeHtml(item.label) + '</option>').join("") + '</select></label>'
                  : '<label><span>Property ID</span><input data-npc-map-key placeholder="property_id" /></label>';
                list.insertAdjacentHTML("beforeend",
                  '<article class="scene-block-editor" data-npc-map-entry><div class="scene-block-fields">' +
                  keyControl +
                  '<label><span>Value (0–100)</span><input data-npc-map-value type="number" min="0" max="100" step="1" value="50" /></label>' +
                  '</div><div class="scene-block-editor__heading"><span></span><button type="button" class="button-secondary" data-npc-map-remove>Remove</button></div></article>');
              });
            });
            this.root.querySelectorAll("[data-npc-map-list]").forEach((list) => {
              list.addEventListener("click", (event) => {
                const remove = event.target.closest("[data-npc-map-remove]");
                if (remove) remove.closest("[data-npc-map-entry]").remove();
              });
            });
          }
          if (isQuest) {
            const addTemplates = {
              objective: { id: "objective_new", title: "New objective", description: "Describe what the player must do.", stageId: "", type: "condition", condition: { path: "player.attributes.charisma", operator: "gte", value: 5 } },
              stage: { id: "stage_new", title: "New stage", objectiveIds: [], objectiveMode: "independent" },
              startingCondition: { path: "player.attributes.charisma", operator: "gte", value: 5 },
              startTrigger: {}, completionCondition: { path: "player.attributes.charisma", operator: "gte", value: 5 },
              failureCondition: { path: "player.attributes.charisma", operator: "lt", value: 5 },
              reward: { type: "money", target: "money", value: 0 },
              consequence: { type: "money", target: "money", value: 0 },
              abandonConsequence: { type: "money", target: "money", value: 0 },
              associatedNpcId: "", associatedLocation: "", tag: "",
            };
            const renderQuestEntries = (type) => {
              const list = this.root.querySelector('[data-quest-entry-list="' + type + '"]');
              if (!list) return;
              [...list.querySelectorAll("[data-quest-entry]")].forEach((card, index) => {
                card.querySelector("strong").textContent = (type === "objective" ? "Objective " : "Stage ") + (index + 1);
              });
            };
            const readQuestOptions = (type) => [...this.root.querySelectorAll('[data-quest-entry-list="' + type + '"] [data-quest-entry]')].map((card) => ({
              id: card.querySelector('[data-quest-field="id"]')?.value.trim(),
              label: card.querySelector('[data-quest-field="title"]')?.value.trim() || card.querySelector('[data-quest-field="id"]')?.value.trim(),
            })).filter((item) => item.id);
            const refreshQuestReferences = () => {
              const stageItems = readQuestOptions("stage"), objectiveItems = readQuestOptions("objective");
              const refresh = (select, items, optional = false) => {
                const selected = select.multiple ? [...select.selectedOptions].map((option) => option.value) : [select.value];
                select.innerHTML = (optional ? '<option value="">None</option>' : '') +
                  selected.filter((id) => id && !items.some((item) => item.id === id)).map((id) => '<option value="' + escapeHtml(id) + '" selected>Missing reference: ' + escapeHtml(id) + '</option>').join("") +
                  items.map((item) => '<option value="' + escapeHtml(item.id) + '"' + (selected.includes(item.id) ? ' selected' : '') + '>' + escapeHtml(item.label || item.id) + '</option>').join("");
              };
              this.root.querySelectorAll('[data-quest-field="stageId"],[data-quest-field="nextStageId"],[name="startStageId"]').forEach((select) => refresh(select, stageItems, select.dataset.questField === "nextStageId" || select.name === "startStageId"));
              this.root.querySelectorAll('[data-quest-field="objectiveIds"]').forEach((select) => refresh(select, objectiveItems));
            };
            this.root.addEventListener("input", (event) => {
              if (event.target.matches('[data-quest-field="id"],[data-quest-field="title"]')) refreshQuestReferences();
            });
            this.root.querySelectorAll("[data-quest-entry-list]").forEach((list) => {
              list.addEventListener("click", (event) => {
                const button = event.target.closest("[data-quest-entry-remove]");
                if (!button) return;
                button.closest("[data-quest-entry]").remove();
                renderQuestEntries(list.dataset.questEntryList);
                refreshQuestReferences();
              });
            }, true);
            const questEffectOptions = { ...(pack.editorOptions ?? {}), characters: pack.references?.characters ?? pack.categories?.characters ?? [] };
            this.root.addEventListener("click", (event) => {
              const entryAdd = event.target.closest("[data-quest-entry-add]");
              if (entryAdd) {
                event.preventDefault();
                const type = entryAdd.dataset.questEntryAdd;
                const template = addTemplates[type];
                const list = this.root.querySelector('[data-quest-entry-list="' + type + '"]');
                if (!template || !list) return;
                const entry = { ...template, id: template.id + "_" + (list.children.length + 1) };
                const wrapper = document.createElement("div");
                wrapper.innerHTML = renderQuestEntryEditor(entry, list.children.length, type, {
                  ...(pack.editorOptions ?? {}),
                  characters: pack.references?.characters ?? pack.categories?.characters ?? [],
                  stages: readQuestOptions("stage"),
                  objectives: readQuestOptions("objective"),
                  quests: pack.references?.quests ?? pack.categories?.quests ?? [],
                  scenes: getReferenceItems(pack, "scenes"),
                });
                const card = wrapper.firstElementChild;
                if (!card) return;
                list.append(card);
                renderQuestEntries(type);
                refreshQuestReferences();
                return;
              }
              const branchAdd = event.target.closest("[data-quest-branch-add]");
              if (branchAdd) {
                const list = branchAdd.closest("[data-quest-branches]").querySelector("[data-quest-branch-list]");
                const wrapper = document.createElement("div");
                wrapper.innerHTML = renderQuestEntryEditor({ id: "stage_template", title: "Stage", objectiveIds: [], branches: [{ id: "branch_" + (list.children.length + 1), nextStageId: "", conditions: [{ path: "player.attributes.charisma", operator: "gte", value: 5 }] }] }, 0, "stage", { ...(pack.editorOptions ?? {}), stages: readQuestOptions("stage"), objectives: readQuestOptions("objective"), quests: (pack.references?.quests ?? pack.categories?.quests ?? []), scenes: getReferenceItems(pack, "scenes") });
                const branch = wrapper.querySelector("[data-quest-branch]");
                if (branch) list.append(branch);
                return;
              }
              const branchRemove = event.target.closest("[data-quest-branch-remove]");
              if (branchRemove) {
                const list = branchRemove.closest("[data-quest-branch-list]");
                branchRemove.closest("[data-quest-branch]")?.remove();
                list?.querySelectorAll(":scope > [data-quest-branch]").forEach((card, index) => { card.querySelector("strong").textContent = "Branch " + (index + 1); });
                return;
              }
              const branchConditionAdd = event.target.closest("[data-quest-branch-condition-add]");
              if (branchConditionAdd) {
                const list = branchConditionAdd.closest(".scene-block-list").querySelector("[data-quest-branch-condition-list]");
                const wrapper = document.createElement("div");
                wrapper.innerHTML = renderQuestEntryEditor({ path: "player.attributes.charisma", operator: "gte", value: 5 }, list.children.length, "startingCondition", pack.editorOptions);
                const condition = wrapper.firstElementChild.querySelector("[data-quest-condition]");
                const article = document.createElement("article");
                article.className = "scene-block-editor";
                article.innerHTML = '<div class="scene-block-editor__heading"><strong>Condition ' + (list.children.length + 1) + '</strong><button type="button" class="button-secondary" data-quest-branch-condition-remove>Remove</button></div>';
                article.append(condition);
                list.append(article);
                return;
              }
              const branchConditionRemove = event.target.closest("[data-quest-branch-condition-remove]");
              if (branchConditionRemove) {
                const list = branchConditionRemove.closest("[data-quest-branch-condition-list]");
                branchConditionRemove.closest(".scene-block-editor")?.remove();
                list?.querySelectorAll(":scope > .scene-block-editor").forEach((card, index) => { const heading = card.querySelector("strong"); if (heading) heading.textContent = "Condition " + (index + 1); });
                return;
              }
              const triggerAdd = event.target.closest("[data-quest-trigger-add]");
              if (triggerAdd) {
                const list = triggerAdd.closest("[data-quest-stage-triggers]").querySelector("[data-quest-trigger-list]");
                const wrapper = document.createElement("div");
                wrapper.innerHTML = '<article class="scene-block-editor" data-quest-trigger><div class="scene-block-editor__heading"><strong>Scene trigger ' + (list.children.length + 1) + '</strong><button type="button" class="button-secondary" data-quest-trigger-remove>Remove</button></div>' + renderReferenceSelect("triggerSceneId", "Scene to launch", getReferenceItems(pack, "scenes"), "") .replace('name="triggerSceneId"', 'data-trigger-field="sceneId"') + '</article>';
                list.append(wrapper.firstElementChild);
                return;
              }
              const triggerRemove = event.target.closest("[data-quest-trigger-remove]");
              if (triggerRemove) {
                const list = triggerRemove.closest("[data-quest-trigger-list]");
                triggerRemove.closest("[data-quest-trigger]")?.remove();
                list?.querySelectorAll(":scope > [data-quest-trigger]").forEach((card, index) => { card.querySelector("strong").textContent = "Scene trigger " + (index + 1); });
                return;
              }
              const add = event.target.closest("[data-quest-condition-add]");
              if (add) {
                const fieldName = add.dataset.questConditionAdd;
                const list = add.closest(".scene-block-list").querySelector('[data-quest-condition-list="' + fieldName + '"]');
                const wrapper = document.createElement("div");
                wrapper.innerHTML = renderQuestEntryEditor({ path: "player.attributes.charisma", operator: "gte", value: 5 }, list.children.length, "startingCondition", pack.editorOptions);
                const card = wrapper.firstElementChild.querySelector("[data-quest-condition]");
                const article = document.createElement("article");
                article.className = "scene-block-editor";
                article.innerHTML = '<div class="scene-block-editor__heading"><strong>Condition ' + (list.children.length + 1) + '</strong><button type="button" class="button-secondary" data-quest-condition-remove>Remove</button></div>';
                article.append(card);
                list.append(article);
                return;
              }
              const remove = event.target.closest("[data-quest-condition-remove]");
              if (remove) {
                const list = remove.closest("[data-quest-condition-list]");
                remove.closest(".scene-block-editor").remove();
                list?.querySelectorAll(":scope > .scene-block-editor").forEach((card, index) => {
                  const heading = card.querySelector("strong");
                  if (heading) heading.textContent = "Condition " + (index + 1);
                });
              }
            });
            this.root.addEventListener("change", (event) => {
              const typeSelect = event.target.closest("[data-effect-type]");
              if (!typeSelect || !typeSelect.closest("[data-quest-effect-list]")) return;
              const list = typeSelect.closest("[data-quest-effect-list]");
              const card = typeSelect.closest("[data-scene-effect]");
              const index = [...list.querySelectorAll("[data-scene-effect]")].indexOf(card);
              const wrapper = document.createElement("div");
              wrapper.innerHTML = renderSceneEffectEditor({ type: typeSelect.value }, index, questEffectOptions);
              card.replaceWith(wrapper.firstElementChild);
            });
            this.root.addEventListener("click", (event) => {
              const add = event.target.closest("[data-quest-effect-add]");
              if (add) {
                const list = add.closest("[data-quest-entry]").querySelector("[data-quest-effect-list]");
                const wrapper = document.createElement("div");
                wrapper.innerHTML = renderSceneEffectEditor({ type: "money", target: "money", value: 0 }, list.querySelectorAll("[data-scene-effect]").length, questEffectOptions);
                list.append(wrapper.firstElementChild);
                return;
              }
              const remove = event.target.closest("[data-quest-effect-list] [data-effect-remove]");
              if (remove) {
                const list = remove.closest("[data-quest-effect-list]");
                remove.closest("[data-scene-effect]")?.remove();
                list.querySelectorAll("[data-scene-effect]").forEach((card, index) => {
                  const heading = card.querySelector("strong");
                  if (heading) heading.textContent = "Effect " + (index + 1);
                });
              }
            }, true);
            const renderQuestStringEntries = (type) => {
              const list = this.root.querySelector('[data-quest-string-list="' + type + '"]');
              if (!list) return;
              [...list.querySelectorAll("[data-quest-string-entry]")].forEach((card, index) => {
                card.querySelector("strong").textContent =
                  ({ associatedNpcId: "Character ID ", associatedLocation: "Location ID ", tag: "Tag " }[type]) + (index + 1);
              });
            };
            this.root.querySelectorAll("[data-quest-string-add]").forEach((button) => {
              button.addEventListener("click", () => {
                const type = button.dataset.questStringAdd;
                const list = this.root.querySelector('[data-quest-string-list="' + type + '"]');
                const wrapper = document.createElement("div");
                const items = type === "associatedNpcId"
                  ? (pack.references?.characters ?? pack.categories.characters ?? []).map((item) => ({ id: item.id, label: item.label || item.title || item.id }))
                  : type === "associatedLocation"
                    ? (pack.references?.locations ?? pack.categories.locations ?? []).map((item) => ({ id: item.id, label: item.label || item.title || item.id }))
                    : [];
                wrapper.innerHTML = renderQuestStringEntryEditor(addTemplates[type], list.children.length, type, items);
                list.append(wrapper.firstElementChild);
                renderQuestStringEntries(type);
              });
            });
            this.root.querySelectorAll("[data-quest-string-list]").forEach((list) => {
              list.addEventListener("click", (event) => {
                const button = event.target.closest("[data-quest-entry-remove]");
                if (!button) return;
                button.closest("[data-quest-string-entry]").remove();
                renderQuestStringEntries(list.dataset.questStringList);
              });
            });
          }
          if (isActivity && contentType === "subActivity") {
            const effectList = this.root.querySelector("[data-activity-effect-list]");
            const effectOptions = { ...(pack.editorOptions ?? {}), characters: pack.references?.characters ?? pack.categories?.characters ?? [] };
            effectList?.addEventListener("change", (event) => {
              const typeSelect = event.target.closest("[data-effect-type]");
              if (!typeSelect) return;
              const card = typeSelect.closest("[data-scene-effect]");
              const index = [...effectList.querySelectorAll("[data-scene-effect]")].indexOf(card);
              const wrapper = document.createElement("div");
              wrapper.innerHTML = renderSceneEffectEditor({ type: typeSelect.value }, index, effectOptions);
              card.replaceWith(wrapper.firstElementChild);
            });
            effectList?.addEventListener("click", (event) => {
              const remove = event.target.closest("[data-effect-remove]");
              if (!remove) return;
              remove.closest("[data-scene-effect]")?.remove();
              effectList.querySelectorAll("[data-scene-effect]").forEach((card,index)=>{card.querySelector("strong").textContent="Effect "+(index+1);});
            });
            this.root.querySelector("[data-activity-effect-add]")?.addEventListener("click", () => {
              const wrapper = document.createElement("div");
              wrapper.innerHTML = renderSceneEffectEditor({type:"money",target:"money",value:0},effectList.querySelectorAll("[data-scene-effect]").length,effectOptions);
              effectList.append(wrapper.firstElementChild);
            });
          }
          if (isScene) {
            const interactionConditionList = this.root.querySelector("[data-scene-interaction-condition-list]");
            interactionConditionList?.addEventListener("click", (event) => {
              if (event.target.closest("[data-quest-entry-remove]")) {
                event.target.closest("[data-quest-entry]")?.remove();
                return;
              }
            });
            this.root.querySelector("[data-scene-interaction-condition-add]")?.addEventListener("click", () => {
              const enableInteraction = this.root.querySelector('input[name="hasInteraction"]');
              if (enableInteraction) enableInteraction.checked = true;
              const index = interactionConditionList.querySelectorAll("[data-quest-condition]").length;
              const wrapper = document.createElement("div");
              wrapper.innerHTML = renderQuestEntryEditor({ path: "player.attributes.charisma", operator: "gte", value: 0 }, index, "startingCondition", pack.editorOptions);
              const entry = wrapper.firstElementChild;
              if (!entry) return;
              interactionConditionList.append(entry);
              entry.scrollIntoView({ behavior: "smooth", block: "nearest" });
            });

            const sceneVariableList = this.root.querySelector("[data-scene-variable-list]");
            const refreshSceneVariableLabels = () => sceneVariableList?.querySelectorAll("[data-scene-variable]").forEach((entry,index) => {
              entry.querySelector("strong").textContent = "Variable " + (index + 1);
            });
            this.root.querySelector("[data-scene-variable-add]")?.addEventListener("click", () => {
              const wrapper = document.createElement("div");
              wrapper.innerHTML = renderSceneVariableEditor("", "", sceneVariableList.querySelectorAll("[data-scene-variable]").length);
              if (wrapper.firstElementChild) sceneVariableList.append(wrapper.firstElementChild);
            });
            sceneVariableList?.addEventListener("click", (event) => {
              if (!event.target.closest("[data-scene-variable-remove]")) return;
              event.target.closest("[data-scene-variable]")?.remove();
              refreshSceneVariableLabels();
            });

            const autoTriggerEntries = this.root.querySelector("[data-auto-trigger-entries]");
            const refreshAutoTriggerLabels = () => autoTriggerEntries?.querySelectorAll("[data-auto-trigger]").forEach((entry,index) => {
              const title = entry.querySelector(".scene-block-editor__heading strong");
              if (title) title.textContent = "Automatic trigger " + (index + 1);
            });
            this.root.querySelector("[data-auto-trigger-add]")?.addEventListener("click", () => {
              const wrapper = document.createElement("div");
              wrapper.innerHTML = renderAutoTriggerEntry({ steps: [{ eventType: "quest.completed", match: {} }] }, autoTriggerEntries.querySelectorAll("[data-auto-trigger]").length, pack.editorOptions);
              if (wrapper.firstElementChild) autoTriggerEntries.append(wrapper.firstElementChild);
            });
            autoTriggerEntries?.addEventListener("click", (event) => {
              if (event.target.closest("[data-auto-trigger-remove]")) {
                event.target.closest("[data-auto-trigger]")?.remove();
                refreshAutoTriggerLabels();
              } else if (event.target.closest("[data-auto-trigger-step-add]")) {
                const trigger = event.target.closest("[data-auto-trigger]");
                const list = trigger.querySelector("[data-auto-trigger-steps]");
                const wrapper = document.createElement("div");
                wrapper.innerHTML = renderAutoTriggerStep({ eventType: "quest.completed", match: {} }, list.querySelectorAll("[data-auto-trigger-step]").length);
                if (wrapper.firstElementChild) list.append(wrapper.firstElementChild);
              } else if (event.target.closest("[data-auto-trigger-match-add]")) {
                const step = event.target.closest("[data-auto-trigger-step]");
                const list = step.querySelector("[data-auto-trigger-match-list]");
                const wrapper = document.createElement("div");
                wrapper.innerHTML = renderAutoTriggerMatchEntry("", "");
                if (wrapper.firstElementChild) list.append(wrapper.firstElementChild);
              } else if (event.target.closest("[data-auto-trigger-match-remove]")) {
                event.target.closest("[data-auto-trigger-match-entry]")?.remove();
              } else if (event.target.closest("[data-auto-trigger-condition-add]")) {
                const trigger = event.target.closest("[data-auto-trigger]");
                const list = trigger.querySelector("[data-auto-trigger-condition-list]");
                const wrapper = document.createElement("div");
                wrapper.innerHTML = renderAutoTriggerCondition({}, list.querySelectorAll("[data-auto-trigger-condition]").length, pack.editorOptions);
                if (wrapper.firstElementChild) list.append(wrapper.firstElementChild);
              } else if (event.target.closest("[data-auto-trigger-condition-remove]")) {
                event.target.closest("[data-auto-trigger-condition]")?.remove();
              } else if (event.target.closest("[data-auto-trigger-step-remove]")) {
                const step = event.target.closest("[data-auto-trigger-step]");
                const list = step.parentElement;
                step.remove();
                list.querySelectorAll("[data-auto-trigger-step]").forEach((entry,index) => {
                  const title = entry.querySelector(".scene-block-editor__heading strong");
                  if (title) title.textContent = "Event " + (index + 1);
                });
              }
            });

            const blockContainer = this.root.querySelector("[data-scene-blocks]");
            blockContainer?.querySelectorAll('[data-block-field="id"]').forEach((input) => {
              input.dataset.previousValue = input.value;
            });
            const blockTemplates = {
              text: { id: "text_new", type: "text", speaker: "narrator", content: "" },
              media: { id: "media_new", type: "media", mediaType: "image", src: "" },
              media_hide: { id: "media_hide_new", type: "media", action: "hide" },
              choice: { id: "choice_new", type: "choice", choices: [{ id: "response_1", text: "" }] },
              condition: { id: "condition_new", type: "condition", condition: {}, trueNext: null, falseNext: null },
              check: { id: "check_new", type: "check", check: {}, successNext: null, failureNext: null },
              effect: { id: "effect_new", type: "effect", effects: [] },
              jump: { id: "jump_new", type: "jump", destination: null },
              end: { id: "end_new", type: "end" },
            };
            const getSceneEditorOptions = () => {
              const currentSceneId = this.root.querySelector('input[name="id"]')?.value.trim() || "__current_scene__";
              const scenesById = new Map();
              for (const scene of pack.references?.scenes ?? []) {
                if (scene?.id) scenesById.set(scene.id, { ...scene, blocks: scene.blocks ?? [] });
              }
              for (const item of pack.categories?.scenes ?? []) {
                const definition = item.definition ?? item;
                if (!definition?.id) continue;
                scenesById.set(definition.id, {
                  id: definition.id,
                  label: item.title || definition.title || definition.id,
                  blocks: (definition.blocks ?? []).map((block) => ({ id: block.id })),
                });
              }
              const currentBlocks = [...(blockContainer?.querySelectorAll("[data-scene-block]") ?? [])]
                .map((card) => ({ id: card.querySelector('[data-block-field="id"]')?.value.trim() }))
                .filter((block) => block.id);
              scenesById.set(currentSceneId, { id: currentSceneId, label: "Current scene", blocks: currentBlocks });
              return {
                ...(pack.editorOptions ?? {}),
                currentSceneId,
                scenes: [...scenesById.values()],
              };
            };
            const refreshSceneDestinations = () => {
              const options = getSceneEditorOptions();
              const selectors = [...(blockContainer?.querySelectorAll("[data-block-destination], [data-choice-destination]") ?? [])];
              for (const select of selectors) {
                let destination = {};
                try { destination = JSON.parse(select.value || "{}"); } catch {}
                const attribute = select.hasAttribute("data-block-destination") ? "data-block-destination" : "data-choice-destination";
                const key = select.getAttribute(attribute) || "";
                const replacement = document.createElement("div");
                const allowSceneJump = select.closest('[data-block-type="jump"]') !== null;
                replacement.innerHTML = renderSceneDestinationSelect(destination, { ...options, allowSceneJump }, attribute, key);
                select.parentElement.replaceWith(replacement.firstElementChild);
              }
            };
            const renderChoiceEditors = (card) => {
              const list = card.querySelector(".scene-choice-editor");
              if (!list) return;
              [...list.querySelectorAll("[data-scene-choice-editor]")].forEach((entry, index) => {
                entry.querySelector("strong").textContent = "Response " + (index + 1);
              });
            };
            const renderBlocks = () => {
              const editors = [...blockContainer.querySelectorAll("[data-scene-block]")];
              editors.forEach((card, index) => {
                card.querySelector("strong").textContent = "Block " + (index + 1);
                const up = card.querySelector("[data-block-up]");
                const down = card.querySelector("[data-block-down]");
                up.disabled = index === 0;
                down.disabled = index === editors.length - 1;
                up.dataset.blockUp = String(index);
                down.dataset.blockDown = String(index);
                card.querySelector("[data-block-remove]").dataset.blockRemove = String(index);
              });

              const startSelect = this.root.querySelector('select[name="startBlockId"]');
              if (startSelect) {
                const selected = startSelect.value;
                startSelect.replaceChildren(new Option("First block (default)", ""));
                editors.forEach((card) => {
                  const id = card.querySelector('[data-block-field="id"]')?.value.trim();
                  if (id) startSelect.add(new Option(id, id));
                });
                if ([...startSelect.options].some((option) => option.value === selected)) {
                  startSelect.value = selected;
                } else {
                  startSelect.value = "";
                }
              }
              refreshSceneDestinations();

              const draftBlocks = editors.map((card) => {
                const type = card.dataset.blockType;
                const block = { id: card.querySelector('[data-block-field="id"]')?.value.trim(), type };
                const readField = (name) => card.querySelector('[data-block-field="' + name + '"]')?.value ?? "";
                const readDestination = (select) => {
                  try { return JSON.parse(select?.value || "null"); } catch { return null; }
                };
                if (type === "text") {
                  block.content = readField("content");
                } else if (type === "media") {
                  const action = readField("action");
                  if (action) block.action = action;
                  if (action !== "hide") {
                    block.mediaType = readField("mediaType");
                    block.src = readField("src");
                    block.alt = readField("alt");
                    if (block.mediaType === "video") {
                      block.controls = card.querySelector('[data-block-field="controls"]')?.checked === true;
                      block.autoplay = card.querySelector('[data-block-field="autoplay"]')?.checked === true;
                    }
                    if (card.querySelector('[data-block-field="waitForContinue"]')?.checked) block.waitForContinue = true;
                  }
                } else if (type === "effect") {
                  block.effects = [...card.querySelectorAll("[data-scene-effect]")].map((effectCard) => {
                    const effectType = effectCard.querySelector("[data-effect-type]")?.value ?? "";
                    const value = (name) => effectCard.querySelector('[data-effect-field="' + name + '"]')?.value ?? "";
                    if (effectType === "scene_variable") {
                      const raw = value("sceneValue");
                      const valueType = value("valueType") || "string";
                      return { type: "sceneVariable", key: value("key").trim(), value: valueType === "number" ? Number(raw) : valueType === "boolean" ? raw === "true" : raw };
                    }
                    const effect = { type: effectType };
                    if (effectType === "money") effect.target = "money";
                    else if (["relationship", "relationship_modifier"].includes(effectType)) effect.target = { characterId: value("characterId"), metric: value("metric") };
                    else if (effectType !== "unknown") effect.target = value("target");
                    if (effectType === "story_flag") effect.value = value("booleanValue") === "true";
                    else if (!["remove_story_flag", "unknown"].includes(effectType)) effect.value = Number(value("value"));
                    if (["influence", "game_variable"].includes(effectType)) effect.operation = value("operation") || "add";
                    return effect;
                  });
                } else if (type === "choice") {
                  block.choices = [...card.querySelectorAll("[data-scene-choice-editor]")].map((choice) => ({
                    id: choice.querySelector('[data-choice-field="id"]')?.value.trim() ?? "",
                    text: choice.querySelector('[data-choice-field="text"]')?.value.trim() ?? "",
                    destination: readDestination(choice.querySelector("[data-choice-destination]")),
                  }));
                } else if (type === "condition") {
                  block.condition = { path: [card.querySelector("[data-condition-root]")?.value, card.querySelector("[data-condition-path]")?.value].filter(Boolean).join("."), operator: card.querySelector("[data-condition-operator]")?.value ?? "" };
                  block.trueNext = readDestination(card.querySelector('[data-block-destination="true"]'));
                  block.falseNext = readDestination(card.querySelector('[data-block-destination="false"]'));
                } else if (type === "check") {
                  block.check = {
                    attributeId: readField("attributeId"),
                    difficulty: readField("difficulty").trim() === "" ? null : Number(readField("difficulty")),
                    successNext: readDestination(card.querySelector('[data-block-destination="success"]')),
                    failureNext: readDestination(card.querySelector('[data-block-destination="failure"]')),
                  };
                } else if (type === "jump") {
                  block.destination = readDestination(card.querySelector('[data-block-destination="destination"]'));
                }
                if (["text", "media", "effect"].includes(type)) {
                  const nextSelect = card.querySelector("[data-block-sequential-next]");
                  const nextValue = nextSelect?.value ?? "__implicit__";
                  if (nextValue === "null") block.next = null;
                  else if (nextValue !== "__implicit__") {
                    try { block.next = JSON.parse(nextValue); }
                    catch { block.next = null; }
                  }
                }
                if (!["text", "media", "effect", "choice", "condition", "check", "jump", "end"].includes(type)) {
                  const extra = card.querySelector("[data-block-extra]");
                  if (extra?.value.trim()) {
                    try {
                      const values = JSON.parse(extra.value);
                      if (values && typeof values === "object" && !Array.isArray(values) && Object.hasOwn(values, "next")) block.next = values.next;
                    } catch {}
                  }
                }
                return block;
              });
              const startId = startSelect?.value ?? "";
              const currentSceneId = this.root.querySelector('input[name="id"]')?.value.trim() ?? "";
              const flow = analyzeSceneFlow(draftBlocks, startId, currentSceneId);
              const sceneDefinitions = (pack.categories?.scenes ?? []).map((item) => item.definition ?? item);
              const jumpIssues = analyzeSceneJumpTargets(draftBlocks, sceneDefinitions, currentSceneId, startId);
              const choiceReferenceIssues = analyzeSceneChoiceReferences(draftBlocks, sceneDefinitions, currentSceneId, draftBlocks);
              const visitReferenceIssues = analyzeSceneVisitReferences(draftBlocks, sceneDefinitions, currentSceneId);
              const summary = this.root.querySelector("[data-scene-flow-summary]");
              if (summary) {
                const reachableCount = flow.reachable.size;
                const total = draftBlocks.filter((block) => block.id).length;
                const warningCount = flow.unreachable.length + flow.invalidDestinations.length + flow.duplicateIds.size + flow.contentIssues.length + flow.startBlockIssues.length + flow.automaticCycles.length + flow.branchFallthroughs.length + jumpIssues.length + choiceReferenceIssues.length + visitReferenceIssues.length;
                const parts = [reachableCount + " of " + total + " blocks reachable"];
                if (flow.unreachable.length) parts.push(flow.unreachable.length + " unreachable");
                if (flow.invalidDestinations.length) parts.push(flow.invalidDestinations.length + " invalid destinations");
                if (flow.contentIssues.length) parts.push(flow.contentIssues.length + " content issues");
                if (flow.duplicateIds.size) parts.push(flow.duplicateIds.size + " duplicate IDs");
                if (flow.startBlockIssues.length) parts.push("invalid start block");
                if (flow.automaticCycles.length) parts.push(flow.automaticCycles.length + " automatic loops");
                if (flow.branchFallthroughs.length) parts.push(flow.branchFallthroughs.length + " possible branch fallthroughs");
                if (jumpIssues.length) parts.push(jumpIssues.length + " invalid scene jumps");
                if (choiceReferenceIssues.length) parts.push(choiceReferenceIssues.length + " invalid past-choice references");
                if (visitReferenceIssues.length) parts.push(visitReferenceIssues.length + " invalid past-scene references");
                parts.push(flow.edgeCount + " links");
                summary.textContent = parts.join(" · ");
                summary.dataset.hasWarnings = String(warningCount > 0);
                summary.title = [
                  ...flow.contentIssues.map((entry) => (entry.blockId || "Block") + ": " + entry.message),
                  ...flow.invalidDestinations.map((entry) => entry.from + ": " + entry.reason),
                  ...[...flow.duplicateIds].map((id) => "Duplicate block ID: " + id),
                  ...flow.unreachable.map((id) => "Unreachable block: " + id),
                  ...flow.startBlockIssues.map((entry) => entry.message),
                  ...flow.automaticCycles.map((entry) => entry.message),
                  ...flow.branchFallthroughs.map((entry) => entry.message),
                  ...jumpIssues.map((entry) => entry.blockId + ": " + entry.message),
                  ...choiceReferenceIssues.map((entry) => entry.blockId + ": " + entry.message),
                  ...visitReferenceIssues.map((entry) => entry.blockId + ": " + entry.message),
                ].join("\n");
              }
              const diagnosticList = this.root.querySelector("[data-scene-flow-diagnostics]");
              if (diagnosticList) {
                const diagnostics = [
                  ...flow.contentIssues.map((entry) => ({ blockId: entry.blockId, message: entry.message })),
                  ...flow.invalidDestinations.map((entry) => ({ blockId: entry.from, message: entry.reason })),
                  ...[...flow.duplicateIds].map((id) => ({ blockId: id, message: "Duplicate block ID." })),
                  ...flow.unreachable.map((id) => ({ blockId: id, message: "Block is unreachable from the starting block." })),
                  ...flow.startBlockIssues.map((entry) => ({ blockId: entry.blockId, message: entry.message })),
                  ...flow.automaticCycles.flatMap((entry) => entry.blockIds.map((id) => ({ blockId: id, message: entry.message }))),
                  ...flow.branchFallthroughs.map((entry) => ({ blockId: entry.from, message: entry.message })),
                  ...jumpIssues.map((entry) => ({ blockId: entry.blockId, message: entry.message })),
                  ...choiceReferenceIssues.map((entry) => ({ blockId: entry.blockId, message: entry.message })),
                  ...visitReferenceIssues.map((entry) => ({ blockId: entry.blockId, message: entry.message })),
                ];
                diagnosticList.replaceChildren();
                diagnostics.forEach((entry) => {
                  const item = document.createElement("li");
                  const button = document.createElement("button");
                  button.type = "button";
                  button.dataset.sceneDiagnosticTarget = entry.blockId || "";
                  button.textContent = (entry.blockId ? entry.blockId + ": " : "") + entry.message;
                  item.append(button);
                  diagnosticList.append(item);
                });
                diagnosticList.hidden = diagnostics.length === 0;
              }
              editors.forEach((card) => {
                const id = card.querySelector('[data-block-field="id"]')?.value.trim();
                const status = card.querySelector("[data-block-status]");
                if (!status || !id) return;
                const incoming = flow.incoming.get(id) ?? 0;
                const problems = [];
                if (!flow.reachable.has(id)) problems.push("Unreachable");
                if (flow.duplicateIds.has(id)) problems.push("Duplicate ID");
                if (flow.invalidByBlock.has(id)) problems.push("Invalid destination");
                const issues = flow.contentIssues.filter((entry) => entry.blockId === id);
                const cycleIssues = flow.automaticCycles
                  .filter((cycle) => cycle.blockIds.includes(id))
                  .map((cycle) => ({ message: cycle.message }));
                const branchIssues = flow.branchFallthroughs
                  .filter((entry) => entry.from === id)
                  .map((entry) => ({ message: entry.message }));
                const choiceIssues = choiceReferenceIssues.filter((entry) => entry.blockId === id);
                const visitIssues = visitReferenceIssues.filter((entry) => entry.blockId === id);
                const allIssues = [...issues, ...cycleIssues, ...branchIssues, ...choiceIssues, ...visitIssues];
                if (issues.length) problems.push(issues.length + " content issue" + (issues.length === 1 ? "" : "s"));
                if (cycleIssues.length) problems.push("Automatic loop");
                if (branchIssues.length) problems.push("Possible branch fallthrough");
                if (choiceIssues.length) problems.push(choiceIssues.length + " invalid past-choice reference" + (choiceIssues.length === 1 ? "" : "s"));
                if (visitIssues.length) problems.push(visitIssues.length + " invalid past-scene reference" + (visitIssues.length === 1 ? "" : "s"));
                const issueList = card.querySelector("[data-block-issues]");
                if (issueList) {
                  issueList.replaceChildren();
                  allIssues.forEach((entry) => {
                    const item = document.createElement("li");
                    item.textContent = entry.message;
                    issueList.append(item);
                  });
                  issueList.hidden = allIssues.length === 0;
                }
                status.textContent = problems.length
                  ? problems.join(" · ")
                  : "Reachable · " + incoming + " incoming";
                status.dataset.unreachable = String(!flow.reachable.has(id));
                status.dataset.invalid = String(flow.duplicateIds.has(id) || flow.invalidByBlock.has(id) || choiceIssues.length > 0 || visitIssues.length > 0);
                card.dataset.hasIssues = String(problems.length > 0);
                card.dataset.reachable = String(flow.reachable.has(id));
              });
            };
            this.root.querySelector('[data-action="block-add"]')?.addEventListener("click", () => {
              const type = this.root.querySelector("[data-block-new]")?.value;
              const template = blockTemplates[type];
              if (!blockContainer || !template) {
                this.notify("Unable to add this scene block.", "error");
                return;
              }
              try {
                const existingIds = new Set([...blockContainer.querySelectorAll('[data-block-field="id"]')].map((input) => input.value.trim()).filter(Boolean));
                let suffix = blockContainer.querySelectorAll("[data-scene-block]").length + 1;
                while (existingIds.has(type + "_" + suffix)) suffix += 1;
                const index = blockContainer.querySelectorAll("[data-scene-block]").length;
                const block = structuredClone(template);
                block.id = type + "_" + suffix;
                const wrapper = document.createElement("div");
                wrapper.innerHTML = renderSceneBlockEditor(block, index, index + 1, getSceneEditorOptions());
                const card = wrapper.firstElementChild;
                if (!card) throw new Error("The block editor could not be created.");
                blockContainer.append(card);
                const newIdInput = card.querySelector('[data-block-field="id"]');
                if (newIdInput) newIdInput.dataset.previousValue = newIdInput.value;
                renderBlocks();
                filterBlocks();
                card.scrollIntoView({ behavior: "smooth", block: "nearest" });
              } catch (error) {
                console.error("Unable to add scene block:", error);
                this.notify(error.message || "Unable to add this scene block.", "error");
              }
            });
            blockContainer.addEventListener("change", (event) => {
              if (event.target.matches('[data-block-field="id"]')) {
                const input = event.target;
                const previousId = input.dataset.previousValue ?? "";
                const nextId = input.value.trim();
                if (previousId && nextId && previousId !== nextId) {
                  const startSelect = this.root.querySelector('select[name="startBlockId"]');
                  if (startSelect?.value === previousId) startSelect.value = nextId;
                  blockContainer.querySelectorAll("[data-block-destination], [data-choice-destination]").forEach((select) => {
                    try {
                      const destination = JSON.parse(select.value || "{}");
                      if (destination.blockId === previousId && !destination.sceneId) {
                        destination.blockId = nextId;
                        select.value = JSON.stringify(destination);
                      }
                    } catch {}
                  });
                }
                input.dataset.previousValue = nextId;
                renderBlocks();
                return;
              }
              const typeSelect = event.target.closest("[data-effect-type]");
              if (!typeSelect) return;
              const effectCard = typeSelect.closest("[data-scene-effect]");
              const list = effectCard?.closest("[data-scene-effect-list]");
              if (!effectCard || !list) return;
              const index = [...list.querySelectorAll("[data-scene-effect]")].indexOf(effectCard);
              const options = { ...(pack.editorOptions ?? {}), characters: pack.references?.characters ?? pack.categories.characters ?? [] };
              const wrapper = document.createElement("div");
              wrapper.innerHTML = renderSceneEffectEditor({ type: typeSelect.value }, index, options);
              effectCard.replaceWith(wrapper.firstElementChild);
            });
            blockContainer.addEventListener("click", (event) => {
              const button = event.target.closest("button");
              if (!button) return;
              const effectCard = button.closest("[data-scene-block]");
              if (button.hasAttribute("data-block-toggle") && effectCard) {
                const body = effectCard.querySelector(".scene-block-editor__body");
                const collapsed = effectCard.dataset.collapsed !== "true";
                effectCard.dataset.collapsed = String(collapsed);
                body.hidden = collapsed;
                button.textContent = collapsed ? "Expand" : "Collapse";
                button.setAttribute("aria-expanded", String(!collapsed));
                return;
              }
              if (button.hasAttribute("data-effect-add") && effectCard) {
                const list = effectCard.querySelector("[data-scene-effect-list]");
                const wrapper = document.createElement("div");
                const options = { ...(pack.editorOptions ?? {}), characters: pack.references?.characters ?? pack.categories.characters ?? [] };
                wrapper.innerHTML = renderSceneEffectEditor({ type: "money", target: "money", value: 0 }, list.querySelectorAll("[data-scene-effect]").length, options);
                list.append(wrapper.firstElementChild);
                return;
              }
              if (button.hasAttribute("data-effect-remove")) {
                const list = button.closest("[data-scene-effect-list]");
                button.closest("[data-scene-effect]")?.remove();
                list?.querySelectorAll("[data-scene-effect]").forEach((item,index)=>{item.querySelector("strong").textContent="Effect "+(index+1);});
                return;
              }
              const choiceCard = button.closest("[data-scene-block]");
              const checkCard = button.closest('[data-block-type="check"]');
              if (button.hasAttribute("data-check-modifier-add") && checkCard) {
                const list = checkCard.querySelector("[data-check-modifier-list]");
                const wrapper = document.createElement("div");
                wrapper.innerHTML = renderCheckModifierEditor({ id: "", value: 0 }, list.children.length);
                list.append(wrapper.firstElementChild);
                return;
              }
              if (button.hasAttribute("data-check-modifier-remove") && checkCard) {
                const list = checkCard.querySelector("[data-check-modifier-list]");
                button.closest("[data-check-modifier]").remove();
                list.querySelectorAll("[data-check-modifier]").forEach((item, index) => {
                  item.querySelector("strong").textContent = "Situational modifier " + (index + 1);
                });
                return;
              }
              if (button.hasAttribute("data-choice-add") && choiceCard) {
                const list = choiceCard.querySelector(".scene-choice-editor");
                const wrapper = document.createElement("div");
                wrapper.innerHTML = renderSceneChoiceEditor({ id: "response_" + (list.querySelectorAll("[data-scene-choice-editor]").length + 1), text: "" }, list.querySelectorAll("[data-scene-choice-editor]").length, getSceneEditorOptions());
                list.append(wrapper.firstElementChild);
                renderChoiceEditors(choiceCard);
                return;
              }
              if (button.hasAttribute("data-choice-remove") && choiceCard) {
                button.closest("[data-scene-choice-editor]").remove();
                renderChoiceEditors(choiceCard);
                return;
              }
              const index = Number(button.dataset.blockRemove ?? button.dataset.blockUp ?? button.dataset.blockDown);
              const cards = [...blockContainer.children];
              if (button.hasAttribute("data-block-duplicate")) {
                const source = button.closest("[data-scene-block]");
                if (!source) return;
                const clone = source.cloneNode(true);
                const idInput = clone.querySelector('[data-block-field="id"]');
                const existingIds = new Set([...blockContainer.querySelectorAll('[data-block-field="id"]')].map((input) => input.value.trim()).filter(Boolean));
                const baseId = (idInput?.value.trim() || source.dataset.blockType || "block") + "_copy";
                let candidate = baseId;
                let suffix = 2;
                while (existingIds.has(candidate)) candidate = baseId + "_" + suffix++;
                if (idInput) {
                  idInput.value = candidate;
                  idInput.dataset.previousValue = candidate;
                }
                const choiceIds = new Set();
                clone.querySelectorAll("[data-scene-choice-editor]").forEach((choice, choiceIndex) => {
                  const input = choice.querySelector('[data-choice-field="id"]');
                  if (!input) return;
                  const baseChoiceId = (input.value.trim() || "response_" + (choiceIndex + 1)) + "_copy";
                  let nextId = baseChoiceId;
                  let choiceSuffix = 2;
                  while (choiceIds.has(nextId)) nextId = baseChoiceId + "_" + choiceSuffix++;
                  choiceIds.add(nextId);
                  input.value = nextId;
                });
                source.after(clone);
                renderBlocks();
                clone.scrollIntoView({ behavior: "smooth", block: "nearest" });
                return;
              }
              if (button.hasAttribute("data-block-remove")) {
                const targetCard = cards[index];
                const targetId = targetCard?.querySelector('[data-block-field="id"]')?.value.trim();
                const startSelect = this.root.querySelector('select[name="startBlockId"]');
                const draftCards = [...blockContainer.querySelectorAll("[data-scene-block]")];
                const draft = draftCards.map((card) => {
                  const type = card.dataset.blockType;
                  const block = { id: card.querySelector('[data-block-field="id"]')?.value.trim(), type };
                  const read = (select) => { try { return JSON.parse(select?.value || "null"); } catch { return null; } };
                  if (type === "choice") block.choices = [...card.querySelectorAll("[data-scene-choice-editor]")].map((choice) => ({ destination: read(choice.querySelector("[data-choice-destination]")) }));
                  else if (type === "condition") { block.trueNext = read(card.querySelector('[data-block-destination="true"]')); block.falseNext = read(card.querySelector('[data-block-destination="false"]')); }
                  else if (type === "check") block.check = { successNext: read(card.querySelector('[data-block-destination="success"]')), failureNext: read(card.querySelector('[data-block-destination="failure"]')) };
                  else if (type === "jump") block.destination = read(card.querySelector('[data-block-destination="destination"]'));
                  else if (type !== "end") {
                    const extra = card.querySelector("[data-block-extra]");
                    if (extra?.value.trim()) { try { const values = JSON.parse(extra.value); if (values && typeof values === "object" && !Array.isArray(values) && Object.hasOwn(values, "next")) block.next = values.next; } catch {} }
                  }
                  return block;
                });
                const currentSceneId = this.root.querySelector('input[name="id"]')?.value.trim() ?? "";
                const flow = analyzeSceneFlow(draft, startSelect?.value ?? "", currentSceneId);
                const references = flow.explicitIncoming.get(targetId) ?? [];
                if (references.length) {
                  this.notify('Cannot remove "' + targetId + '": it is explicitly targeted by ' + references.join(", ") + '. Update those destinations first.', "error");
                  return;
                }
                if (startSelect?.value === targetId) startSelect.value = "";
                targetCard?.remove();
              } else if (button.hasAttribute("data-block-up") && index > 0) {
                blockContainer.insertBefore(cards[index], cards[index - 1]);
              } else if (button.hasAttribute("data-block-down") && index < cards.length - 1) {
                blockContainer.insertBefore(cards[index + 1], cards[index]);
              } else return;
              renderBlocks();
            });
            blockContainer.addEventListener("change", (event) => {
              if (
                event.target.matches("[data-block-destination], [data-choice-destination], [data-block-sequential-next], [data-block-extra], [data-block-field]") &&
                !event.target.matches('[data-block-field="id"]')
              ) renderBlocks();
            });
            this.root.querySelector('select[name="startBlockId"]')?.addEventListener("change", renderBlocks);
            const filterBlocks = () => {
              const query = (this.root.querySelector("[data-scene-block-search]")?.value ?? "").trim().toLowerCase();
              const type = this.root.querySelector("[data-scene-block-filter]")?.value ?? "";
              const status = this.root.querySelector("[data-scene-block-status-filter]")?.value ?? "";
              const cards = [...blockContainer.querySelectorAll("[data-scene-block]")];
              let visible = 0;
              cards.forEach((card) => {
                const matches = (!type || card.dataset.blockType === type) &&
                  (!query || card.textContent.toLowerCase().includes(query)) &&
                  (!status || (status === "issues" ? card.dataset.hasIssues === "true" : card.dataset.reachable === "true"));
                card.hidden = !matches;
                if (matches) visible++;
              });
              const count = this.root.querySelector("[data-scene-block-count]");
              if (count) count.textContent = visible + " / " + cards.length + " blocks";
            };
            this.root.querySelector("[data-scene-block-search]")?.addEventListener("input", filterBlocks);
            this.root.querySelector("[data-scene-block-filter]")?.addEventListener("change", filterBlocks);
            this.root.querySelector("[data-scene-block-status-filter]")?.addEventListener("change", filterBlocks);
            blockContainer.addEventListener("input", (event) => {
              if (event.target.matches('[data-block-field="content"], [data-block-field="src"], [data-block-field="mediaType"], [data-block-field="action"], [data-block-field="alt"], [data-block-field="controls"], [data-block-field="autoplay"], [data-block-field="waitForContinue"], [data-block-field="attributeId"], [data-block-field="difficulty"], [data-choice-field="id"], [data-choice-field="text"], [data-condition-root], [data-condition-path], [data-condition-operator]')) {
                renderBlocks();
                filterBlocks();
              }
            });
            this.root.querySelector("[data-block-collapse-all]")?.addEventListener("click", () => {
              blockContainer.querySelectorAll("[data-scene-block]").forEach((card) => {
                card.dataset.collapsed = "true";
                const body = card.querySelector(".scene-block-editor__body");
                if (body) body.hidden = true;
                const toggle = card.querySelector("[data-block-toggle]");
                if (toggle) { toggle.textContent = "Expand"; toggle.setAttribute("aria-expanded", "false"); }
              });
            });
            this.root.querySelector("[data-block-expand-all]")?.addEventListener("click", () => {
              blockContainer.querySelectorAll("[data-scene-block]").forEach((card) => {
                card.dataset.collapsed = "false";
                const body = card.querySelector(".scene-block-editor__body");
                if (body) body.hidden = false;
                const toggle = card.querySelector("[data-block-toggle]");
                if (toggle) { toggle.textContent = "Collapse"; toggle.setAttribute("aria-expanded", "true"); }
              });
            });            this.root.querySelector("[data-scene-flow-diagnostics]")?.addEventListener("click", (event) => {
              const button = event.target.closest("[data-scene-diagnostic-target]");
              if (!button) return;
              const targetId = button.dataset.sceneDiagnosticTarget;
              const targetCard = [...blockContainer.querySelectorAll("[data-scene-block]")].find((card) =>
                card.querySelector('[data-block-field="id"]')?.value.trim() === targetId
              );
              if (!targetCard) return;
              targetCard.hidden = false;
              targetCard.dataset.collapsed = "false";
              const body = targetCard.querySelector(".scene-block-editor__body");
              if (body) body.hidden = false;
              const toggle = targetCard.querySelector("[data-block-toggle]");
              if (toggle) { toggle.textContent = "Collapse"; toggle.setAttribute("aria-expanded", "true"); }
              targetCard.scrollIntoView({ behavior: "smooth", block: "center" });
              targetCard.querySelector('[data-block-field="id"]')?.focus({ preventScroll: true });
            });
            filterBlocks();
            renderBlocks();
          }
          if (this.packEditorMode === "edit") {
            const actions = this.root.querySelector(".content-item-editor__actions");
            const deleteButton = document.createElement("button");
            deleteButton.type = "button";
            deleteButton.className = "button-secondary";
            deleteButton.textContent = pack.isBaseGame ? "Reset to original" : "Delete";
            deleteButton.disabled = pack.isBaseGame && definition?.source?.isOverridden !== true;
            deleteButton.addEventListener("click", async () => {
              const itemName = definition?.title || definition?.name ||
                [definition?.firstName, definition?.lastName].filter(Boolean).join(" ") ||
                this.selectedPackItemId;
              const confirmation = pack.isBaseGame
                ? `Restore "${itemName}" to its original base-game definition? Your override will be removed.`
                : `Delete "${itemName}" from this content pack? This cannot be undone.`;
              if (!globalThis.confirm(confirmation)) return;

              deleteButton.disabled = true;
              try {
                await this.game.deletePackContent(
                  this.selectedPackId,
                  isActivity ? this.selectedPackContentType : contentType,
                  this.selectedPackItemId,
                );
                this.selectedPackItemId = null;
                this.packEditorMode = null;
                this.notify(pack.isBaseGame ? "Base-game content restored to its original version." : "Content deleted. Pack changes are now loaded.", "success");
                this.renderContentPacksScreen();
              } catch (error) {
                this.notify(error.message || "Unable to delete content.", "error");
                deleteButton.disabled = false;
              }
            });
            actions.appendChild(deleteButton);
          }
          const npcDefinition = definition;
          this.root.querySelector(".content-item-editor").addEventListener("submit", async (event) => {
            event.preventDefault();
            const form = event.currentTarget;
            const submit = form.querySelector('[type="submit"]');
            const message = form.querySelector('[data-role="editor-message"]');
            submit.disabled = true;
            try {
              const data = new FormData(form);
              const advanced = isNpc
                ? { ...(npcDefinition ?? {}), availability: npcDefinition?.availability ?? { schedule: "not_configured" } }
                : isLocation
                  ? {}
                  : JSON.parse(String(data.get("advanced") || "{}"));
              if (!advanced || typeof advanced !== "object" || Array.isArray(advanced)) throw new Error("Advanced data must be an object.");
              if (isNpc) {
                for (const key of ["source", "id", "firstName", "lastName", "age", "gender", "occupation", "description", "residenceId", "workplaceId", "personality", "initialAttributes", "initialSkills", "initialRelationships", "tags", "initialStatuses", "initiallyKnown", "initialEmploymentStatus", "presence", "portraits"]) delete advanced[key];
                const presenceLocations = {};
                for (const [index, entry] of [...form.querySelectorAll("[data-npc-presence-entry]")].entries()) {
                  const locationId = entry.querySelector("[data-presence-location]").value.trim();
                  const rawChance = entry.querySelector("[data-presence-chance]").value;
                  if (!/^[a-z][a-z0-9_]*$/.test(locationId)) throw new Error("Presence entry " + (index + 1) + " needs a valid location ID.");
                  if (Object.hasOwn(presenceLocations, locationId)) throw new Error('Duplicate presence location "' + locationId + '".');
                  if (rawChance === "" || !Number.isFinite(Number(rawChance)) || Number(rawChance) < 0 || Number(rawChance) > 100) throw new Error("Presence chances must be between 0 and 100.");
                  const config = {
                    baseChance: Number(rawChance),
                    interactionAvailability: entry.querySelector("[data-presence-availability]").value,
                  };
                  if (!(pack.editorOptions?.interactionStatuses ?? []).some((item) => item.id === config.interactionAvailability)) throw new Error("Presence entry " + (index + 1) + " uses an unknown interaction status.");
                  const label = entry.querySelector("[data-presence-label]").value.trim();
                  if (label) config.activityLabel = label;
                  const guaranteed = entry.querySelector("[data-presence-guaranteed]").checked;
                  const forbidden = entry.querySelector("[data-presence-forbidden]").checked;
                  if (guaranteed && forbidden) throw new Error("A character cannot be both always and never present at the same location.");
                  if (guaranteed) config.guaranteed = true;
                  if (forbidden) config.forbidden = true;
                  for (const type of ["periodModifiers", "weekdayModifiers", "personalityModifiers", "relationshipModifiers"]) {
                    const values = {};
                    const cards = entry.querySelectorAll('[data-presence-modifier-list="' + type + '"] [data-presence-modifier-entry]');
                    for (const [modifierIndex, card] of [...cards].entries()) {
                      const key = card.querySelector("[data-presence-modifier-key]").value;
                      if (!key) throw new Error(type + " entry " + (modifierIndex + 1) + " needs a selected option.");
                      if (Object.hasOwn(values, key)) throw new Error(type + ' contains duplicate "' + key + '" entries.');
                      if (["personalityModifiers", "relationshipModifiers"].includes(type)) {
                        const factor = Number(card.querySelector("[data-presence-modifier-factor]").value);
                        const reference = Number(card.querySelector("[data-presence-modifier-reference]").value);
                        if (!Number.isFinite(factor) || !Number.isFinite(reference)) throw new Error(type + " values must be numeric.");
                        values[key] = { factor, reference };
                      } else {
                        const value = Number(card.querySelector("[data-presence-modifier-value]").value);
                        if (!Number.isFinite(value)) throw new Error(type + " values must be numeric.");
                        values[key] = value;
                      }
                    }
                    if (Object.keys(values).length) config[type] = values;
                  }
                  config.conditions = [...entry.querySelectorAll("[data-presence-condition-entry]")].map((card, conditionIndex) => {
                    const flagId = card.querySelector("[data-presence-condition-flag]").value.trim();
                    if (!/^[a-z][a-z0-9_]*$/.test(flagId)) throw new Error("Condition " + (conditionIndex + 1) + " needs a valid flag ID.");
                    const condition = {
                      type: card.querySelector("[data-presence-condition-type]").value,
                      flagId,
                      equals: card.querySelector("[data-presence-condition-equals]").value === "true",
                    };
                    const chanceAdjustment = Number(card.querySelector("[data-presence-condition-chance]").value);
                    if (!Number.isFinite(chanceAdjustment)) throw new Error("Condition chance adjustments must be numeric.");
                    if (chanceAdjustment) condition.chanceAdjustment = chanceAdjustment;
                    const rule = card.querySelector("[data-presence-condition-rule]").value;
                    if (rule) condition.presence = rule;
                    const availability = card.querySelector("[data-presence-condition-availability]").value;
                    if (availability) condition.interactionAvailability = availability;
                    return condition;
                  });
                  if (!config.conditions.length) delete config.conditions;
                  presenceLocations[locationId] = config;
                }
                if (Object.keys(presenceLocations).length) advanced.presence = { ...(advanced.presence ?? {}), locations: presenceLocations };
                else delete advanced.presence;
                for (const type of ["tags", "initialStatuses"]) {
                  const values = [...form.querySelectorAll('[data-npc-string-list="' + type + '"] [data-npc-string-value]')].map((input) => input.value.trim()).filter(Boolean);
                  if (new Set(values).size !== values.length) throw new Error(type + " cannot contain duplicate entries.");
                  if (type === "initialStatuses" && values.some((value) => !(pack.editorOptions?.relationshipStatuses ?? []).some((item) => item.id === value))) throw new Error("Initial relationship statuses must use a configured status.");
                  if (type === "tags" || values.length) advanced[type] = values;
                  else delete advanced[type];
                }
                advanced.initiallyKnown = data.get("initiallyKnown") === "on";
                const employmentStatus = String(data.get("initialEmploymentStatus") || "").trim();
                if (employmentStatus) advanced.initialEmploymentStatus = employmentStatus;
                else delete advanced.initialEmploymentStatus;
                for (const type of ["personality", "initialAttributes", "initialSkills", "initialRelationships"]) {
                  const values = {};
                  for (const [index, entry] of [...form.querySelectorAll('[data-npc-map="' + type + '"] [data-npc-map-entry]')].entries()) {
                    const key = entry.querySelector("[data-npc-map-key]").value.trim();
                    const rawValue = entry.querySelector("[data-npc-map-value]").value;
                    const allowedOptions = type === "personality" ? pack.editorOptions?.personalityTraits : type === "initialAttributes" ? pack.editorOptions?.attributes : type === "initialRelationships" ? pack.editorOptions?.relationshipMetrics : null;
                    if (allowedOptions?.length ? !allowedOptions.some((item) => item.id === key) : !/^[a-z][a-z0-9_]*$/.test(key)) throw new Error(type + " entry " + (index + 1) + " uses an unknown property.");
                    if (rawValue === "" || !Number.isFinite(Number(rawValue)) || Number(rawValue) < 0 || Number(rawValue) > 100) throw new Error(type + " values must be between 0 and 100.");
                    if (Object.hasOwn(values, key)) throw new Error(type + ' contains duplicate property "' + key + '".');
                    values[key] = Number(rawValue);
                  }
                  if (Object.keys(values).length) advanced[type] = values;
                  else delete advanced[type];
                }
                const portraitPath = String(data.get("portraitCard") || "").trim();
                if (portraitPath) advanced.portraits = { card: portraitPath };
                else delete advanced.portraits;
              }
              if (isScene) {
                const applySequentialDestination = (block, card) => {
                  const select = card.querySelector("[data-block-sequential-next]");
                  if (!select || select.value === "__implicit__") { delete block.next; return; }
                  if (select.value === "null") { block.next = null; return; }
                  let destination;
                  try { destination = JSON.parse(select.value); }
                  catch { throw new Error("The next-block destination is invalid."); }
                  if (!destination?.blockId || destination.sceneId) {
                    throw new Error("A sequential destination must target a block in the current scene.");
                  }
                  block.next = { blockId: destination.blockId };
                };
                advanced.blocks = [...form.querySelectorAll("[data-scene-block]")].map((card, index) => {
                  const type = card.dataset.blockType;
                  if (type === "choice") {
                    const choices = [...card.querySelectorAll("[data-scene-choice-editor]")].map((entry, choiceIndex) => {
                      const id = entry.querySelector('[data-choice-field="id"]').value.trim();
                      const text = entry.querySelector('[data-choice-field="text"]').value.trim();
                      const destinationRaw = entry.querySelector('[data-choice-destination="destination"]')?.value ?? "";
                      if (!id || !text) throw new Error("Choice " + (choiceIndex + 1) + " needs an ID and button text.");
                      if (!destinationRaw) throw new Error("Choice " + (choiceIndex + 1) + " needs a destination block.");
                      const destination = JSON.parse(destinationRaw);
                      if (!destination?.blockId || destination.sceneId) throw new Error("Choice " + (choiceIndex + 1) + " must target a block in the current scene.");
                      return { id, text, destination: { blockId: destination.blockId } };
                    });
                    if (!choices.length) throw new Error("A choice block needs at least one choice.");
                    if (new Set(choices.map((choice) => choice.id)).size !== choices.length) throw new Error("Choice IDs must be unique within a choice block.");
                    return { id: card.querySelector('[data-block-field="id"]').value.trim(), type, choices };
                  }
                  if (["condition","check","effect","jump","end"].includes(type)) {
                    const block={id:card.querySelector('[data-block-field="id"]').value.trim(),type};
                    const destination=(prefix)=>{const raw=card.querySelector('[data-block-destination="'+prefix+'"]')?.value ?? "";if(!raw)return null;const value=JSON.parse(raw);if(!value?.blockId || value.sceneId)throw new Error("A destination block in the current scene is required.");return { blockId: value.blockId };};
                    const jumpDestination=()=>{const raw=card.querySelector('[data-block-destination="destination"]')?.value ?? "";if(!raw)throw new Error("Choose a destination block or another scene.");const value=JSON.parse(raw);if(value?.sceneId && !value.blockId)return { sceneId: value.sceneId };if(value?.blockId && !value.sceneId)return { blockId: value.blockId };throw new Error("A Jump must target a block in this scene or launch another scene.");};
                    const readJson=(name,fallback,array=false)=>{const input=card.querySelector('[data-block-json="'+name+'"]');if(!input)return fallback;const value=JSON.parse(input.value||JSON.stringify(fallback));if(!value||typeof value!=="object"||(array?!Array.isArray(value):Array.isArray(value)))throw new Error(name+" has an invalid JSON type.");return value;};
                    try {
                      if(type==="condition"){const root=card.querySelector('[data-condition-root]').value;const suffix=card.querySelector('[data-condition-path]').value;if(!suffix&&!["money","location"].includes(root))throw new Error("Choose a condition property.");const path=[root,suffix].filter(Boolean).join(".");const operator=card.querySelector('[data-condition-operator]').value;const control=card.querySelector('[data-condition-value]');const raw=control?.value??"";if(!path)throw new Error("Choose a condition property.");const condition={path,operator};if(!["hasFlag","notHasFlag"].includes(operator)){if(raw==="")throw new Error("Choose a comparison value.");condition.value=control.type==="number"?Number(raw):control.tagName==="SELECT"&&["true","false"].includes(raw)?raw==="true":raw;}block.condition=condition;block.trueNext=destination("true");block.falseNext=destination("false");if(!block.trueNext||!block.falseNext)throw new Error("Both condition destinations need a block ID.");}
                      else if(type==="check"){const attributeId=card.querySelector('[data-block-field="attributeId"]').value.trim();const skillId=card.querySelector('[data-block-field="skillId"]').value.trim();const difficulty=Number(card.querySelector('[data-block-field="difficulty"]').value);if(!(pack.editorOptions?.attributes ?? []).some((item)=>item.id===attributeId)||!Number.isFinite(difficulty))throw new Error("A check needs a configured attribute and a numeric difficulty.");const modifiers=[...card.querySelectorAll("[data-check-modifier]")].map((modifier,index)=>{const id=modifier.querySelector('[data-check-modifier-field="id"]').value.trim();const raw=modifier.querySelector('[data-check-modifier-field="value"]').value;const value=Number(raw);if(!id||raw===""||!Number.isFinite(value))throw new Error("Modifier "+(index+1)+" needs an ID and a numeric value.");return {id,value};});const check={attributeId,difficulty,modifiers,successNext:destination("success"),failureNext:destination("failure")};if(skillId)check.skillId=skillId;const context=card.querySelector('[data-block-field="context"]').value.trim();if(context)check.context=context;if(!check.successNext||!check.failureNext)throw new Error("Both check destinations need a block ID.");block.check=check;}
                      else if(type==="effect"){
                        block.effects=[...card.querySelectorAll("[data-scene-effect]")].map((effectCard,effectIndex)=>{
                          const effectType=effectCard.querySelector("[data-effect-type]").value;
                          const value=(name)=>effectCard.querySelector('[data-effect-field="'+name+'"]')?.value ?? "";
                          const number=(name)=>{const parsed=Number(value(name));if(!Number.isFinite(parsed))throw new Error("Effect "+(effectIndex+1)+" needs a numeric "+name+".");return parsed;};
                          if(effectType==="scene_variable"){
                            const key=value("key").trim();
                            if(!/^[a-z][a-z0-9_]*$/.test(key))throw new Error("Scene variable effects need a valid variable ID.");
                            const valueType=value("valueType")||"string";
                            const raw=value("sceneValue");
                            let sceneValue=raw;
                            if(valueType==="number"){sceneValue=Number(raw);if(raw.trim()===""||!Number.isFinite(sceneValue))throw new Error("Scene variable effects need a valid number.");}
                            else if(valueType==="boolean"){if(!["true","false"].includes(raw.trim().toLowerCase()))throw new Error("Scene variable effects must be true or false.");sceneValue=raw.trim().toLowerCase()==="true";}
                            return {type:"sceneVariable",key,value:sceneValue};
                          }
                          const effect={type:effectType};
                          if(["relationship","relationship_modifier"].includes(effectType)){
                            const characterId=value("characterId").trim(),metric=value("metric").trim();
                            if(!characterId||!metric)throw new Error("Relationship effects need a character and metric.");
                            effect.target={characterId,metric};
                          } else if(effectType!=="money" && effectType!=="unknown") {
                            effect.target=value("target").trim();
                            if(!effect.target)throw new Error("Effect "+(effectIndex+1)+" needs a target.");
                          } else if(effectType==="money") effect.target="money";
                          if(effectType==="story_flag") effect.value=value("booleanValue")==="true";
                          else if(!["remove_story_flag"].includes(effectType)) effect.value=number("value");
                          if(["influence","game_variable"].includes(effectType)) effect.operation=value("operation")||"add";
                          if(effectCard.querySelector('[data-effect-field="durationType"]') && !EFFECT_MODIFIER_TYPES_FOR_EDITOR.has(effectType) && effectType!=="influence"){
                            const durationType=value("durationType")||"permanent";
                            effect.duration={type:durationType};
                            if(durationType==="temporary")effect.duration.days=number("durationDays");
                          }
                          if(EFFECT_MODIFIER_TYPES_FOR_EDITOR.has(effectType)){
                            effect.duration={type:value("durationType")||"permanent"};
                            if(effect.duration.type==="temporary") effect.duration.days=number("durationDays");
                            effect.stacking=value("stacking")||"stack";
                            const key=value("stackingKey").trim();if(key)effect.stackingKey=key;
                          } else if(effectType==="influence"){
                            const durationType=value("durationType")||"permanent";
                            effect.duration={type:durationType};
                            if(durationType==="temporary")effect.duration.days=number("durationDays");
                          }
                          const extra=effectCard.querySelector("[data-effect-extra]");
                          if(extra){const additional=JSON.parse(extra.value||"{}");if(!additional||typeof additional!=="object"||Array.isArray(additional))throw new Error("Effect additional properties must be an object.");Object.assign(effect,additional);}
                          return effect;
                        });
                        const source=card.querySelector('[data-block-json="effectSource"]');if(source?.value.trim())block.effectSource=readJson("effectSource",{});
                      }
                      else if(type==="jump"){block.destination=jumpDestination();}
                      else if(type==="end"){const message=card.querySelector('[data-block-field="message"]').value.trim();if(message)block.message=message;}
                      const extra=card.querySelector("[data-block-extra]");if(extra){const values=JSON.parse(extra.value||"{}");if(!values||typeof values!=="object"||Array.isArray(values))throw new Error("Additional properties must be a JSON object.");Object.assign(block,values);}applySequentialDestination(block,card);return block;
                    } catch(error){throw new Error("Invalid "+type+" block "+(index+1)+": "+error.message);}
                  }
                  if (type !== "text" && type !== "media") {
                    const textarea = card.querySelector('textarea[name="sceneBlock"]');
                    try {
                      const block = JSON.parse(textarea.value);
                      if (!block || typeof block !== "object" || Array.isArray(block)) throw new Error("Block must be a JSON object.");
                      return block;
                    } catch (error) {
                      throw new Error("Invalid JSON in scene block " + (index + 1) + ": " + error.message);
                    }
                  }
                  const block = { id: card.querySelector('[data-block-field="id"]').value.trim(), type };
                  card.querySelectorAll("[data-block-field]").forEach((input) => {
                    const key = input.dataset.blockField;
                    if (key === "id") return;
                    if (input.type === "checkbox") {
                      block[key] = input.checked;
                    } else if (input.value !== "") {
                      block[key] = input.value;
                    }
                  });
                  if (type === "media" && block.action === "hide") {
                    for (const key of ["mediaType", "src", "alt", "controls", "autoplay", "waitForContinue"]) {
                      delete block[key];
                    }
                  } else if (type === "media" && block.mediaType === "image") {
                    delete block.controls;
                    delete block.autoplay;
                  }
                  const extra = card.querySelector("[data-block-extra]");
                  if (extra) {
                    try {
                      const values = JSON.parse(extra.value || "{}");
                      if (!values || typeof values !== "object" || Array.isArray(values)) throw new Error("Additional properties must be a JSON object.");
                      Object.assign(block, values);
                    } catch (error) {
                      throw new Error("Invalid additional properties in scene block " + (index + 1) + ": " + error.message);
                    }
                  }
                  applySequentialDestination(block, card);
                  if (type === "media" && block.action !== "hide") {
                    const path = String(block.src ?? "");
                    const isImage = /^assets\/scenes\/.+\.(svg|png|jpe?g|webp)$/i.test(path);
                    const isVideo = /^assets\/scenes\/.+\.(mp4|webm)$/i.test(path);
                    if ((block.mediaType === "image" && !isImage) || (block.mediaType === "video" && !isVideo)) {
                      throw new Error("Media must use an assets/scenes/ path and a file extension matching its type.");
                    }
                  }
                  return block;
                });

                const blockIds = new Set();
                for (const [index, block] of advanced.blocks.entries()) {
                  if (!/^[a-z][a-z0-9_]*$/.test(block.id ?? "")) {
                    throw new Error("Scene block " + (index + 1) + " needs a valid ID (lowercase letters, numbers and underscores).");
                  }
                  if (blockIds.has(block.id)) {
                    throw new Error('Duplicate scene block ID "' + block.id + '".');
                  }
                  blockIds.add(block.id);
                }

                const currentSceneId = String(data.get("id") || "").trim();
                const validateLocalDestination = (destination, label) => {
                  if (destination?.sceneId) throw new Error(label + " must target a block in the current scene.");
                  if (!destination?.blockId) return;
                  if (!blockIds.has(destination.blockId)) {
                    throw new Error(label + ' points to missing block "' + destination.blockId + '".');
                  }
                };
                const knownSceneIds = new Set([
                  ...(pack.references?.scenes ?? []).map((scene) => scene.id),
                  ...(pack.categories?.scenes ?? []).map((item) => (item.definition ?? item).id),
                  currentSceneId,
                ].filter(Boolean));
                const validateJumpDestination = (destination, label) => {
                  if (!destination) throw new Error(label + " needs a destination.");
                  if (destination.sceneId) {
                    if (destination.blockId) throw new Error(label + " can launch a scene, but cannot target a block inside another scene.");
                    if (destination.sceneId === currentSceneId || !knownSceneIds.has(destination.sceneId)) {
                      throw new Error(label + ' points to an unknown or current scene "' + destination.sceneId + '".');
                    }
                    return;
                  }
                  validateLocalDestination(destination, label);
                };

                const configuredStartBlockId = String(data.get("startBlockId") || "").trim();
                if (configuredStartBlockId && !blockIds.has(configuredStartBlockId)) {
                  throw new Error("The starting block must reference a block in this scene.");
                }

                for (const [index, block] of advanced.blocks.entries()) {
                  const label = "Scene block " + (index + 1);
                  if (block.type === "condition") {
                    validateLocalDestination(block.trueNext, label + " true destination");
                    validateLocalDestination(block.falseNext, label + " false destination");
                  } else if (block.type === "check") {
                    validateLocalDestination(block.check?.successNext, label + " success destination");
                    validateLocalDestination(block.check?.failureNext, label + " failure destination");
                  } else if (block.type === "jump") {
                    validateJumpDestination(block.destination, label + " jump destination");
                  } else if (block.type === "choice") {
                    for (const [choiceIndex, choice] of (block.choices ?? []).entries()) {
                      const choiceLabel = label + " response " + (choiceIndex + 1);
                      validateLocalDestination(choice.destination, choiceLabel + " destination");
                    }
                  }
                }
              }
              const id = String(data.get("id") || "").trim();
              if (!/^[a-z][a-z0-9_]*$/.test(id)) throw new Error("ID must start with a lowercase letter and contain only lowercase letters, numbers or underscores.");
              if (this.packEditorMode === "edit" && id !== this.selectedPackItemId) throw new Error("An item ID cannot be changed after creation.");
              let definition;
              if (isNpc) {
                definition = {
                  ...advanced,
                  id,
                  firstName: String(data.get("firstName") || "").trim(),
                  lastName: String(data.get("lastName") || "").trim(),
                  age: Number(data.get("age")),
                  gender: String(data.get("gender") || "").trim(),
                  occupation: String(data.get("occupation") || "").trim(),
                  description: String(data.get("description") || "").trim(),
                  residenceId: String(data.get("residenceId") || "").trim(),
                  ...(String(data.get("workplaceId") || "").trim() ? { workplaceId: String(data.get("workplaceId")).trim() } : {}),
                };
                if (!Number.isInteger(definition.age) || definition.age < 1) throw new Error("Age must be a positive whole number.");
                for (const field of ["firstName", "lastName", "gender", "occupation", "description", "residenceId"]) if (!definition[field]) throw new Error(field + " is required.");
              } else if (isLocation) {
                definition = {
                  id,
                  name: String(data.get("name") || "").trim(),
                  description: String(data.get("description") || "").trim(),
                };
                for (const field of ["name", "description"]) if (!definition[field]) throw new Error(field + " is required.");
              } else if (isScene) {
                definition = { ...advanced, id, title: String(data.get("title") || "").trim() };
                if (!definition.title) throw new Error("Title is required.");
                if (!Array.isArray(definition.blocks) || definition.blocks.length === 0) throw new Error("A scene must contain at least one block.");
                const autoTriggers = [];
                for (const [triggerIndex, entry] of [...form.querySelectorAll("[data-auto-trigger]")].entries()) {
                  const triggerId = entry.querySelector("[data-auto-trigger-id]")?.value.trim() ?? "";
                  if (!/^[a-z][a-z0-9_]*$/.test(triggerId)) throw new Error("Automatic trigger " + (triggerIndex + 1) + " needs a valid ID.");
                  if (autoTriggers.some((item) => item.id === triggerId)) throw new Error('Duplicate automatic trigger ID "' + triggerId + '".');
                  const priorityRaw = entry.querySelector("[data-auto-trigger-priority]")?.value ?? "0";
                  const priority = Number(priorityRaw);
                  if (priorityRaw.trim() === "" || !Number.isInteger(priority) || priority < 0) throw new Error("Trigger " + triggerId + " needs a non-negative whole-number priority.");
                  const windowRaw = entry.querySelector("[data-auto-trigger-window]")?.value.trim() ?? "";
                  const trigger = { id: triggerId, priority, repeatable: Boolean(entry.querySelector("[data-auto-trigger-repeatable]")?.checked), steps: [] };
                  if (windowRaw) {
                    const withinPeriods = Number(windowRaw);
                    if (!Number.isInteger(withinPeriods) || withinPeriods < 1) throw new Error("Trigger " + triggerId + " has an invalid time window.");
                    trigger.withinPeriods = withinPeriods;
                  }
                  const delayRaw = entry.querySelector("[data-auto-trigger-delay]")?.value.trim() ?? "";
                  if (delayRaw) {
                    const delayDays = Number(delayRaw);
                    if (!Number.isInteger(delayDays) || delayDays < 1) throw new Error("Trigger " + triggerId + " has an invalid launch delay.");
                    trigger.delayDays = delayDays;
                  }
                  const validityRaw = entry.querySelector("[data-auto-trigger-validity]")?.value.trim() ?? "";
                  if (validityRaw) {
                    const validForPeriods = Number(validityRaw);
                    if (!Number.isInteger(validForPeriods) || validForPeriods < 1) throw new Error("Trigger " + triggerId + " has an invalid validity window.");
                    trigger.validForPeriods = validForPeriods;
                  }
                  const scheduleDays = [...entry.querySelectorAll('[data-auto-trigger-schedule="days"]:checked')].map((input) => input.value);
                  const schedulePeriods = [...entry.querySelectorAll('[data-auto-trigger-schedule="periods"]:checked')].map((input) => input.value);
                  const allDays = entry.querySelectorAll('[data-auto-trigger-schedule="days"]').length;
                  const allPeriods = entry.querySelectorAll('[data-auto-trigger-schedule="periods"]').length;
                  if ((scheduleDays.length && scheduleDays.length !== allDays) || (schedulePeriods.length && schedulePeriods.length !== allPeriods)) {
                    trigger.availability = {};
                    if (scheduleDays.length && scheduleDays.length !== allDays) trigger.availability.days = scheduleDays;
                    if (schedulePeriods.length && schedulePeriods.length !== allPeriods) trigger.availability.periods = schedulePeriods;
                    if (!scheduleDays.length || !schedulePeriods.length) throw new Error("Trigger " + triggerId + " must allow at least one day and one period.");
                  } else if (!scheduleDays.length || !schedulePeriods.length) {
                    throw new Error("Trigger " + triggerId + " must allow at least one day and one period.");
                  }
                  const cooldownRaw = entry.querySelector("[data-auto-trigger-cooldown]")?.value.trim() ?? "";
                  if (cooldownRaw) {
                    const cooldownPeriods = Number(cooldownRaw);
                    if (!Number.isInteger(cooldownPeriods) || cooldownPeriods < 1) throw new Error("Trigger " + triggerId + " has an invalid reactivation cooldown.");
                    trigger.cooldownPeriods = cooldownPeriods;
                  }
                  for (const [stepIndex, stepEntry] of [...entry.querySelectorAll("[data-auto-trigger-step]")].entries()) {
                    const eventType = stepEntry.querySelector("[data-auto-trigger-event]")?.value ?? "";
                    if (!/^[a-z][a-z0-9_.-]*$/.test(eventType)) throw new Error("Trigger " + triggerId + ", event " + (stepIndex + 1) + " needs a valid event type.");
                    const match = {};
                    for (const [filterIndex, filterEntry] of [...stepEntry.querySelectorAll("[data-auto-trigger-match-entry]")].entries()) {
                      const path = filterEntry.querySelector("[data-auto-trigger-match-path]")?.value.trim() ?? "";
                      const rawValue = filterEntry.querySelector("[data-auto-trigger-match-value]")?.value.trim() ?? "";
                      if (!/^[a-zA-Z_$][a-zA-Z0-9_$]*(\.[a-zA-Z_$][a-zA-Z0-9_$]*)*$/.test(path)) throw new Error("Trigger " + triggerId + ", event " + (stepIndex + 1) + ", filter " + (filterIndex + 1) + " needs a valid property path.");
                      if (Object.hasOwn(match, path)) throw new Error('Duplicate payload filter "' + path + '".');
                      if (!rawValue) throw new Error("Payload filter " + path + " needs a JSON value.");
                      try { match[path] = JSON.parse(rawValue); } catch { throw new Error("Payload filter " + path + " has an invalid JSON value."); }
                    }
                    trigger.steps.push({ eventType, ...(Object.keys(match).length ? { match } : {}) });
                  }
                  if (!trigger.steps.length) throw new Error("Trigger " + triggerId + " must contain at least one event.");
                  trigger.conditions = [...entry.querySelectorAll("[data-auto-trigger-condition]")].map((conditionEntry, conditionIndex) => {
                    const editor = conditionEntry.querySelector("[data-condition-editor]");
                    if (!editor) throw new Error("Trigger " + triggerId + ", condition " + (conditionIndex + 1) + " is incomplete.");
                    return parseQuestConditionCard(editor, conditionIndex);
                  });
                  if (!trigger.conditions.length) delete trigger.conditions;
                  autoTriggers.push(trigger);
                }
                if (autoTriggers.length) definition.autoTriggers = autoTriggers;
                else delete definition.autoTriggers;

                const startBlockId = String(data.get("startBlockId") || "").trim();
                if (startBlockId) definition.startBlockId = startBlockId;
                else delete definition.startBlockId;
                const conditionList = form.querySelector("[data-scene-interaction-condition-list]");
                const conditionEntries = [...(conditionList?.querySelectorAll(":scope > [data-quest-entry='startingCondition']") ?? [])];
                const hasInteraction = data.get("hasInteraction") === "on" || conditionEntries.length > 0;
                if (hasInteraction) {
                  const npcId = String(data.get("interactionNpcId") || "").trim();
                  if (!npcId) throw new Error("Choose an NPC in the NPC interaction section before saving its availability conditions.");
                  const repeatableControl = form.querySelector('input[name="interactionRepeatable"]');
                  const interaction = { npcId, repeatable: Boolean(repeatableControl?.checked) };
                  const title = String(data.get("interactionTitle") || "").trim();
                  if (title) interaction.title = title;
                  const availableWhen = conditionEntries.map((entry,index) => {
                    const editor = entry.querySelector("[data-condition-editor]");
                    if (!editor) throw new Error("Condition " + (index + 1) + " is incomplete.");
                    return parseQuestConditionCard(editor,index);
                  });
                  if (availableWhen.length) interaction.availableWhen = availableWhen;
                  const initialVariables = {};
                  for (const [index, entry] of [...form.querySelectorAll("[data-scene-variable]")].entries()) {
                    const key = entry.querySelector("[data-scene-variable-key]").value.trim();
                    const type = entry.querySelector("[data-scene-variable-type]").value;
                    const raw = entry.querySelector("[data-scene-variable-value]").value;
                    if (!/^[a-z][a-z0-9_]*$/.test(key)) throw new Error("Scene variable " + (index + 1) + " needs a valid ID (lowercase letters, numbers and underscores).");
                    if (Object.hasOwn(initialVariables,key)) throw new Error('Duplicate scene variable ID "' + key + '".');
                    let value = raw;
                    if (type === "number") {
                      value = Number(raw);
                      if (raw.trim() === "" || !Number.isFinite(value)) throw new Error("Scene variable " + key + " needs a valid number.");
                    } else if (type === "boolean") {
                      if (!["true","false"].includes(raw.trim().toLowerCase())) throw new Error("Scene variable " + key + " must be true or false.");
                      value = raw.trim().toLowerCase() === "true";
                    }
                    initialVariables[key] = value;
                  }
                  if (Object.keys(initialVariables).length) interaction.initialVariables = initialVariables;
                  definition.interaction = interaction;
                } else {
                  delete definition.interaction;
                }
              } else if (isActivity) {
                const requestedType = String(data.get("contentType") || contentType);
                if (requestedType !== contentType && this.packEditorMode === "edit") throw new Error("An activity type cannot be changed after creation.");
                const isMainActivity = requestedType === "mainActivity";
                const readActivityJson = (name, fallback, expectedArray = false) => {
                  let value;
                  try { value = JSON.parse(String(data.get(name) || JSON.stringify(fallback))); }
                  catch (error) { throw new Error("Invalid " + name + " JSON: " + error.message); }
                  if (!value || typeof value !== "object" || (expectedArray ? !Array.isArray(value) : Array.isArray(value))) {
                    throw new Error(name + (expectedArray ? " must be a JSON array." : " must be a JSON object."));
                  }
                  return value;
                };
                definition = { ...advanced, id, name: String(data.get("name") || "").trim(), description: String(data.get("description") || "").trim() };
                if (!definition.name || !definition.description) throw new Error("Name and description are required.");
                const requirementMinimumMoney = String(data.get("requirementMinimumMoney") || "").trim();
                const requiredFlags = String(data.get("requirementFlags") || "").split("\n").map((value) => value.trim()).filter(Boolean);
                const requiredItems = String(data.get("requirementItems") || "").split("\n").map((value) => value.trim()).filter(Boolean);
                definition.requirements = {};
                if (requirementMinimumMoney) {
                  const minimumMoney = Number(requirementMinimumMoney);
                  if (!Number.isFinite(minimumMoney) || minimumMoney < 0) throw new Error("Minimum money must be a non-negative number.");
                  definition.requirements.minimumMoney = minimumMoney;
                }
                if (requiredFlags.length) definition.requirements.requiredFlags = [...new Set(requiredFlags)];
                if (requiredItems.length) definition.requirements.requiredItems = [...new Set(requiredItems)];
                if (data.get("availabilityEnabled") === "on") {
                  const days = data.getAll("availabilityDays");
                  const periods = data.getAll("availabilityPeriods");
                  if (!days.length || !periods.length) throw new Error("Select at least one day and one period for activity availability.");
                  definition.availability = {
                    days: days.length === 7 ? ["*"] : days,
                    periods: periods.length === 4 ? ["*"] : periods,
                  };
                } else {
                  delete definition.availability;
                }
                if (isMainActivity) {
                  definition.locationId = String(data.get("locationId") || "").trim() || null;
                  definition.subActivityIds = data.getAll("subActivityIds").map((value) => String(value).trim()).filter(Boolean);
                } else {
                  const duration = Number(data.get("durationMinutes"));
                  const cost = Number(data.get("moneyCost"));
                  const rewardText = String(data.get("moneyReward") || "").trim();
                  if (!Number.isFinite(duration) || duration < 0 || !Number.isFinite(cost) || cost < 0) throw new Error("Duration and money cost must be non-negative numbers.");
                  definition.durationMinutes = duration;
                  definition.moneyCost = cost;
                  if (rewardText) {
                    const reward = Number(rewardText);
                    if (!Number.isFinite(reward)) throw new Error("Money reward must be a number.");
                    definition.moneyReward = reward;
                  } else delete definition.moneyReward;
                  const sceneId = String(data.get("sceneId") || "").trim();
                  const image = String(data.get("image") || "").trim();
                  if (sceneId) definition.sceneId = sceneId; else delete definition.sceneId;
                  if (image) definition.image = image; else delete definition.image;
                  definition.effects = [...form.querySelectorAll("[data-activity-effect-list] [data-scene-effect]")].map((effectCard,effectIndex)=>{
  const effectType=effectCard.querySelector("[data-effect-type]").value;
  const value=(name)=>effectCard.querySelector('[data-effect-field="'+name+'"]')?.value ?? "";
  const number=(name)=>{const parsed=Number(value(name));if(!Number.isFinite(parsed))throw new Error("Effect "+(effectIndex+1)+" needs a numeric "+name+".");return parsed;};
  const effect={type:effectType};
  if(["relationship","relationship_modifier"].includes(effectType)){const characterId=value("characterId").trim(),metric=value("metric").trim();if(!characterId||!metric)throw new Error("Relationship effects need a character and metric.");effect.target={characterId,metric};}
  else if(effectType!=="money"){effect.target=value("target").trim();if(!effect.target)throw new Error("Effect "+(effectIndex+1)+" needs a target.");}else effect.target="money";
  if(effectType==="story_flag")effect.value=value("booleanValue")==="true";else if(effectType!=="remove_story_flag")effect.value=number("value");
  if(["influence","game_variable"].includes(effectType))effect.operation=value("operation")||"add";
  if(EFFECT_MODIFIER_TYPES_FOR_EDITOR.has(effectType)){effect.duration={type:value("durationType")||"permanent"};if(effect.duration.type==="temporary")effect.duration.days=number("durationDays");effect.stacking=value("stacking")||"stack";const key=value("stackingKey").trim();if(key)effect.stackingKey=key;}
  else if(effectType==="influence"){const durationType=value("durationType")||"permanent";effect.duration={type:durationType};if(durationType==="temporary")effect.duration.days=number("durationDays");}
  const extra=effectCard.querySelector("[data-effect-extra]");if(extra){const additional=JSON.parse(extra.value||"{}");if(!additional||typeof additional!=="object"||Array.isArray(additional))throw new Error("Effect additional properties must be an object.");Object.assign(effect,additional);}
  return effect;
});
                }
                this.selectedPackContentType = requestedType;
              } else {
                definition = { ...advanced, id, title: String(data.get("title") || "").trim(), description: String(data.get("description") || "").trim() };
                if (!definition.title || !definition.description) throw new Error("Title and description are required.");
                const questArrays = ["objectives","stages","startingConditions","startTriggers","completionConditions","failureConditions","rewards","consequences","abandonConsequences","associatedNpcIds","associatedLocations","tags"];
                for (const key of questArrays) {
                  const entryTypes = {
                    objectives: "objective", stages: "stage",
                    startingConditions: "startingCondition", startTriggers: "startTrigger",
                    completionConditions: "completionCondition", failureConditions: "failureCondition",
                    rewards: "reward", consequences: "consequence", abandonConsequences: "abandonConsequence",
                  };
                  if (entryTypes[key]) {
                    const type = entryTypes[key];
                    const cards = [...form.querySelectorAll('[data-quest-entry-list="' + type + '"] [data-quest-entry]')];
                    definition[key] = cards.map((card, index) => {
                      if (["startingCondition", "completionCondition", "failureCondition"].includes(type)) {
                        return parseQuestConditionCard(card.querySelector("[data-quest-condition]"), index);
                      }
                      if (["reward", "consequence", "abandonConsequence"].includes(type)) {
                        const effectCard = card.querySelector("[data-scene-effect]");
                        if (!effectCard) throw new Error(type + " " + (index + 1) + " needs an effect.");
                        return parseQuestEffectCard(effectCard, index);
                      }
                      if (type !== "objective" && type !== "stage") {
                        const textarea = card.querySelector("[data-quest-entry-json]");
                        try { return JSON.parse(textarea.value); }
                        catch (error) { throw new Error("Invalid " + type + " " + (index + 1) + " JSON: " + error.message); }
                      }
                      const entry = {};
                      card.querySelectorAll("[data-quest-field]").forEach((input) => {
                        const name = input.dataset.questField;
                        if (input.type === "checkbox") {
                          if (input.checked) entry[name] = true;
                        } else if (input.type === "number") {
                          if (input.value.trim()) {
                            const value = Number(input.value);
                            if (!Number.isInteger(value) || value < 1) throw new Error(type + " " + (index + 1) + " has an invalid " + name + ".");
                            entry[name] = value;
                          }
                        } else if (name === "objectiveIds" && input.multiple) {
                          entry[name] = [...input.selectedOptions].map((option) => option.value).filter(Boolean);
                        } else if (input.value.trim() !== "") {
                          entry[name] = input.value.trim();
                        }
                      });
                      if (type === "stage") {
                        entry.effects = [...card.querySelectorAll("[data-quest-effect-list] [data-scene-effect]")].map((effectCard, effectIndex) => parseQuestEffectCard(effectCard, effectIndex));
                        entry.branches = [...card.querySelectorAll("[data-quest-branch-list] > [data-quest-branch]")].map((branchCard, branchIndex) => {
                          const id = branchCard.querySelector('[data-branch-field="id"]')?.value.trim();
                          const nextStageId = branchCard.querySelector('[data-branch-field="nextStageId"]')?.value.trim();
                          const conditions = [...branchCard.querySelectorAll("[data-quest-branch-condition-list] > .scene-block-editor [data-quest-condition]")].map((conditionCard, conditionIndex) => parseQuestConditionCard(conditionCard, conditionIndex));
                          if (!id || !nextStageId || !conditions.length) throw new Error("Branch " + (branchIndex + 1) + " needs an ID, a next stage and at least one condition.");
                          return { id, nextStageId, conditions };
                        });
                        if (!entry.branches.length) delete entry.branches;
                        entry.triggers = [...card.querySelectorAll("[data-quest-trigger-list] > [data-quest-trigger]")].map((triggerCard, triggerIndex) => {
                          const sceneId = triggerCard.querySelector('[data-trigger-field="sceneId"]')?.value.trim();
                          if (!sceneId) throw new Error("Scene trigger " + (triggerIndex + 1) + " needs a scene.");
                          return { type: "scene", sceneId };
                        });
                        if (!entry.triggers.length) delete entry.triggers;
                        entry.unlockQuestIds = [...(card.querySelector('[data-quest-unlock-ids]')?.selectedOptions ?? [])].map((option) => option.value).filter(Boolean);
                        if (!entry.unlockQuestIds.length) delete entry.unlockQuestIds;
                      }
                      if (type === "objective") {
                        if (entry.type === "condition") {
                          const conditionCard = card.querySelector("[data-quest-condition]");
                          if (!conditionCard) throw new Error("Objective " + (index + 1) + " needs a completion condition.");
                          entry.condition = parseQuestConditionCard(conditionCard, index);
                        } else {
                          delete entry.condition;
                        }
                        for (const fieldName of ["conditions", "revealWhen"]) {
                          const list = card.querySelector('[data-quest-condition-list="' + fieldName + '"]');
                          entry[fieldName] = [...(list?.querySelectorAll(":scope > .scene-block-editor [data-quest-condition]") ?? [])].map((conditionCard, conditionIndex) => parseQuestConditionCard(conditionCard, conditionIndex));
                          if (!entry[fieldName].length) delete entry[fieldName];
                        }
                      }
                      for (const input of card.querySelectorAll("textarea[data-quest-field]")) {
                        const name = input.dataset.questField;
                        if (name === "objectiveIds") continue;
                        if (name === "description") {
                          entry.description = input.value;
                          continue;
                        }
                        try {
                          const value = JSON.parse(input.value || (name === "conditions" || name === "revealWhen" ? "[]" : "{}"));
                          const arrayFields = ["conditions","revealWhen"];
                          if (value === null && ["recordDecision","setVariable"].includes(name)) {
                            delete entry[name];
                            continue;
                          }
                          if (!value || typeof value !== "object" || (arrayFields.includes(name) ? !Array.isArray(value) : Array.isArray(value))) throw new Error("Invalid JSON type.");
                          if (Object.keys(value).length || Array.isArray(value)) entry[name] = value;
                          else if (["recordDecision","setVariable"].includes(name)) delete entry[name];
                        } catch (error) { throw new Error("Invalid " + name + " JSON in " + type + " " + (index + 1) + ": " + error.message); }
                      }
                      if (type === "objective" && entry.type === "event" && !entry.eventType) throw new Error("Event objective " + (index + 1) + " needs an event type.");
                      if (type === "objective" && entry.type === "condition" && !entry.condition) throw new Error("Condition objective " + (index + 1) + " needs a condition.");
                      if (!entry.id || !entry.title || (type === "objective" && (!entry.description || !entry.stageId)) || (type === "stage" && !entry.title)) throw new Error(type + " " + (index + 1) + " is missing required fields.");
                      const extra = card.querySelector("[data-quest-extra]");
                      if (extra) {
                        try {
                          const values = JSON.parse(extra.value || "{}");
                          if (!values || typeof values !== "object" || Array.isArray(values)) throw new Error("Additional properties must be an object.");
                          Object.assign(entry, values);
                        } catch (error) { throw new Error("Invalid additional properties in " + type + " " + (index + 1) + ": " + error.message); }
                      }
                      return entry;
                    });
                    continue;
                  }
                  const stringEntryTypes = {
                    associatedNpcIds: "associatedNpcId", associatedLocations: "associatedLocation", tags: "tag",
                  };
                  if (stringEntryTypes[key]) {
                    const type = stringEntryTypes[key];
                    definition[key] = [...form.querySelectorAll('[data-quest-string-list="' + type + '"] [data-quest-entry-value]')]
                      .map((input) => input.value.trim()).filter(Boolean);
                    continue;
                  }
                  let value;
                  try { value = JSON.parse(String(data.get(key) || "[]")); }
                  catch (error) { throw new Error("Invalid " + key + " JSON: " + error.message); }
                  if (!Array.isArray(value)) throw new Error(key + " must be a JSON array.");
                  definition[key] = value;
                }
                const category = String(data.get("category") || "").trim();
                const priority = Number(data.get("priority"));
                if (!(pack.editorOptions?.questCategories ?? []).some((item) => item.id === category) || !Number.isFinite(priority)) throw new Error("Select a configured quest category and enter a numeric priority.");
                definition.category = category;
                definition.priority = priority;
                definition.allowAbandon = data.get("allowAbandon") === "on";
                const stageIds = new Set((definition.stages ?? []).map((entry) => entry.id));
                const objectiveIds = new Set((definition.objectives ?? []).map((entry) => entry.id));
                if (stageIds.size !== (definition.stages ?? []).length) throw new Error("Stage IDs must be unique.");
                if (objectiveIds.size !== (definition.objectives ?? []).length) throw new Error("Objective IDs must be unique.");
                const startStageId = String(data.get("startStageId") || "").trim();
                if (startStageId && !stageIds.has(startStageId)) throw new Error("The starting stage must reference a stage defined in this quest.");
                if (startStageId) definition.startStageId = startStageId; else delete definition.startStageId;
                for (const [index, objective] of (definition.objectives ?? []).entries()) {
                  if (!stageIds.has(objective.stageId)) throw new Error("Objective " + (index + 1) + " must reference a stage defined in this quest.");
                }
                const knownQuestIds = new Set((pack.references?.quests ?? pack.categories?.quests ?? []).map((item) => item.id));
                const knownSceneIds = new Set(getReferenceItems(pack, "scenes").map((item) => item.id));
                for (const [index, stage] of (definition.stages ?? []).entries()) {
                  if (stage.nextStageId && !stageIds.has(stage.nextStageId)) throw new Error("Stage " + (index + 1) + " references an unknown next stage.");
                  if ((stage.objectiveIds ?? []).some((id) => !objectiveIds.has(id))) throw new Error("Stage " + (index + 1) + " references an unknown objective.");
                  const branchIds = new Set();
                  for (const [branchIndex, branch] of (stage.branches ?? []).entries()) {
                    if (branchIds.has(branch.id)) throw new Error("Stage " + (index + 1) + " contains duplicate branch IDs.");
                    branchIds.add(branch.id);
                    if (!stageIds.has(branch.nextStageId)) throw new Error("Branch " + (branchIndex + 1) + " in stage " + (index + 1) + " references an unknown next stage.");
                    if (!Array.isArray(branch.conditions) || !branch.conditions.length) throw new Error("Branch " + (branchIndex + 1) + " in stage " + (index + 1) + " needs at least one condition.");
                  }
                  for (const [triggerIndex, trigger] of (stage.triggers ?? []).entries()) {
                    if (trigger.type !== "scene" || !knownSceneIds.has(trigger.sceneId)) throw new Error("Scene trigger " + (triggerIndex + 1) + " in stage " + (index + 1) + " references an unknown scene.");
                  }
                  if ((stage.unlockQuestIds ?? []).some((id) => !knownQuestIds.has(id))) throw new Error("Stage " + (index + 1) + " references an unknown quest to unlock.");
                }
                const deadlineMode = String(data.get("deadlineMode") || "");
                if (deadlineMode === "duration") {
                  const durationPeriods = Number(data.get("deadlineDurationPeriods"));
                  if (!Number.isInteger(durationPeriods) || durationPeriods <= 0) throw new Error("Deadline duration must be a positive whole number of periods.");
                  definition.deadline = { durationPeriods, pauseWhileSuspended: data.get("deadlinePauseWhileSuspended") === "on" };
                } else if (deadlineMode === "date") {
                  const date = {
                    year: Number(data.get("deadlineYear")),
                    season: String(data.get("deadlineSeason") || ""),
                    dayOfSeason: Number(data.get("deadlineDayOfSeason")),
                  };
                  const periodIndex = Number(data.get("deadlinePeriodIndex"));
                  if (!Number.isInteger(date.year) || date.year < 1 || !(pack.editorOptions?.seasons ?? []).some((item) => item.id === date.season) || !Number.isInteger(date.dayOfSeason) || date.dayOfSeason < 1 || date.dayOfSeason > 28 || !Number.isInteger(periodIndex) || periodIndex < 0 || periodIndex >= (pack.editorOptions?.periods ?? []).length) {
                    throw new Error("The fixed deadline date is invalid.");
                  }
                  definition.deadline = { date, periodIndex, pauseWhileSuspended: data.get("deadlinePauseWhileSuspended") === "on" };
                } else {
                  delete definition.deadline;
                }
                if (!definition.objectives.length || !definition.stages.length) throw new Error("A quest needs at least one objective and one stage.");
              }
              const referenceType = isNpc ? "npc" : isScene ? "scene" : isActivity ? this.selectedPackContentType : isQuest ? "quest" : "location";
              validateEditorReferences(definition, pack, referenceType);
              await this.game.savePackContent(this.selectedPackId, isActivity ? this.selectedPackContentType : contentType, definition);
              editorDirty = false;
              this.packEditorMode = null;
              this.selectedPackItemId = null;
              this.notify((isNpc ? "Character" : isLocation ? "Location" : isScene ? "Scene" : isActivity ? "Activity" : "Quest") + (pack.isBaseGame ? " override saved." : " saved. Pack changes are now loaded."), "success");
              this.renderContentPacksScreen();
            } catch (error) {
              message.hidden = false;
              message.className = "content-pack-message content-pack-message--error";
              message.textContent = error.message || "Unable to save content.";
              submit.disabled = false;
            }
          });
          return;
        }
        const mediaAssets = category === "media" ? await this.game.listMediaAssets(this.selectedPackId) : [];
        this.root.innerHTML = renderContentPackBrowser(pack, category, this.contentPackSearchTerm ?? "", mediaAssets, this.mediaLibraryMessage);
        if (category === "media") {
          this.root.querySelector('[data-action="media-add"]')?.addEventListener("click", () => this.openMediaImportDialog(this.selectedPackId, async () => { this.mediaLibraryMessage = { success: true, text: "Media added to this pack." }; await this.renderContentPacksScreen(); }));
          this.root.querySelectorAll('[data-action="media-reveal"]').forEach((button) => button.addEventListener("click", async () => { try { await this.game.revealMediaAsset(button.dataset.relativePath, this.selectedPackId); } catch (error) { this.notify(error.message || "Unable to locate media.", "error"); } }));
          this.root.querySelectorAll('[data-action="media-delete"]').forEach((button) => button.addEventListener("click", async () => {
            if (!globalThis.confirm("Delete " + button.dataset.relativePath + " from this pack? References to it will stop working.")) return;
            try { await this.game.deleteMediaAsset(button.dataset.relativePath, this.selectedPackId); this.mediaLibraryMessage = { success: true, text: "Media deleted." }; }
            catch (error) { this.mediaLibraryMessage = { success: false, text: error.message || "Unable to delete media." }; }
            await this.renderContentPacksScreen();
          }));
        }
        const searchInput = this.root.querySelector('[data-role="content-item-search"]');
        searchInput?.addEventListener("input", () => {
          this.contentPackSearchTerm = searchInput.value;
          const query = searchInput.value.trim().toLowerCase();
          const itemButtons = [...this.root.querySelectorAll("[data-content-item]")];
          let visibleCount = 0;
          for (const item of itemButtons) {
            const matches = !query || (item.dataset.searchText ?? "").includes(query);
            item.hidden = !matches;
            if (matches) visibleCount++;
          }
          const count = this.root.querySelector('[data-role="content-item-count"]');
          if (count) count.textContent = String(visibleCount);
          const empty = this.root.querySelector('[data-role="content-search-empty"]');
          if (empty) empty.hidden = visibleCount > 0 || itemButtons.length === 0;
        });
        const initialQuery = searchInput?.value.trim().toLowerCase() ?? "";
        if (initialQuery) searchInput.dispatchEvent(new Event("input", { bubbles: true }));
        this.root.querySelector('[data-action="browser-back"]').addEventListener("click", () => {
          this.selectedPackId = null;
          this.renderContentPacksScreen();
        });
        this.root.querySelector('[data-action="pack-new-item"]')?.addEventListener("click", () => {
          this.selectedPackItemId = null;
          this.selectedPackContentType = category === "activities" ? "mainActivity" : null;
          this.packEditorMode = "create";
          this.renderContentPacksScreen();
        });
        this.root.querySelectorAll('[data-action="pack-edit-item"]').forEach((button) => {
          button.addEventListener("click", () => {
            this.selectedPackItemId = button.dataset.itemId;
            this.selectedPackContentType = button.dataset.contentType || null;
            this.packEditorMode = "edit";
            this.renderContentPacksScreen();
          });
        });
        this.root.querySelectorAll('[data-action="pack-reset-item"]').forEach((button) => {
          button.addEventListener("click", async (event) => {
            event.stopPropagation();
            const itemId = button.dataset.itemId;
            const contentType = button.dataset.contentType;
            if (!globalThis.confirm('Restore "' + itemId + '" to its original base-game version? Your custom changes to this definition will be lost.')) return;
            button.disabled = true;
            try {
              await this.game.deletePackContent("base_game", contentType, itemId);
              this.notify('"' + itemId + '" restored to its original version.', "success");
            } catch (error) {
              this.notify(error.message || "Unable to restore the original definition.", "error");
            }
            this.renderContentPacksScreen();
          });
        });
        this.root.querySelectorAll('[data-action="pack-category"]').forEach((button) => {
          button.addEventListener("click", () => {
            this.selectedPackCategory = button.dataset.category;
            this.selectedPackItemId = null;
            this.packEditorMode = null;
            this.renderContentPacksScreen();
          });
        });
        return;
      }
      this.selectedPackId = null;
    }

    this.root.innerHTML = renderContentPacksScreen(
      this.game.getPackView(),
      this.packManagerMessage,
    );

    this.root.querySelector('[data-action="packs-back"]').addEventListener("click", () => {
      this.packManagerMessage = null;
      this.navigate("main-menu");
    });

    this.root.querySelectorAll('[data-action="pack-edit"]').forEach((button) => {
      button.addEventListener("click", () => {
        this.selectedPackId = button.dataset.packId;
        this.packEditorMode = "manifest";
        this.renderContentPacksScreen();
      });
    });

    this.root.querySelector('[data-action="pack-import"]').addEventListener("click", async (event) => {
      const button = event.currentTarget;
      button.disabled = true;
      try {
        const result = await this.game.importContentPack();
        if (result.canceled) return;
        this.packManagerMessage = { success: true, text: `Pack "${result.manifest.name}" imported successfully.` };
      } catch (error) {
        this.packManagerMessage = { success: false, text: error.message || "Unable to import the content pack." };
      } finally {
        this.renderContentPacksScreen();
      }
    });

    this.root.querySelectorAll('[data-action="pack-export"]').forEach((button) => {
      button.addEventListener("click", async () => {
        button.disabled = true;
        try {
          const result = await this.game.exportContentPack(button.dataset.packId);
          if (!result.canceled) {
            this.packManagerMessage = { success: true, text: "Content pack exported successfully." };
          }
        } catch (error) {
          this.packManagerMessage = { success: false, text: error.message || "Unable to export the content pack." };
        }
        this.renderContentPacksScreen();
      });
    });

    this.root.querySelectorAll('[data-action="pack-delete"]').forEach((button) => {
      button.addEventListener("click", async () => {
        const pack = this.game.getPackView().find((entry) => entry.id === button.dataset.packId);
        if (!pack) return;
        const packName = pack.name || pack.id;
        if (!globalThis.confirm(`Delete the entire pack "${packName}"? All characters, locations, scenes, activities, quests and assets in this pack will be permanently deleted.`)) return;

        button.disabled = true;
        try {
          await this.game.deleteContentPack(pack.id);
          this.packManagerMessage = { success: true, text: `Pack "${packName}" deleted.` };
        } catch (error) {
          this.packManagerMessage = { success: false, text: error.message || "Unable to delete the content pack." };
        }
        this.renderContentPacksScreen();
      });
    });

    this.root.querySelector('[data-action="media-library-open"]')?.addEventListener("click", () => { this.mediaLibraryOpen = true; this.mediaLibraryPackId = null; this.mediaLibraryMessage = null; this.renderContentPacksScreen(); });

    this.root.querySelectorAll('[data-action="pack-open"]').forEach((button) => {
      button.addEventListener("click", () => {
        this.selectedPackId = button.dataset.packId;
        this.selectedPackCategory = "characters";
        this.selectedPackItemId = null;
        this.packEditorMode = null;
        this.renderContentPacksScreen();
      });
    });

    this.root.querySelector(".content-pack-create").addEventListener("submit", async (event) => {
      event.preventDefault();
      const form = event.currentTarget;
      const submitButton = form.querySelector('[type="submit"]');
      submitButton.disabled = true;
      try {
        const data = new FormData(form);
        const manifest = {
          id: String(data.get("id") ?? "").trim(),
          name: String(data.get("name") ?? "").trim(),
          author: String(data.get("author") ?? "").trim(),
          description: String(data.get("description") ?? "").trim(),
          version: "1.0.0",
          minimumGameVersion: await this.game.getApplicationVersion(),
        };
        await this.game.createContentPack(manifest);
        this.packManagerMessage = { success: true, text: "Content pack created." };
      } catch (error) {
        this.packManagerMessage = { success: false, text: error.message || "Unable to create the content pack." };
      }
      this.renderContentPacksScreen();
    });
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
      if (this.screen === "scene") {
        this.renderSceneScreen();
      } else {
        this.renderGameScreen();
      }
    });

    this.bindCardActivation("[data-start-scene]", (card) => {
      const result = this.game.startSceneForNpc(card.dataset.sceneNpc, card.dataset.startScene);
      if (!result.success) this.notify(result.message, "error");
    });

    this.bindCardActivation("[data-start-unknown-scene]", (card) => {
      const result = this.game.startSceneAtUnknownSlot(Number(card.dataset.startUnknownScene));
      if (!result.success) this.notify(result.message, "error");
    });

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
      image.addEventListener("error", () => {
        image.remove();
        const portrait = this.root.querySelector(".player-portrait");
        if (portrait && !portrait.querySelector("[data-portrait-image]")) portrait.classList.replace("has-image", "is-fallback");
      }, { once: true });
    });
    this.root.querySelectorAll("[data-npc-portrait-image], .person-activity-card .visual-card__media img").forEach((image) => {
      image.addEventListener("error", () => {
        const container = image.closest(".scene-screen__portrait, .visual-card__media");
        image.remove();
        if (!container) return;
        const fallback = document.createElement("span");
        if (container.classList.contains("scene-screen__portrait")) {
          container.classList.add("scene-screen__portrait--fallback");
          const name = this.root.querySelector(".scene-screen__identity h1")?.textContent ?? "";
          fallback.textContent = name.split(/\s+/).map((part) => part[0] ?? "").slice(0, 2).join("").toUpperCase();
        } else {
          fallback.className = "visual-card__fallback";
          fallback.textContent = "?";
        }
        container.append(fallback);
      }, { once: true });
    });
  }
  renderSceneScreen({ refreshShell = false } = {}) {
    const snapshot = this.game.getSnapshot();
    const view = this.game.getSceneView();
    if (!view.active) {
      this.screen = "game";
      this.renderGameScreen();
      return;
    }

    let sceneHost = refreshShell ? null : this.root.querySelector(".scene-host");

    // Keep the game shell and its media DOM alive while moving between scene
    // blocks. Rebuilding the whole application root on every dialogue step
    // detached the media element and made its lifetime depend on DOM reuse.
    if (!sceneHost) {
      const activityView = this.game.getActivityView();
      this.root.innerHTML = renderGameScreen(
        snapshot,
        "scene",
        activityView,
        this.game.getQuestJournalView(),
        this.game.getInfluenceView(),
        this.game.getPortraitView(),
      );
      sceneHost = this.root.querySelector(".scene-host");
    }

    this.scenePlayer.root = sceneHost;
    this.scenePlayer.render(view);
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
        this.saveReturnScreen === "scene"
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
          this.saveReturnScreen === "scene" && state.scene.active
            ? "scene"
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
          this.screen = "scene";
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
    let result;
    try {
      result = action();
    } catch (error) {
      result = {
        success: false,
        message: error instanceof Error
          ? error.message
          : String(error),
      };
    }

    if (!result || typeof result !== "object") {
      result = {
        success: false,
        message: "The scene action did not return a valid result.",
      };
    }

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

    if (this.screen === "scene") {
      if (this.game.getSceneView().active) {
        this.renderSceneScreen();
      } else {
        this.screen = "game";
        this.renderGameScreen();
      }
    } else if (this.screen === "game") {
      this.renderGameScreen();
    }

    return result;
  }
}
