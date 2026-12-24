import { ConditionEvaluator } from "./ConditionEvaluator.js";

const MAX_AUTOMATIC_TRANSITIONS = 100;
const MAX_SCENE_STEPS = 1000;

export class SceneManager {
  constructor({
    contentRegistry,
    getGameState,
    updateSceneState,
    applyEffects,
    resolveCheck,
    events,
    conditionEvaluator = new ConditionEvaluator(),
  }) {
    this.contentRegistry = contentRegistry;
    this.getGameState = getGameState;
    this.updateSceneState = updateSceneState;
    this.applyEffects = applyEffects;
    this.resolveCheck = resolveCheck;
    this.events = events;
    this.conditionEvaluator = conditionEvaluator;
    this.completionCallback = null;
  }

  getScene(sceneId) {
    return this.contentRegistry
      .getCollection("scenes")
      .find((scene) => scene.id === sceneId);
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

    const choices =
      block.type === "choice"
        ? block.choices
          .map((choice) => {
            const requirements = choice.requirements ?? [];
            const available = this.conditionEvaluator.evaluateAll(
              requirements,
              this.getGameState(),
            );

            const alreadyChosen =
              choice.once === true &&
              this.getCurrentSession().usedChoices?.[scene.id]?.[block.id]?.[choice.id] === true;

            const isAvailable = available && !alreadyChosen;

            return {
              ...choice,
              available: isAvailable,
              unavailableReason: alreadyChosen
                ? "You have already chosen this response."
                : isAvailable
                  ? ""
                  : choice.unavailableReason ??
                  "Requirements are not met.",
            };
          })
          .filter(
            (choice) =>
              choice.available ||
              scene.unavailableChoiceBehavior !== "hide",
          )
        : [];
    return {
      ...session,
      scene,
      block,
      choices,
      media: session.media ?? session.source?.media ?? null,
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

    const scene = this.getScene(sceneId);
    if (!scene) {
      return {
        success: false,
        message: `Unknown scene: ${sceneId}`,
      };
    }

    this.completionCallback = onComplete;
    this.updateSceneState({
      sceneId,
      rootSceneId: sceneId,
      blockId: scene.startBlockId ?? scene.blocks[0].id,
      choices: [],
      variables: structuredClone(initialVariables),
      active: true,
      completed: false,
      source: source ? structuredClone(source) : null,
      stepCount: 0,
      lastCheckResult: null,
      error: null,
      media: null,
      history: structuredClone(currentSession.history ?? []),
      usedChoices: structuredClone(currentSession.usedChoices ?? {}),
      startedAt: structuredClone(this.getGameState().time),
      lastResponseText: null,
    });

    const navigation = this.processAutomaticBlocks();
    if (!navigation.success) {
      return navigation;
    }
    if (!this.getCurrentSession().active) {
      return navigation;
    }

    this.events.emit("scene:started", this.getView());
    return {
      success: true,
      active: this.getCurrentSession().active,
      view: this.getView(),
    };
  }

  continue() {
    const session = this.getCurrentSession();
    if (!session.active) {
      return { success: false, message: "No scene is currently active." };
    }

    const block = this.getCurrentBlock();
    if (block.type === "end") {
      return this.finishEndNode();
    }

    if (block.type !== "text") {
      return {
        success: false,
        message: "This scene block requires a different interaction.",
      };
    }

    const scene = this.getCurrentScene();
    if (Object.hasOwn(block, "next") && block.next === null) {
      return this.complete(true, "Scene completed.");
    }

    const nextBlock = this.getNextDestination(scene, block);
    if (!nextBlock) {
      return this.complete(true, "Scene completed.");
    }

    return this.navigateTo(nextBlock);
  }

  applySceneEffects(effects = [], defaultSource) {
    const sceneVariableEffects = [];
    const gameEffects = [];

    for (const effect of effects) {
      if (effect.type === "sceneVariable") {
        sceneVariableEffects.push(effect);
      } else {
        gameEffects.push(effect);
      }
    }

    const effectResult =
      gameEffects.length > 0
        ? this.applyEffects(gameEffects, defaultSource)
        : { success: true, notifications: [] };

    if (effectResult.success === false) {
      return effectResult;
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

    const choice = block.choices.find((entry) => entry.id === choiceId);
    if (!choice) {
      return { success: false, message: "That choice is unavailable." };
    }
    const scene = this.getCurrentScene();
    
    const alreadyChosen =
      choice.once === true &&
      session.usedChoices?.[scene.id]?.[block.id]?.[choice.id] === true;

    if (alreadyChosen) {
      return {
        success: false,
        message: "You have already chosen this response.",
      };
    }

    const requirements = choice.requirements ?? [];
    if (
      !this.conditionEvaluator.evaluateAll(
        requirements,
        this.getGameState(),
      )
    ) {
      return {
        success: false,
        message:
          choice.unavailableReason ?? "The requirements for that choice are not met.",
      };
    }

    const checkResult = choice.check
      ? this.resolveCheck(choice.check)
      : null;

    const effectResult = this.applySceneEffects(
      choice.effects,
      choice.effectSource ?? {
        type: "scene_choice",
        id: choice.id,
      },
    );

    if (effectResult.success === false) {
      return { ...effectResult, checkResult };
    }

    const destination = choice.check
      ? checkResult.success
        ? choice.check.successNext
        : choice.check.failureNext
      : choice.destination;

    const currentSession = this.getCurrentSession();
    const usedChoices = structuredClone(currentSession.usedChoices ?? {});
    if (choice.once === true) {
      usedChoices[currentSession.sceneId] ??= {};
      usedChoices[currentSession.sceneId][currentSession.blockId] ??= {};
      usedChoices[currentSession.sceneId][currentSession.blockId][choice.id] = true;
    }
    const updatedSession = {
      ...currentSession,
      usedChoices,
      lastResponseText: choice.responseText ?? null,
      lastCheckResult: checkResult ?? currentSession.lastCheckResult ?? null,
      choices: [
        ...currentSession.choices,
        {
          sceneId: currentSession.sceneId,
          blockId: currentSession.blockId,
          choiceId: choice.id,
          responseText: choice.responseText ?? null,
        },
      ],
    };
    this.updateSceneState(updatedSession);
    this.events.emit("scene:choice-selected", {
      sceneId: currentSession.sceneId,
      blockId: currentSession.blockId,
      choiceId: choice.id,
      responseText: choice.responseText ?? null,
      source: currentSession.source,
      npcId: currentSession.source?.type === "npc" ? currentSession.source.npcId : null,
      checkResult,
    });

    return {
      ...this.navigateTo(destination),
      checkResult,
      notifications: effectResult.notifications ?? [],
    };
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

    const checkResult = this.resolveCheck(block.check);
    this.updateSceneState({
      ...session,
      lastCheckResult: checkResult,
    });
    const destination = checkResult.success
      ? block.check.successNext
      : block.check.failureNext;
    return {
      ...this.navigateTo(destination),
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
    };
    this.events.emit("scene:cancelled", result);
    return { ...result, active: false, view: this.getView() };
  }

  getSequentialDestination(scene, block) {
    const index = scene.blocks.findIndex((entry) => entry.id === block.id);
    const nextBlock = scene.blocks[index + 1];

    return nextBlock ? { blockId: nextBlock.id } : null;
  }

  getNextDestination(scene, block) {
    return Object.hasOwn(block, "next")
      ? block.next
      : this.getSequentialDestination(scene, block);
  }

  navigateTo(destination) {
    const navigation = this.moveTo(destination);
    if (!navigation.success) {
      return this.complete(false, navigation.message);
    }

    return this.processAutomaticBlocks();
  }

  moveTo(destination) {
    const session = this.getCurrentSession();
    const currentScene = this.getCurrentScene();
    const targetSceneId = destination.sceneId ?? currentScene.id;
    const targetScene = this.getScene(targetSceneId);
    if (!targetScene) {
      return {
        success: false,
        message: `Unknown destination scene: ${targetSceneId}`,
      };
    }

    const targetBlockId =
      destination.blockId ??
      targetScene.startBlockId ??
      targetScene.blocks[0]?.id;
    if (!targetScene.blocks.some((block) => block.id === targetBlockId)) {
      return {
        success: false,
        message: `Unknown destination block: ${targetBlockId}`,
      };
    }

    const stepCount = session.stepCount + 1;
    if (stepCount > MAX_SCENE_STEPS) {
      return this.complete(
        false,
        "Scene navigation stopped after reaching its safety limit.",
      );
    }

    this.updateSceneState({
      ...session,
      sceneId: targetSceneId,
      blockId: targetBlockId,
      stepCount,
    });
    this.events.emit("scene:block-changed", {
      sceneId: targetSceneId,
      blockId: targetBlockId,
    });

    return {
      success: true,
      active: true,
    };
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
        const media =
          block.action === "hide"
            ? null
            : {
              type: block.mediaType,
              src: block.src,
              alt: block.alt ?? "",
              controls: block.controls,
              autoplay: block.autoplay,
            };

        this.updateSceneState({
          ...session,
          media,
        });

        const nextBlock = this.getNextDestination(scene, block);

        if (!nextBlock) {
          return this.complete(true, "Scene completed.");
        }

        const navigation = this.moveTo(nextBlock);

        if (!navigation.success) {
          return this.complete(false, navigation.message);
        }

        continue;
      }
      if (block.type === "effect") {
        const effectResult = this.applySceneEffects(
          block.effects,
          block.effectSource ?? {
            type: "scene_effect",
            id: block.id,
          },
        );

        if (effectResult.success === false) {
          return this.complete(false, effectResult.message);
        }

        const nextBlock = this.getNextDestination(scene, block);

        if (!nextBlock) {
          return this.complete(true, "Scene completed.");
        }

        const navigation = this.moveTo(nextBlock);

        if (!navigation.success) {
          return this.complete(false, navigation.message);
        }

        continue;
      }

      const destination =
        block.type === "jump"
          ? block.destination
          : this.conditionEvaluator.evaluate(
            block.condition,
            this.getGameState(),
          )
            ? block.trueNext
            : block.falseNext;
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
    const time = this.getGameState().time;
    const historyEntry = {
      sceneId: session.rootSceneId ?? session.sceneId,
      npcId: session.source?.type === "npc" ? session.source.npcId : null,
      source: structuredClone(session.source),
      completed,
      choices: structuredClone(session.choices),
      variables: structuredClone(session.variables),
      startedAt: structuredClone(session.startedAt ?? time),
      endedAt: {
        day: time.day,
        periodIndex: time.periodIndex,
      },
    };
    const completedSession = {
      ...session,
      active: false,
      completed,
      history: [...(session.history ?? []), historyEntry],
      error: completed ? null : message,
    };
    this.updateSceneState(completedSession);

    const result = {
      success: true,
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
    };
    this.events.emit("scene:completed", result);

    const callback = this.completionCallback;
    this.completionCallback = null;
    if (callback) {
      callback(result);
    }

    return {
      ...result,
      active: false,
      view: this.getView(),
    };
  }
}
