import { ConditionEvaluator } from "./ConditionEvaluator.js";

const EMPTY_DIALOGUE_STATE = {
  active: false,
  npcId: null,
  dialogueId: null,
  currentNodeId: null,
  previousChoices: [],
  variables: {},
  flags: {},
  history: [],
  lastResponseText: null,
  startedAt: null,
};

export class DialogueManager {
  constructor({
    contentRegistry,
    getGameState,
    updateDialogueState,
    sceneManager,
    npcPresenceManager,
    events,
    emitDomainEvent = null,
    conditionEvaluator = new ConditionEvaluator(),,
  }) {
    if (
      !contentRegistry ||
      typeof getGameState !== "function" ||
      typeof updateDialogueState !== "function" ||
      !sceneManager ||
      !npcPresenceManager ||
      !events
    ) {
      throw new Error("ConversationManager requires game, scene, and presence interfaces.");
    }

    this.contentRegistry = contentRegistry;
    this.getGameState = getGameState;
    this.updateDialogueState = updateDialogueState;
    this.sceneManager = sceneManager;
    this.npcPresenceManager = npcPresenceManager;
    this.events = events;
    this.emitDomainEvent = emitDomainEvent;
    this.conditionEvaluator = conditionEvaluator;

    this.events.subscribe("scene:started", () => this.syncFromScene());
    this.events.subscribe("scene:block-changed", () => this.syncFromScene());
    this.events.subscribe("scene:choice-selected", (event) =>
      this.recordChoice(event),
    );
    this.events.subscribe("scene:completed", (result) =>
      this.completeConversation(result),
    );
  }

  getConversationScenes() {
    return this.contentRegistry
      .getCollection("scenes")
      .filter((scene) => scene.interaction?.type === "conversation");
  }

  getConversationScene(sceneId) {
    return this.getConversationScenes().find(
      (scene) => scene.id === sceneId,
    );
  }

  getCurrentDialogueState() {
    return (
      this.getGameState().dialogue ??
      structuredClone(EMPTY_DIALOGUE_STATE)
    );
  }

  getAvailableDialogues(npcId) {
    if (
      typeof npcId !== "string" ||
      !this.npcPresenceManager.canInteract(npcId).available ||
      this.sceneManager.getCurrentSession().active
    ) {
      return [];
    }

    const state = this.getGameState();
    const isKnown = state.npcStates?.[npcId]?.known === true;

    const candidates = this.getConversationScenes().filter((scene) => {
      const interaction = scene.interaction;

      if (
        interaction.npcId !== npcId &&
        interaction.npcId !== "*"
      ) {
        return false;
      }

      if (
        interaction.repeatable === false &&
        state.dialogue.history.some(
          (entry) =>
            entry.npcId === npcId &&
            entry.dialogueId === scene.id &&
            entry.completed,
        )
      ) {
        return false;
      }

      return this.conditionEvaluator
        ? this.conditionEvaluator.evaluateAll(
            interaction.availableWhen ?? [],
            state,
          )
        : true;
    });

    const specific = isKnown
      ? candidates.filter(
          (scene) => scene.interaction.npcId === npcId,
        )
      : [];

    const available =
      specific.length > 0
        ? specific
        : candidates.filter(
            (scene) => scene.interaction.npcId === "*",
          );

    return available.map((scene) => ({
      id: scene.id,
      title: scene.interaction.title ?? scene.title ?? scene.id,
    }));
  }

  startConversation(npcId, sceneId = null) {
    const availability = this.npcPresenceManager.canInteract(npcId);

    if (!availability.available) {
      return { success: false, message: availability.reason };
    }

    if (this.sceneManager.getCurrentSession().active) {
      return {
        success: false,
        message: "Finish the active scene before starting a conversation.",
      };
    }

    const availableScenes = this.getAvailableDialogues(npcId);
    const selectedScene =
      availableScenes.find((entry) => entry.id === sceneId) ??
      (sceneId ? null : availableScenes[0]);

    if (!selectedScene) {
      return {
        success: false,
        message: "There is no available conversation for this person.",
      };
    }

    const definition = this.getConversationScene(selectedScene.id);

    if (!definition) {
      return {
        success: false,
        message: "The selected conversation is unavailable.",
      };
    }

    const previousState = this.getCurrentDialogueState();
    const conversationCount = previousState.history.filter(
      (entry) => entry.npcId === npcId,
    ).length;

    const variables = {
      ...(definition.interaction.initialVariables ?? {}),
      conversationCount,
    };

    const currentGameState = this.getGameState();
    const startedAt = {
      day: currentGameState.time.day,
      periodIndex: currentGameState.time.periodIndex,
    };

    this.updateDialogueState({
      ...previousState,
      active: true,
      npcId,
      dialogueId: definition.id,
      currentNodeId: definition.startBlockId ?? definition.blocks[0].id,
      previousChoices: [],
      variables,
      lastResponseText: null,
      startedAt,
    });

    const result = this.sceneManager.start(definition.id, {
      source: {
        type: "conversation",
        sceneId: definition.id,
        npcId,
      },
      initialVariables: variables,
    });

    if (!result.success) {
      this.updateDialogueState(previousState);
      return result;
    }

    this.emitDomainEvent?.("conversation.started", {
      sceneId: definition.id,
      npcId,
      conversationCount,
    });

    return result;
  }

  startConversationAtUnknownSlot(slot) {
    const npcId = this.npcPresenceManager.getUnknownNpcIdAtSlot(slot);

    if (!npcId) {
      return {
        success: false,
        message: "That person is no longer here.",
      };
    }

    const fallback = this.getAvailableDialogues(npcId).find(
      (entry) =>
        this.getConversationScene(entry.id)?.interaction.npcId === "*",
    );

    if (!fallback) {
      return {
        success: false,
        message: "There is no available conversation for this person.",
      };
    }

    return this.startConversation(npcId, fallback.id);
  }

  getAvailableDialoguesAtUnknownSlot(slot) {
    const npcId = this.npcPresenceManager.getUnknownNpcIdAtSlot(slot);

    if (!npcId) {
      return [];
    }

    return this.getAvailableDialogues(npcId).filter(
      (entry) =>
        this.getConversationScene(entry.id)?.interaction.npcId === "*",
    );
  }

  syncFromScene() {
    const state = this.getGameState();
    const dialogueState = state.dialogue;
    const scene = state.scene;

    if (
      !dialogueState?.active ||
      !scene.active ||
      scene.source?.type !== "conversation"
    ) {
      return;
    }

    this.updateDialogueState({
      ...dialogueState,
      currentNodeId: scene.blockId,
      variables: structuredClone(scene.variables),
    });

    this.events.emit("game:state-changed", this.getGameState());
  }

  recordChoice({ sceneId, blockId, choiceId }) {
    const current = this.getCurrentDialogueState();

    if (!current.active || sceneId !== current.dialogueId) {
      return;
    }

    const scene = this.getConversationScene(sceneId);
    const block = scene?.blocks.find(
      (entry) => entry.id === blockId,
    );
    const choice = block?.choices?.find(
      (entry) => entry.id === choiceId,
    );

    if (!choice) {
      throw new Error("The selected conversation response could not be resolved.");
    }

    const flags = structuredClone(current.flags);

    if (choice.once) {
      flags[sceneId] ??= {};
      flags[sceneId][blockId] ??= {};
      flags[sceneId][blockId][choiceId] = true;
    }

    const responseText = choice.responseText ?? null;

    this.updateDialogueState({
      ...current,
      flags,
      previousChoices: [
        ...current.previousChoices,
        {
          dialogueId: sceneId,
          nodeId: blockId,
          choiceId,
          responseText,
        },
      ],
      variables: structuredClone(
        this.getGameState().scene.variables,
      ),
      lastResponseText: responseText,
    });

    this.emitDomainEvent?.("conversation.choice-selected", {
      sceneId,
      npcId: current.npcId,
      blockId,
      choiceId,
      responseText,
    });
  }

  completeConversation(result) {
    const current = this.getCurrentDialogueState();

    if (
      !current.active ||
      result.source?.type !== "conversation" ||
      result.source.sceneId !== current.dialogueId ||
      result.source.npcId !== current.npcId
    ) {
      return;
    }

    const time = this.getGameState().time;

    const historyEntry = {
      npcId: current.npcId,
      dialogueId: current.dialogueId,
      completed: result.completed,
      choices: structuredClone(current.previousChoices),
      startedAt: structuredClone(current.startedAt),
      endedAt: {
        day: time.day,
        periodIndex: time.periodIndex,
      },
    };

    this.updateDialogueState({
      ...current,
      active: false,
      npcId: null,
      dialogueId: null,
      currentNodeId: null,
      previousChoices: [],
      variables: {},
      history: [...current.history, historyEntry],
      lastResponseText: null,
      startedAt: null,
    });

    this.events.emit("game:state-changed", this.getGameState());
  }

  endConversation() {
    if (!this.getCurrentDialogueState().active) {
      return {
        success: false,
        message: "There is no active conversation.",
      };
    }

    return this.sceneManager.end("You end the conversation.");
  }

  resolveCurrentCheck() {
    if (!this.getCurrentDialogueState().active) {
      return {
        success: false,
        message: "There is no active conversation.",
      };
    }

    return this.sceneManager.resolveCurrentCheck();
  }

  getView() {
    const state = this.getGameState();
    const dialogueState = state.dialogue;

    if (!dialogueState?.active) {
      return { active: false };
    }

    const definition = this.getConversationScene(
      dialogueState.dialogueId,
    );
    const scene = this.sceneManager.getView();

    if (!definition || !scene.active) {
      throw new Error(
        "The active conversation points to missing scene state.",
      );
    }

    const npcDefinition = this.contentRegistry
      .getCollection("npcs")
      .find((entry) => entry.id === dialogueState.npcId);

    const isKnown =
      state.npcStates?.[dialogueState.npcId]?.known === true;

    const activity = state.activity.mainActivityId
      ? this.contentRegistry
          .getCollection("activities")
          .mainActivities.find(
            (entry) => entry.id === state.activity.mainActivityId,
          )
      : null;

    return {
      active: true,
      dialogueId: definition.id,
      title:
        definition.interaction.title ??
        definition.title ??
        definition.id,
      npc: {
        id: dialogueState.npcId,
        name:
          isKnown && npcDefinition
            ? `${npcDefinition.firstName} ${npcDefinition.lastName}`
            : "Someone unfamiliar",
        portrait: isKnown
          ? npcDefinition?.portrait ?? null
          : null,
      },
      lastResponseText: dialogueState.lastResponseText,
      previousChoices: structuredClone(
        dialogueState.previousChoices,
      ),
      activityName: activity?.name ?? null,
      scene,
    };
  }

  getUnknownPresenceSlots() {
    return (
      this.npcPresenceManager.getCurrentPresenceView()
        ?.unknownPresenceSlots ?? []
    );
  }
}
