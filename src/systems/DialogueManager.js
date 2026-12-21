import { ConditionEvaluator } from "./ConditionEvaluator.js";

const EMPTY_DIALOGUE_STATE = {
  active: false,
  npcId: null,
  expression: "normal",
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
    conditionEvaluator = new ConditionEvaluator(),
  }) {
    if (
      !contentRegistry ||
      typeof getGameState !== "function" ||
      typeof updateDialogueState !== "function" ||
      !sceneManager ||
      !npcPresenceManager ||
      !events
    ) {
      throw new Error("DialogueManager requires game, scene, and presence interfaces.");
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

  getDialogueDefinitions() {
    return this.contentRegistry.getCollection("dialogues");
  }

  getDialogue(dialogueId) {
    return this.getDialogueDefinitions().find(
      (dialogue) => dialogue.id === dialogueId,
    );
  }

  getSceneId(dialogueId) {
    return this.contentRegistry.getDialogueSceneId(dialogueId);
  }

  getNodeExpression(dialogue, nodeId, fallback = "normal") {
    const node = dialogue?.nodes.find((entry) => entry.id === nodeId);

    return node?.type === "text"
      ? node.expression ?? "normal"
      : fallback ?? "normal";
  }

  getCurrentDialogueState() {
    return this.getGameState().dialogue ?? structuredClone(EMPTY_DIALOGUE_STATE);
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
    const candidates = this.getDialogueDefinitions().filter((dialogue) => {
      if (dialogue.npcId !== npcId && dialogue.npcId !== "*") {
        return false;
      }
      if (
        dialogue.repeatable === false &&
        state.dialogue.history.some(
          (entry) =>
            entry.npcId === npcId &&
            entry.dialogueId === dialogue.id &&
            entry.completed,
        )
      ) {
        return false;
      }
      return this.conditionEvaluator.evaluateAll(
        dialogue.availableWhen ?? [],
        state,
      );
    });

    const specific = isKnown
      ? candidates.filter((dialogue) => dialogue.npcId === npcId)
      : [];
    const available = specific.length > 0
      ? specific
      : candidates.filter((dialogue) => dialogue.npcId === "*");

    return available.map((dialogue) => ({
      id: dialogue.id,
      title: dialogue.title ?? dialogue.id,
    }));
  }

  startConversation(npcId, dialogueId) {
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

    const availableDialogues = this.getAvailableDialogues(npcId);
    const selectedDialogue =
      availableDialogues.find((entry) => entry.id === dialogueId) ??
      (dialogueId ? null : availableDialogues[0]);
    if (!selectedDialogue) {
      return {
        success: false,
        message: "There is no available conversation for this person.",
      };
    }

    const definition = this.getDialogue(selectedDialogue.id);
    if (!definition) {
      return { success: false, message: "The selected dialogue is unavailable." };
    }

    const previousState = this.getCurrentDialogueState();
    const conversationCount = previousState.history.filter(
      (entry) => entry.npcId === npcId,
    ).length;
    const variables = {
      ...(definition.initialVariables ?? {}),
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
      expression: "normal",
      dialogueId: definition.id,
      currentNodeId: definition.startNodeId,
      previousChoices: [],
      variables,
      lastResponseText: null,
      startedAt,
    });

    const result = this.sceneManager.start(this.getSceneId(definition.id), {
      source: {
        type: "dialogue",
        dialogueId: definition.id,
        npcId,
      },
      initialVariables: variables,
    });
    if (!result.success) {
      this.updateDialogueState(previousState);
    } else {
      this.emitDomainEvent?.("dialogue.started", {
        dialogueId: definition.id,
        npcId,
        conversationCount,
      });
    }
    return result;
  }

  setExpression(expression) {
    const current = this.getCurrentDialogueState();

    if (!current.active) {
      return false;
    }

    if (typeof expression !== "string" || expression.trim().length === 0) {
      return false;
    }

    this.updateDialogueState({
      ...current,
      expression,
    });

    this.events.emit("game:state-changed", this.getGameState());

    return true;
  }

  startConversationAtUnknownSlot(slot) {
    const npcId = this.npcPresenceManager.getUnknownNpcIdAtSlot(slot);
    if (!npcId) {
      return { success: false, message: "That person is no longer here." };
    }
    const fallback = this.getAvailableDialogues(npcId).find((entry) => {
      return this.getDialogue(entry.id)?.npcId === "*";
    });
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
      (entry) => this.getDialogue(entry.id)?.npcId === "*",
    );
  }

  syncFromScene() {
    const state = this.getGameState();
    const dialogueState = state.dialogue;
    const scene = state.scene;

    if (
      !dialogueState?.active ||
      !scene.active ||
      scene.source?.type !== "dialogue"
    ) {
      return;
    }

    const dialogue = this.getDialogue(dialogueState.dialogueId);
    const currentNode = dialogue?.nodes.find(
      (node) => node.id === scene.blockId,
    );

    const expression = this.getNodeExpression(
      dialogue,
      scene.blockId,
      dialogueState.expression,
    );
    this.updateDialogueState({
      ...dialogueState,
      currentNodeId: scene.blockId,
      variables: structuredClone(scene.variables),
      expression,
    });
    this.events.emit("game:state-changed", this.getGameState());
  }


  recordChoice({ sceneId, blockId, choiceId }) {
    const current = this.getCurrentDialogueState();
    if (
      !current.active ||
      sceneId !== this.getSceneId(current.dialogueId)
    ) {
      return;
    }

    const dialogue = this.getDialogue(current.dialogueId);
    const node = dialogue?.nodes.find((entry) => entry.id === blockId);
    const choice = node?.choices?.find((entry) => entry.id === choiceId);
    if (!choice) {
      throw new Error("The selected dialogue response could not be resolved.");
    }

    const flags = structuredClone(current.flags);
    if (choice.once) {
      flags[current.dialogueId] ??= {};
      flags[current.dialogueId][blockId] ??= {};
      flags[current.dialogueId][blockId][choice.id] = true;
    }
    this.updateDialogueState({
      ...current,
      flags,
      previousChoices: [
        ...current.previousChoices,
        {
          dialogueId: current.dialogueId,
          nodeId: blockId,
          choiceId: choice.id,
          responseText: choice.responseText ?? null,
        },
      ],
      variables: structuredClone(this.getGameState().scene.variables),
      lastResponseText: choice.responseText ?? null,
    });
    this.emitDomainEvent?.("dialogue.choice-selected", {
      dialogueId: current.dialogueId,
      npcId: current.npcId,
      nodeId: blockId,
      choiceId: choice.id,
      responseText: choice.responseText ?? null,
    });
  }

  completeConversation(result) {
    const current = this.getCurrentDialogueState();
    if (
      !current.active ||
      result.source?.type !== "dialogue" ||
      result.source.dialogueId !== current.dialogueId ||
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
      endedAt: { day: time.day, periodIndex: time.periodIndex },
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
  }

  endConversation() {
    const current = this.getCurrentDialogueState();
    if (!current.active) {
      return { success: false, message: "There is no active conversation." };
    }
    return this.sceneManager.end("You end the conversation.");
  }

  resolveCurrentCheck() {
    if (!this.getCurrentDialogueState().active) {
      return { success: false, message: "There is no active conversation." };
    }
    return this.sceneManager.resolveCurrentCheck();
  }

  getView() {
    const state = this.getGameState();
    const dialogueState = state.dialogue;
    if (!dialogueState?.active) {
      return { active: false };
    }

    const definition = this.getDialogue(dialogueState.dialogueId);
    const scene = this.sceneManager.getView();

    const currentNode = definition?.nodes.find(
      (node) => node.id === scene.blockId,
    );

    const expression = this.getNodeExpression(
      definition,
      scene.blockId,
      dialogueState.expression,
    );
    if (!definition || !scene.active) {
      throw new Error("The active conversation points to missing dialogue state.");
    }

    const npcDefinition = this.contentRegistry
      .getCollection("npcs")
      .find((entry) => entry.id === dialogueState.npcId);
    const isKnown = state.npcStates?.[dialogueState.npcId]?.known === true;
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
      title: definition.title ?? definition.id,
      npc: {
        id: dialogueState.npcId,
        name:
          isKnown && npcDefinition
            ? `${npcDefinition.firstName} ${npcDefinition.lastName}`
            : "Someone unfamiliar",
        portrait: isKnown ? npcDefinition?.portrait ?? null : null,
        expression,
      },
      lastResponseText: dialogueState.lastResponseText,
      previousChoices: structuredClone(dialogueState.previousChoices),
      activityName: activity?.name ?? null,
      scene,
    };
  }

  getUnknownPresenceSlots() {
    return this.npcPresenceManager.getCurrentPresenceView()
      ?.unknownPresenceSlots ?? [];
  }
}
