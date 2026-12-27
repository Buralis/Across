import { ConditionEvaluator } from "./ConditionEvaluator.js";
import { analyzeSceneFlow } from "./SceneFlowAnalyzer.js";
import { isValidSceneCheckResult } from "./SceneCheckResult.js";
import { isValidSceneVariableEntry, isValidSceneVariables } from "./SceneVariables.js";
import { createSceneSourceContext, isValidSceneSource } from "./SceneHistory.js";

const MAX_AUTOMATIC_TRANSITIONS = 100;
const MAX_SCENE_STEPS = 1000;

export class SceneManager {
  constructor({
    contentRegistry,
    getGameState,
    updateSceneState,
    applyEffects,
    resolveCheck,
    recordSceneChoice = () => {},
    recordSceneVisits = () => {},
    events,
    conditionEvaluator = new ConditionEvaluator(),
  }) {
    this.contentRegistry = contentRegistry;
    this.getGameState = getGameState;
    this.updateSceneState = updateSceneState;
    this.applyEffects = applyEffects;
    this.resolveCheck = resolveCheck;
    this.recordSceneChoice = recordSceneChoice;
    this.recordSceneVisits = recordSceneVisits;
    this.events = events;
    this.conditionEvaluator = conditionEvaluator;
    this.completionCallback = null;
  }

  emitEvent(eventName, payload) {
    if (typeof this.events.emitSafely === "function") {
      return this.events.emitSafely(eventName, payload) ?? [];
    }
    try {
      this.events.emit(eventName, payload);
      return [];
    } catch (error) {
      return [error];
    }
  }

  getScene(sceneId) {
    return this.contentRegistry
      .getCollection("scenes")
      .find((scene) => scene.id === sceneId);
  }

  getSceneSourceContext() {
    return createSceneSourceContext({
      npcs: this.contentRegistry.getCollection("npcs"),
      activities: this.contentRegistry.getCollection("activities"),
      quests: this.contentRegistry.getCollection("quests"),
    });
  }
  getCurrentSession() {
    return this.getGameState().scene;
  }

  clearCompletionCallback() {
    this.completionCallback = null;
  }

  getCurrentScene() {
    const session = this.getCurrentSession();
    return session.sceneId ? this.getScene(session.sceneId) : null;
  }

  getCurrentBlock() {
    const session = this.getCurrentSession();
    const scene = this.getCurrentScene();
    return scene?.blocks.find((block) => block.id === session.blockId) ?? null;
  }

  getView() {
    const session = this.getCurrentSession();
    const scene = session.sceneId
      ? this.getScene(session.sceneId)
      : null;

    if (!session.active) {
      return {
        ...session,
        active: false,
        scene,
        block: null,
        choices: [],
      };
    }

    const block =
      scene?.blocks.find((entry) => entry.id === session.blockId) ?? null;

    if (!scene || !block) {
      throw new Error("The active scene points to missing content.");
    }

    const choices = block.type === "choice" ? block.choices : [];
    return {
      ...session,
      scene,
      block,
      choices,
      media: session.mediaHidden === true ? null : session.media ?? session.source?.media ?? null,
    };
  }

  start(
    sceneId,
    { source = null, onComplete = null, initialVariables = {} } = {},
  ) {
    const currentSession = this.getCurrentSession();
    if (currentSession.active) {
      return {
        success: false,
        message: "Another scene is already active.",
      };
    }

    if (onComplete !== null && typeof onComplete !== "function") {
      return { success: false, message: "Scene completion callback must be a function." };
    }
    if (!isValidSceneSource(source, this.getSceneSourceContext())) {
      return { success: false, message: "Scene source does not reference valid content." };
    }
    if (!isValidSceneVariables(initialVariables)) {
      return {
        success: false,
        message: "Scene initial variables must be an object containing only strings, finite numbers, or booleans.",
      };
    }

    const scene = this.getScene(sceneId);
    if (!scene) {
      return {
        success: false,
        message: `Unknown scene: ${sceneId}`,
      };
    }

    const entry = this.getSceneEntry(scene);
    if (!entry.success) {
      return entry;
    }

    this.completionCallback = onComplete;
    this.updateSceneState({
      sceneId,
      rootSceneId: sceneId,
      visitedSceneIds: [sceneId],
      blockId: entry.blockId,
      blockHistory: [{
        sceneId,
        blockId: entry.blockId,
        blockType: scene.blocks.find((block) => block.id === entry.blockId)?.type,
      }],
      choices: [],
      checks: [],
      variables: structuredClone(initialVariables),
      active: true,
      completed: false,
      source: source ? structuredClone(source) : null,
      stepCount: 0,
      lastCheckResult: null,
      error: null,
      media: null,
      mediaHidden: false,
      history: structuredClone(currentSession.history ?? []),
      startedAt: structuredClone(this.getGameState().time),
    });

    // Announce the session before processing automatic blocks. A scene may
    // immediately jump, apply effects, or complete without presenting input.
    this.emitEvent("scene:started", this.getView());

    const navigation = this.processAutomaticBlocks();
    if (!navigation.success) {
      return navigation;
    }
    if (!this.getCurrentSession().active) {
      return navigation;
    }

    // The initial started event switches the application to the scene screen.
    // Publish the playable view only after automatic entry blocks (media,
    // effects, jumps and conditions) have settled on a player-facing block.
    const view = this.getView();
    this.emitEvent("scene:ready", view);
    return {
      success: true,
      active: this.getCurrentSession().active,
      view,
    };
  }

  resume() {
    const session = this.getCurrentSession();
    if (!session.active) {
      return {
        success: false,
        message: "No active scene is available to resume.",
        active: false,
        view: this.getView(),
      };
    }

    const navigation = this.processAutomaticBlocks();
    if (!navigation.success) return navigation;

    if (this.getCurrentSession().active) {
      const view = this.getView();
      this.emitEvent("scene:resumed", view);
      return { ...navigation, resumed: true, view };
    }

    return { ...navigation, resumed: true, view: this.getView() };
  }

  continue() {
    const session = this.getCurrentSession();
    if (!session.active) {
      return { success: false, message: "No scene is currently active." };
    }

    const block = this.getCurrentBlock();
    if (!block) {
      return this.complete(false, "Scene navigation reached missing content.");
    }
    if (block.type === "end") return this.finishEndNode();

    const canContinue = block.type === "text" ||
      (block.type === "media" && block.waitForContinue === true);
    if (!canContinue) {
      return {
        success: false,
        message: "This scene block requires a different interaction.",
      };
    }

    const nextBlock = this.getNextDestination(this.getCurrentScene(), block);
    if (!nextBlock) return this.complete(true, "Scene completed.");
    return this.navigateTo(nextBlock);
  }
  applySceneEffects(effects = [], defaultSource) {
    if (!Array.isArray(effects) || effects.length === 0) {
      return {
        success: false,
        message: "Scene effects must be provided as a non-empty array.",
        notifications: [],
      };
    }

    const sceneVariableEffects = [];
    const gameEffects = [];

    for (const [index, effect] of effects.entries()) {
      if (!effect || typeof effect !== "object" || Array.isArray(effect) || typeof effect.type !== "string") {
        return {
          success: false,
          message: "Scene effect " + (index + 1) + " is malformed.",
          notifications: [],
        };
      }
      if (effect.type === "sceneVariable" || effect.type === "scene_variable") {
        if (!Object.hasOwn(effect, "value") || !isValidSceneVariableEntry(effect.key, effect.value)) {
          return {
            success: false,
            message: "Scene variable effects need a non-empty key and a value.",
            notifications: [],
          };
        }
      }
      if (effect.type === "sceneVariable" || effect.type === "scene_variable") {
        sceneVariableEffects.push(effect);
      } else {
        gameEffects.push(effect);
      }
    }

    // Scene variables belong to an active session. Reject the entire batch
    // before applying ordinary game effects if that session no longer exists.
    if (sceneVariableEffects.length > 0 && !this.getCurrentSession().active) {
      return {
        success: false,
        message: "Scene variables can only be changed during an active scene.",
        notifications: [],
      };
    }

    let effectResult = { success: true, notifications: [] };
    if (gameEffects.length > 0) {
      try {
        effectResult = this.applyEffects(gameEffects, defaultSource);
      } catch (error) {
        return {
          success: false,
          message: error instanceof Error
            ? error.message
            : String(error),
          notifications: [],
        };
      }
    }

    if (!effectResult || effectResult.success === false) {
      return effectResult ?? {
        success: false,
        message: "Scene effects could not be applied.",
        notifications: [],
      };
    }

    if (sceneVariableEffects.length > 0) {
      const session = this.getCurrentSession();

      this.updateSceneState({
        ...session,
        variables: {
          ...session.variables,
          ...Object.fromEntries(
            sceneVariableEffects.map((effect) => [
              effect.key,
              effect.value,
            ]),
          ),
        },
      });
    }

    return effectResult;
  }

  choose(choiceId) {
    const session = this.getCurrentSession();
    const block = this.getCurrentBlock();
    if (!session.active || block?.type !== "choice") {
      return {
        success: false,
        message: "There is no choice to make right now.",
      };
    }

    const choice = Array.isArray(block.choices)
      ? block.choices.find((entry) => entry?.id === choiceId)
      : null;
    if (!choice?.destination?.blockId) {
      return { success: false, message: "That choice has no valid destination." };
    }
    const destinationValidation = this.validateDestination(choice.destination);
    if (!destinationValidation.success) {
      return this.navigateTo(choice.destination, destinationValidation);
    }

    const currentSession = this.getCurrentSession();
    const at = structuredClone(this.getGameState().time);
    this.updateSceneState({
      ...currentSession,
      choices: [
        ...currentSession.choices,
        {
          sceneId: currentSession.sceneId,
          blockId: currentSession.blockId,
          choiceId: choice.id,
          at,
        },
      ],
    });
    this.recordSceneChoice(currentSession.sceneId, currentSession.blockId, choice.id);
    this.emitEvent("scene:choice-selected", {
      sceneId: currentSession.sceneId,
      blockId: currentSession.blockId,
      choiceId: choice.id,
      source: currentSession.source,
      npcId: currentSession.source?.type === "npc" ? currentSession.source.npcId : null,
      at: structuredClone(at),
    });

    return this.navigateTo(choice.destination, destinationValidation);
  }

  resolveCurrentCheck() {
    const session = this.getCurrentSession();
    const block = this.getCurrentBlock();
    if (!session.active || block?.type !== "check") {
      return {
        success: false,
        message: "There is no check to resolve right now.",
      };
    }

    let checkResult;
    try {
      checkResult = this.resolveCheck(block.check);
    } catch (error) {
      return {
        success: false,
        message: error.message || "The scene check could not be resolved.",
      };
    }
    if (!isValidSceneCheckResult(checkResult)) {
      return {
        success: false,
        message: "The scene check returned an invalid result.",
      };
    }
    const destination = checkResult.success
      ? block.check.successNext
      : block.check.failureNext;
    const destinationValidation = this.validateDestination(destination);
    if (!destinationValidation.success) {
      return this.navigateTo(destination, destinationValidation);
    }
    const at = structuredClone(this.getGameState().time);
    this.updateSceneState({
      ...session,
      checks: [
        ...(Array.isArray(session.checks) ? session.checks : []),
        {
          sceneId: session.sceneId,
          blockId: block.id,
          result: structuredClone(checkResult),
          at,
        },
      ],
      lastCheckResult: checkResult,
    });
    this.emitEvent("scene:check-resolved", {
      sceneId: session.sceneId,
      blockId: block.id,
      result: structuredClone(checkResult),
      source: session.source,
      npcId: session.source?.type === "npc" ? session.source.npcId : null,
      at: structuredClone(at),
    });
    return {
      ...this.navigateTo(destination, destinationValidation),
      checkResult,
    };
  }

  finishEndNode() {
    const block = this.getCurrentBlock();
    if (block?.type !== "end") {
      return {
        success: false,
        message: "The current scene has not reached an ending.",
      };
    }
    return this.complete(true, block.message ?? "Scene completed.");
  }

  end(message = "Scene ended.") {
    if (!this.getCurrentSession().active) {
      return { success: false, message: "No scene is currently active." };
    }
    return this.complete(true, message);
  }

  cancel(message = "Scene cancelled.") {
    const session = this.getCurrentSession();
    if (!session.active) {
      return { success: false, message: "No scene is currently active." };
    }

    this.updateSceneState({
      ...session,
      active: false,
      completed: false,
      error: message,
    });
    this.completionCallback = null;
    const result = {
      success: true,
      cancelled: true,
      message,
      sceneId: session.sceneId,
      rootSceneId: session.rootSceneId,
      source: session.source,
      choices: structuredClone(session.choices),
      checks: structuredClone(session.checks ?? []),
    };
    this.emitEvent("scene:cancelled", result);
    return { ...result, active: false, view: this.getView() };
  }

  getSceneEntry(scene) {
    if (!Array.isArray(scene?.blocks) || scene.blocks.length === 0) {
      return { success: false, message: `Scene "${scene?.id ?? "unknown"}" has no blocks.` };
    }

    const flow = analyzeSceneFlow(scene.blocks, scene.startBlockId ?? "", scene.id);
    const validationMessages = [
      ...flow.contentIssues.map((entry) => entry.message),
      ...flow.invalidDestinations.map((entry) => entry.reason),
      ...flow.automaticCycles.map((entry) => entry.message),
      ...flow.startBlockIssues.map((entry) => entry.message),
    ];
    if (validationMessages.length > 0) {
      const uniqueMessages = [...new Set(validationMessages)];
      const details = uniqueMessages.slice(0, 3).join(" ");
      const remaining = uniqueMessages.length > 3
        ? ` And ${uniqueMessages.length - 3} more issue(s).`
        : "";
      return {
        success: false,
        message: `Scene "${scene.id}" contains invalid content and cannot be played. ${details}${remaining}`,
      };
    }

    return { success: true, blockId: flow.startBlockId };
  }
  getSequentialDestination(scene, block) {
    if (!Array.isArray(scene?.blocks) || !block?.id) return null;
    const index = scene.blocks.findIndex((entry) => entry.id === block.id);
    const nextBlock = scene.blocks[index + 1];

    return nextBlock ? { blockId: nextBlock.id } : null;
  }

  getNextDestination(scene, block) {
    return Object.hasOwn(block, "next")
      ? block.next
      : this.getSequentialDestination(scene, block);
  }

  navigateTo(destination, validation = null) {
    const navigation = this.moveTo(destination, validation);
    if (!navigation.success) {
      return this.complete(false, navigation.message);
    }

    return this.processAutomaticBlocks();
  }

  validateDestination(destination) {
    const currentScene = this.getCurrentScene();
    if (!destination || typeof destination !== "object" || Array.isArray(destination)) {
      return { success: false, message: "Scene destination must be an object." };
    }
    if (!currentScene) {
      return { success: false, message: "The current scene no longer exists." };
    }

    const targetSceneId = destination.sceneId ?? currentScene.id;
    if (typeof targetSceneId !== "string" || !targetSceneId) {
      return { success: false, message: "Scene destination has no valid scene ID." };
    }
    if (destination.sceneId && destination.sceneId !== currentScene.id && destination.blockId) {
      return { success: false, message: "A jump to another scene must use that scene's configured entry point." };
    }

    const targetScene = this.getScene(targetSceneId);
    if (!targetScene) {
      return { success: false, message: `Unknown destination scene: ${targetSceneId}` };
    }

    const entry = this.getSceneEntry(targetScene);
    if (!entry.success) return entry;
    const targetBlockId = destination.blockId ?? entry.blockId;
    if (typeof targetBlockId !== "string" || !targetScene.blocks.some((block) => block.id === targetBlockId)) {
      return { success: false, message: `Unknown destination block: ${String(targetBlockId ?? "")}` };
    }

    return { success: true, targetSceneId, targetBlockId };
  }

  moveTo(destination, validation = null) {
    const session = this.getCurrentSession();
    // navigateTo() may pass null when no precomputed validation is available.
    // Default parameters only handle undefined, so resolve null explicitly.
    validation ??= this.validateDestination(destination);
    if (!validation.success) return validation;
    const { targetSceneId, targetBlockId } = validation;
    const stepCount = session.stepCount + 1;
    if (stepCount > MAX_SCENE_STEPS) {
      return {
        success: false,
        message: "Scene navigation stopped after reaching its safety limit.",
      };
    }

    const visitedSceneIds = [...new Set([
      ...(Array.isArray(session.visitedSceneIds)
        ? session.visitedSceneIds
        : [session.rootSceneId ?? session.sceneId]),
      targetSceneId,
    ].filter((id) => typeof id === "string" && id.length > 0))];
    const targetScene = this.getScene(targetSceneId);
    const targetBlock = targetScene?.blocks.find((block) => block.id === targetBlockId);
    this.updateSceneState({
      ...session,
      visitedSceneIds,
      blockHistory: [
        ...(Array.isArray(session.blockHistory) ? session.blockHistory : []),
        { sceneId: targetSceneId, blockId: targetBlockId, blockType: targetBlock?.type },
      ],
      // Media belongs to the scene session, not to an individual text block.
      // Keep it explicit during navigation so branch changes cannot drop it.
      media: session.media ?? null,
      sceneId: targetSceneId,
      blockId: targetBlockId,
      stepCount,
    });
    this.emitEvent("scene:block-changed", { sceneId: targetSceneId, blockId: targetBlockId });

    return { success: true, active: true };
  }
  processAutomaticBlocks() {
    const seen = new Set();
    let transitionCount = 0;

    while (this.getCurrentSession().active) {
      const session = this.getCurrentSession();
      const scene = this.getCurrentScene();
      const block = this.getCurrentBlock();
      if (!scene || !block) {
        return this.complete(false, "Scene navigation reached missing content.");
      }

      if (
        !["condition", "jump", "effect", "end", "media"].includes(block.type) ||
        (block.type === "end" && typeof block.text === "string")
      ) {
        return {
          success: true,
          active: true,
          view: this.getView(),
        };
      }

      const key = `${scene.id}:${block.id}`;
      if (seen.has(key) || transitionCount >= MAX_AUTOMATIC_TRANSITIONS) {
        return this.complete(
          false,
          "Scene navigation stopped because it entered an automatic loop.",
        );
      }
      seen.add(key);
      transitionCount += 1;

      if (block.type === "end") {
        return this.complete(true, block.message ?? "Scene completed.");
      }
      if (block.type === "media") {
        if (block.action !== "keep") {
          const media = block.action === "hide"
            ? null
            : {
              type: block.mediaType,
              src: block.src,
              alt: block.alt ?? "",
              ...(block.controls !== undefined ? { controls: block.controls } : {}),
              ...(block.autoplay !== undefined ? { autoplay: block.autoplay } : {}),
            };
          this.updateSceneState({ ...session, media, mediaHidden: block.action === "hide" });
        }

        if (block.waitForContinue === true) {
          return { success: true, active: true, view: this.getView() };
        }
      } else if (block.type === "effect") {
        const effectResult = this.applySceneEffects(
          block.effects,
          block.effectSource ?? { type: "scene_effect", id: block.id },
        );
        if (effectResult.success === false) {
          return this.complete(false, effectResult.message);
        }
      }

      if (block.type === "media" || block.type === "effect") {
        const nextBlock = this.getNextDestination(scene, block);
        if (!nextBlock) return this.complete(true, "Scene completed.");
        const navigation = this.moveTo(nextBlock);
        if (!navigation.success) return this.complete(false, navigation.message);
        continue;
      }
      let destination;
      if (block.type === "jump") {
        destination = block.destination;
      } else {
        try {
          destination = this.conditionEvaluator.evaluate(
            block.condition,
            this.getGameState(),
          )
            ? block.trueNext
            : block.falseNext;
        } catch (error) {
          return this.complete(
            false,
            error.message || "The scene condition could not be evaluated.",
          );
        }
      }
      const navigation = this.moveTo(destination);
      if (!navigation.success) {
        return this.complete(false, navigation.message);
      }
    }

    return {
      success: true,
      active: false,
      view: this.getView(),
    };
  }

  complete(completed, message) {
    const session = this.getCurrentSession();
    if (!session.active) {
      return {
        success: false,
        completed: false,
        message: "No scene is currently active.",
        active: false,
        view: this.getView(),
      };
    }
    const time = this.getGameState().time;
    const historyEntry = {
      sceneId: session.rootSceneId ?? session.sceneId,
      visitedSceneIds: [...new Set(
        (Array.isArray(session.visitedSceneIds)
          ? session.visitedSceneIds
          : [session.rootSceneId ?? session.sceneId])
          .filter((id) => typeof id === "string" && id.length > 0),
      )],
      blockHistory: structuredClone(session.blockHistory ?? []),
      npcId: session.source?.type === "npc" ? session.source.npcId : null,
      source: structuredClone(session.source),
      completed,
      choices: structuredClone(session.choices),
      checks: structuredClone(session.checks ?? []),
      variables: structuredClone(session.variables),
      startedAt: structuredClone(session.startedAt ?? time),
      endedAt: structuredClone(time),
    };
    const completedSession = {
      ...session,
      active: false,
      completed,
      history: [...(session.history ?? []), historyEntry],
      error: completed ? null : message,
    };
    this.updateSceneState(completedSession);
    if (completed) this.recordSceneVisits(historyEntry.visitedSceneIds);

    const result = {
      success: completed,
      completed,
      message,
      sceneId: completedSession.rootSceneId ?? completedSession.sceneId,
      currentSceneId: completedSession.sceneId,
      rootSceneId: completedSession.rootSceneId,
      source: completedSession.source,
      npcId: completedSession.source?.type === "npc"
        ? completedSession.source.npcId
        : null,
      choices: structuredClone(completedSession.choices),
      visitedSceneIds: structuredClone(historyEntry.visitedSceneIds),
    };
    const eventErrors = this.emitEvent(
      completed ? "scene:completed" : "scene:failed",
      result,
    );

    const callback = this.completionCallback;
    this.completionCallback = null;
    let callbackError = null;
    if (callback) {
      try {
        callback(result);
      } catch (error) {
        callbackError = error instanceof Error ? error.message : String(error);
      }
    }

    return {
      ...result,
      ...(callbackError ? { callbackError } : {}),
      ...(eventErrors.length > 0 ? { eventErrors: eventErrors.map((error) => error instanceof Error ? error.message : String(error)) } : {}),
      active: false,
      view: this.getView(),
    };
  }
}
