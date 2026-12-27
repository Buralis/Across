function isJsonSafeValue(value, ancestors = new Set()) {
  if (value === null || typeof value === "string" || typeof value === "boolean") return true;
  if (typeof value === "number") return Number.isFinite(value) && !Object.is(value, -0);
  if (typeof value !== "object" || ancestors.has(value)) return false;

  const prototype = Object.getPrototypeOf(value);
  if (Array.isArray(value)) {
    if (prototype !== Array.prototype || Reflect.ownKeys(value).some((key) =>
      typeof key === "symbol" || (key !== "length" &&
        (!/^(0|[1-9]\d*)$/.test(key) || Number(key) >= value.length)))) return false;
    ancestors.add(value);
    const valid = value.length === Object.keys(value).length &&
      value.every((entry) => isJsonSafeValue(entry, ancestors));
    ancestors.delete(value);
    return valid;
  }
  if (prototype !== Object.prototype && prototype !== null) return false;
  ancestors.add(value);
  const valid = Reflect.ownKeys(value).every((key) => {
    if (typeof key !== "string") return false;
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    return Boolean(descriptor?.enumerable && "value" in descriptor &&
      isJsonSafeValue(descriptor.value, ancestors));
  });
  ancestors.delete(value);
  return valid;
}
function isValidAutomaticSceneTriggerHistory(history, lastEventSequence) {
  if (!history || typeof history !== "object" || Array.isArray(history) ||
      !isJsonSafeValue(history)) {
    return false;
  }

  return Object.entries(history).every(([key, activation]) => {
    const separator = key.lastIndexOf(":");
    if (separator <= 0 || separator === key.length - 1 ||
        !activation || typeof activation !== "object" || Array.isArray(activation)) {
      return false;
    }
    const activationSequence = activation.lastActivatedEventSequence;
    const time = activation.lastActivatedAt;
    if (
      !Number.isSafeInteger(activation.activationCount) || activation.activationCount < 1 ||
      !Number.isSafeInteger(activationSequence) || activationSequence < 1 ||
      activationSequence > lastEventSequence ||
      !Array.isArray(activation.lastMatchedEventIds) ||
      activation.lastMatchedEventIds.length === 0 ||
      !time || typeof time !== "object" || Array.isArray(time) ||
      !Number.isSafeInteger(time.day) || time.day < 1 ||
      !Number.isInteger(time.periodIndex) || time.periodIndex < 0 || time.periodIndex >= 4
    ) {
      return false;
    }

    let previousSequence = 0;
    for (const eventId of activation.lastMatchedEventIds) {
      const match = typeof eventId === "string"
        ? /^domain_event_([1-9][0-9]*)$/.exec(eventId)
        : null;
      const sequence = match ? Number(match[1]) : null;
      if (!Number.isSafeInteger(sequence) || sequence <= previousSequence ||
          sequence >= activationSequence) {
        return false;
      }
      previousSequence = sequence;
    }
    return true;
  });
}

export class GameState {
  constructor() {
    this.domainEventReservations = [];
    this.state = {
      player: null,
      time: {
        day: 1,
        periodIndex: 0,
        periodName: "Morning",
        periodDurationMinutes: 0,
        minutesConsumed: 0,
        minutesRemaining: 0,
        date: {
          year: 1,
          season: "spring",
          dayOfSeason: 1,
        },
        weekdayIndex: 0,
        weekdayName: "Monday",
      },
      location: "location_apartment",
      money: 250,
      activity: {
        mainActivityId: null,
        isFinished: false,
        pendingSubActivityId: null,
      },
      activityPresence: null,
      scene: {
        sceneId: null,
        blockId: null,
        choices: [],
        variables: {},
        active: false,
        completed: false,
        source: null,
        stepCount: 0,
        lastCheckResult: null,
        media: null,
        mediaHidden: false,
        history: [],
        startedAt: null,
      },
      inventory: {},
      influences: {},
      nextInfluenceSequence: 1,
      relationships: {},
      relationshipBases: {},
      npcStates: {},
      relationshipStatuses: {},
      relationshipHistory: [],
      questProgress: {
        quests: {},
        unlockedQuestIds: [],
        lastProcessedEventSequence: 0,
        pendingTriggers: [],
      },
      nextDomainEventSequence: 1,
      domainEvents: [],
      storyFlags: {},
      gameVariables: {},
      sceneChoices: {},
      sceneVisits: {},
      autoSceneTriggerHistory: {},
      pendingAutoSceneTriggers: [],
      activeEffects: [],
      nextEffectSequence: 1,
    };
  }

  getSnapshot() {
    return structuredClone(this.state);
  }

  restoreSnapshot(snapshot) {
    const restoredState = structuredClone(snapshot);
    restoredState.domainEvents ??= [];
    restoredState.nextDomainEventSequence ??= 1;
    restoredState.autoSceneTriggerHistory ??= {};
    const previousState = this.state;
    const previousReservations = this.domainEventReservations;
    this.state = restoredState;
    this.domainEventReservations = [];
    try {
      this.getDomainEvents();
      const lastEventId = this.state.domainEvents.at(-1)?.eventId;
      const lastSequence = lastEventId ? Number(lastEventId.slice("domain_event_".length)) : 0;
      if (!Number.isSafeInteger(this.state.nextDomainEventSequence) ||
          this.state.nextDomainEventSequence <= lastSequence) {
        throw new Error("The stored domain event sequence is invalid.");
      }
      if (!isValidAutomaticSceneTriggerHistory(this.state.autoSceneTriggerHistory, lastSequence)) {
        throw new Error("The stored automatic scene trigger history is invalid.");
      }

      // Older saves predate the dedicated trigger-activation index. Rebuild
      // missing entries from their authoritative scene.started event records.
      const persistedEventIds = new Set(
        this.state.domainEvents.map((event) => event.eventId),
      );
      const legacyActivations = new Map();
      for (const event of this.state.domainEvents) {
        const source = event.payload?.source;
        if (event.type !== "scene.started" || source?.type !== "automatic") {
          continue;
        }
        if (
          typeof event.payload?.sceneId !== "string" || !event.payload.sceneId.trim() ||
          typeof source.triggerId !== "string" || !source.triggerId.trim() ||
          !Array.isArray(source.eventIds) ||
          source.eventIds.length === 0
        ) {
          throw new Error("An automatic scene activation event contains invalid trigger metadata.");
        }
        const activationSequence = Number(event.eventId.slice("domain_event_".length));
        let previousSequence = 0;
        const validMatchedEvents = source.eventIds.every((eventId) => {
          const match = typeof eventId === "string"
            ? /^domain_event_([1-9][0-9]*)$/.exec(eventId)
            : null;
          const sequence = match ? Number(match[1]) : null;
          if (!persistedEventIds.has(eventId) ||
              !Number.isSafeInteger(sequence) || sequence <= previousSequence ||
              sequence >= activationSequence) {
            return false;
          }
          previousSequence = sequence;
          return true;
        });
        const activationPeriod = event.time && Number.isSafeInteger(event.time.day) &&
          event.time.day >= 1 && Number.isInteger(event.time.periodIndex) &&
          event.time.periodIndex >= 0 && event.time.periodIndex < 4
          ? (event.time.day - 1) * 4 + event.time.periodIndex
          : null;
        if (!validMatchedEvents || activationPeriod === null ||
            !Number.isSafeInteger(activationPeriod)) {
          throw new Error("An automatic scene activation event contains invalid matched events or time data.");
        }

        const key = event.payload.sceneId + ":" + source.triggerId;
        const previous = legacyActivations.get(key);
        const activationCount = (previous?.activationCount ?? 0) + 1;
        if (!Number.isSafeInteger(activationCount)) continue;
        legacyActivations.set(key, {
          activationCount,
          lastActivatedEventSequence: activationSequence,
          lastMatchedEventIds: [...source.eventIds],
          lastActivatedAt: structuredClone(event.time),
        });
      }
      // The event timeline is authoritative. Rebuild the activation index
      // completely so stale or partially updated counters cannot survive a
      // save restore and incorrectly block (or allow) repeatable triggers.
      this.state.autoSceneTriggerHistory = Object.fromEntries(legacyActivations);
      if (!isValidAutomaticSceneTriggerHistory(this.state.autoSceneTriggerHistory, lastSequence)) {
        throw new Error("The migrated automatic scene trigger history is invalid.");
      }
    } catch (error) {
      this.state = previousState;
      this.domainEventReservations = previousReservations;
      throw error;
    }
  }

  createPlayer(player) {
    const hygiene = Number.isFinite(player.hygiene) ? player.hygiene : 70;
    const mood = Number.isFinite(player.mood) ? player.mood : 50;
    const attributes = structuredClone(player.attributes ?? {});
    const skills = structuredClone(player.skills ?? {});
    const {
      health: _health,
      maxHealth: _maxHealth,
      energy: _energy,
      maxEnergy: _maxEnergy,
      ...playerFields
    } = player;

    this.state.player = {
      ...playerFields,
      hygiene,
      mood,
      baseStats: { hygiene, mood },
      baseAttributes: structuredClone(attributes),
      attributes,
      baseSkills: structuredClone(skills),
      skills,
      appearance: structuredClone(
        player.appearance ?? {
          original: {
            body: "body_00",
            haircut: "haircut_03",
            outfit: "outfit_01",
          },
          temporary: null,
        },
      ),
    };
    this.state.location = "location_apartment";
  }

  updatePlayerAppearance(appearance) {
    if (
      !this.state.player ||
      !appearance ||
      typeof appearance !== "object" ||
      Array.isArray(appearance)
    ) {
      throw new Error("A player and valid appearance are required.");
    }

    this.state.player.appearance = structuredClone(appearance);
  }

  updateTime(timeSnapshot) {
    this.state.time = {
      day: timeSnapshot.day,
      periodIndex: timeSnapshot.periodIndex,
      periodName: timeSnapshot.periodName,
      periodDurationMinutes: timeSnapshot.periodDurationMinutes,
      minutesConsumed: timeSnapshot.minutesConsumed,
      minutesRemaining: timeSnapshot.minutesRemaining,
      date: { ...timeSnapshot.date },
      weekdayIndex: timeSnapshot.weekdayIndex,
      weekdayName: timeSnapshot.weekdayName,
    };
  }

  setLocation(locationId) {
    if (typeof locationId !== "string" || locationId.length === 0) {
      throw new Error("A valid location ID is required.");
    }

    this.state.location = locationId;
  }

  selectMainActivity(activityId) {
    if (this.state.activity.mainActivityId) {
      throw new Error("A main activity is already selected for this period.");
    }

    this.state.activity = {
      mainActivityId: activityId,
      isFinished: false,
      pendingSubActivityId: null,
    };
    this.state.activityPresence = null;
  }

  setActivityPresence(presence) {
    if (
      !presence ||
      typeof presence !== "object" ||
      presence.mainActivityId !== this.state.activity.mainActivityId
    ) {
      throw new Error("Activity presence must match the selected main activity.");
    }
    this.state.activityPresence = structuredClone(presence);
  }

  markActivityCompleted() {
    if (!this.state.activity.mainActivityId) {
      throw new Error("There is no main activity to complete.");
    }

    this.state.activity.isFinished = true;
  }

  resetPeriodActivity() {
    this.state.activity = {
      mainActivityId: null,
      isFinished: false,
      pendingSubActivityId: null,
    };
    this.state.activityPresence = null;
  }

  setPendingSubActivity(subActivityId) {
    if (!this.state.activity.mainActivityId) {
      throw new Error("A main activity is required before starting a sub-activity.");
    }

    this.state.activity.pendingSubActivityId = subActivityId;
  }

  clearPendingSubActivity() {
    this.state.activity.pendingSubActivityId = null;
  }

  updateScene(sceneState) {
    this.state.scene = structuredClone(sceneState);
  }

  recordAutomaticSceneTriggerActivation({
    sceneId,
    triggerId,
    eventId,
    matchedEventIds,
    time,
  }) {
    const eventMatch = typeof eventId === "string"
      ? /^domain_event_([1-9][0-9]*)$/.exec(eventId)
      : null;
    const eventSequence = eventMatch ? Number(eventMatch[1]) : null;
    const matchedSequences = Array.isArray(matchedEventIds)
      ? matchedEventIds.map((id) => {
        const match = typeof id === "string"
          ? /^domain_event_([1-9][0-9]*)$/.exec(id)
          : null;
        return match ? Number(match[1]) : null;
      })
      : null;
    const absolutePeriod = time && Number.isSafeInteger(time.day) && time.day >= 1 &&
      Number.isInteger(time.periodIndex) && time.periodIndex >= 0 && time.periodIndex < 4
      ? (time.day - 1) * 4 + time.periodIndex
      : null;
    if (
      typeof sceneId !== "string" || !sceneId.trim() ||
      typeof triggerId !== "string" || !triggerId.trim() ||
      !Number.isSafeInteger(eventSequence) || eventSequence < 1 ||
      !matchedSequences || matchedSequences.length === 0 ||
      matchedSequences.some((sequence, index) =>
        !Number.isSafeInteger(sequence) || sequence < 1 ||
        (index > 0 && sequence <= matchedSequences[index - 1]) ||
        sequence >= eventSequence
      ) ||
      absolutePeriod === null || !Number.isSafeInteger(absolutePeriod)
    ) {
      throw new Error("Automatic scene trigger activations require valid event and time data.");
    }

    this.state.autoSceneTriggerHistory ??= {};
    const key = sceneId + ":" + triggerId;
    const previousCount = this.state.autoSceneTriggerHistory[key]?.activationCount ?? 0;
    if (!Number.isSafeInteger(previousCount) || previousCount < 0 ||
        previousCount === Number.MAX_SAFE_INTEGER) {
      throw new Error("Automatic scene trigger activation history is invalid.");
    }
    this.state.autoSceneTriggerHistory[key] = {
      activationCount: previousCount + 1,
      lastActivatedEventSequence: eventSequence,
      lastMatchedEventIds: [...matchedEventIds],
      lastActivatedAt: structuredClone(time),
    };
  }

  updatePendingAutoSceneTriggers(triggers) {
    if (!Array.isArray(triggers)) {
      throw new Error("Pending automatic scene triggers must be stored as an array.");
    }
    this.state.pendingAutoSceneTriggers = structuredClone(triggers);
  }

  updateSceneVisits(sceneIds) {
    if (!Array.isArray(sceneIds) || sceneIds.some((id) => typeof id !== "string" || !id.trim())) {
      throw new Error("Scene visit records require valid scene IDs.");
    }
    this.state.sceneVisits ??= {};
    for (const sceneId of new Set(sceneIds)) {
      this.state.sceneVisits[sceneId] = (this.state.sceneVisits[sceneId] ?? 0) + 1;
    }
  }

  updateSceneChoice(sceneId, blockId, choiceId) {
    for (const [label, value] of [["scene", sceneId], ["block", blockId], ["choice", choiceId]]) {
      if (typeof value !== "string" || !value.trim()) {
        throw new Error("Scene choice records require valid " + label + " IDs.");
      }
    }
    this.state.sceneChoices ??= {};
    this.state.sceneChoices[sceneId] ??= {};
    this.state.sceneChoices[sceneId][blockId] = choiceId;
  }

  updateQuestProgress(questProgress) {
    if (
      !questProgress ||
      typeof questProgress !== "object" ||
      Array.isArray(questProgress)
    ) {
      throw new Error("Quest progress must be stored as an object.");
    }
    this.state.questProgress = structuredClone(questProgress);
  }

  nextDomainEventId() {
    if (!Number.isSafeInteger(this.state.nextDomainEventSequence) ||
        this.state.nextDomainEventSequence < 1 ||
        this.state.nextDomainEventSequence >= Number.MAX_SAFE_INTEGER) {
      throw new Error("The next domain event sequence is invalid or exhausted.");
    }
    const eventId = `domain_event_${this.state.nextDomainEventSequence}`;
    this.state.nextDomainEventSequence += 1;
    this.domainEventReservations.push(eventId);
    return eventId;
  }

  recordDomainEvent(event) {
    const expectedEventId = this.domainEventReservations[0];
    const expectedMatch = typeof expectedEventId === "string"
      ? /^domain_event_([1-9]\d*)$/.exec(expectedEventId)
      : null;
    const expectedSequence = expectedMatch ? Number(expectedMatch[1]) : NaN;
    const hasNextReservation =
      event?.eventId === expectedEventId &&
      Number.isSafeInteger(expectedSequence) &&
      expectedSequence >= 1 &&
      Number.isSafeInteger(this.state.nextDomainEventSequence) &&
      expectedSequence < this.state.nextDomainEventSequence;
    const reject = (message) => {
      // Rejecting the next reservation invalidates it and every later
      // reservation, so a failed event can never leave a permanent ID gap.
      if (hasNextReservation) {
        this.state.nextDomainEventSequence = expectedSequence;
        this.domainEventReservations = [];
      }
      throw new Error(message);
    };

    if (
      !event ||
      typeof event !== "object" ||
      Array.isArray(event) ||
      !hasNextReservation ||
      typeof event.type !== "string" ||
      !event.type.trim() ||
      !event.payload ||
      typeof event.payload !== "object" ||
      Array.isArray(event.payload) ||
      !event.time ||
      typeof event.time !== "object" ||
      Array.isArray(event.time) ||
      !Number.isInteger(event.time.day) ||
      event.time.day < 1 ||
      !Number.isInteger(event.time.periodIndex) ||
      event.time.periodIndex < 0 ||
      event.time.periodIndex >= 4 ||
      (event.time.minutesConsumed !== undefined &&
        (!Number.isInteger(event.time.minutesConsumed) || event.time.minutesConsumed < 0))
    ) {
      reject("A valid, newly sequenced domain event is required.");
    }

    let storedEvent;
    try {
      storedEvent = structuredClone(event);
      // The timeline is part of JSON-based save files. Require actual JSON
      // values instead of accepting JSON.stringify's silent data conversions
      // (for example undefined, non-finite numbers, Date, Map, or Set).
      if (!isJsonSafeValue(storedEvent)) {
        reject("Domain events must contain JSON-serializable data.");
      }
      JSON.stringify(storedEvent);
    } catch {
      reject("Domain events must contain JSON-serializable data.");
    }

    // The timeline is validated when a save is restored. Revalidating every
    // previous event here made appending N events quadratic; the checks above,
    // the sequence reservation and the chronological tail check below protect
    // each new append without rescanning the entire history.

    this.state.domainEvents ??= [];
    const previousEvent = this.state.domainEvents.at(-1);
    if (previousEvent) {
      const previousTime = [
        previousEvent.time.day,
        previousEvent.time.periodIndex,
        previousEvent.time.minutesConsumed ?? 0,
      ];
      const nextTime = [
        event.time.day,
        event.time.periodIndex,
        event.time.minutesConsumed ?? 0,
      ];
      for (let index = 0; index < previousTime.length; index += 1) {
        if (nextTime[index] !== previousTime[index]) {
          if (nextTime[index] < previousTime[index]) {
            reject("Domain events must be recorded in chronological order.");
          }
          break;
        }
      }
    }

    this.state.domainEvents.push(storedEvent);
    this.domainEventReservations.shift();
    return structuredClone(storedEvent);
  }

  getDomainEvents({
    type = null,
    afterSequence = 0,
    throughSequence = Infinity,
    fromTime = null,
    toTime = null,
  } = {}) {
    const isValidTimeFilter = (marker) =>
      marker === null ||
      (marker &&
        typeof marker === "object" &&
        !Array.isArray(marker) &&
        Number.isInteger(marker.day) &&
        marker.day >= 1 &&
        Number.isInteger(marker.periodIndex) &&
        marker.periodIndex >= 0 &&
        marker.periodIndex < 4 &&
        (marker.minutesConsumed === undefined ||
          (Number.isInteger(marker.minutesConsumed) && marker.minutesConsumed >= 0)));
    const compareTime = (left, right) => {
      const leftValues = [left.day, left.periodIndex, left.minutesConsumed ?? 0];
      const rightValues = [right.day, right.periodIndex, right.minutesConsumed ?? 0];
      for (let index = 0; index < leftValues.length; index += 1) {
        if (leftValues[index] !== rightValues[index]) {
          return leftValues[index] - rightValues[index];
        }
      }
      return 0;
    };

    if (
      (type !== null && (typeof type !== "string" || !type.trim())) ||
      !Number.isInteger(afterSequence) ||
      afterSequence < 0 ||
      !(throughSequence === Infinity ||
        (Number.isInteger(throughSequence) && throughSequence >= 1)) ||
      throughSequence <= afterSequence ||
      !isValidTimeFilter(fromTime) ||
      !isValidTimeFilter(toTime) ||
      (fromTime && toTime && compareTime(fromTime, toTime) > 0)
    ) {
      throw new Error("Domain event queries require valid type, sequence, and time filters.");
    }

    const events = this.state.domainEvents ?? [];
    if (
      !Array.isArray(events) ||
      !isJsonSafeValue(events) ||
      !Number.isSafeInteger(this.state.nextDomainEventSequence) ||
      this.state.nextDomainEventSequence < 1
    ) {
      throw new Error("The stored domain event timeline or sequence is invalid.");
    }

    const matches = [];
    let previousTime = null;
    let previousSequence = null;
    for (let index = 0; index < events.length; index += 1) {
      const event = events[index];
      const match =
        event && typeof event.eventId === "string"
          ? /^domain_event_([1-9]\d*)$/.exec(event.eventId)
          : null;
      const sequence = match ? Number(match[1]) : NaN;
      if (
        !Number.isSafeInteger(sequence) ||
        sequence >= this.state.nextDomainEventSequence ||
        (previousSequence === null ? sequence < 1 : sequence !== previousSequence + 1) ||
        typeof event.type !== "string" ||
        !event.type.trim() ||
        !event.payload ||
        typeof event.payload !== "object" ||
        Array.isArray(event.payload) ||
        !isJsonSafeValue(event) ||
        !event.time ||
        typeof event.time !== "object" ||
        Array.isArray(event.time) ||
        !Number.isInteger(event.time.day) ||
        event.time.day < 1 ||
        !Number.isInteger(event.time.periodIndex) ||
        event.time.periodIndex < 0 ||
        event.time.periodIndex >= 4 ||
        (event.time.minutesConsumed !== undefined &&
          (!Number.isInteger(event.time.minutesConsumed) ||
            event.time.minutesConsumed < 0)) ||
        (previousTime && compareTime(event.time, previousTime) < 0)
      ) {
        throw new Error("The stored domain event timeline contains an invalid event.");
      }
      previousTime = event.time;
      previousSequence = sequence;
      if (
        sequence > afterSequence &&
        sequence <= throughSequence &&
        (type === null || event.type === type) &&
        (!fromTime || compareTime(event.time, fromTime) >= 0) &&
        (!toTime || compareTime(event.time, toTime) <= 0)
      ) {
        matches.push(structuredClone(event));
      }
    }
    return matches;
  }

  updateNpcRuntimeStates(npcStates) {
    if (
      !npcStates ||
      typeof npcStates !== "object" ||
      Array.isArray(npcStates)
    ) {
      throw new Error("NPC runtime states must be stored as an object.");
    }
    this.state.npcStates = structuredClone(npcStates);
  }

  updateRelationshipStatuses(npcId, statuses, historyEntry) {
    if (
      typeof npcId !== "string" ||
      !Array.isArray(statuses) ||
      statuses.some((status) => typeof status !== "string")
    ) {
      throw new Error("Relationship statuses require an NPC ID and status list.");
    }
    this.state.relationshipStatuses[npcId] = [...statuses];
    if (historyEntry) {
      this.state.relationshipHistory.push(structuredClone(historyEntry));
    }
  }

  applyEffectState(effectState) {
    const nextMoney = effectState.money;
    if (!Number.isFinite(nextMoney) || nextMoney < 0) {
      throw new Error("Money cannot be negative or invalid.");
    }
    if (!Array.isArray(effectState.activeEffects)) {
      throw new Error("Active effects must be stored as an array.");
    }
    if (
      !effectState.influences ||
      typeof effectState.influences !== "object" ||
      Array.isArray(effectState.influences) ||
      !Number.isInteger(effectState.nextInfluenceSequence) ||
      effectState.nextInfluenceSequence < 1
    ) {
      throw new Error("Influences must be stored as an object with a valid sequence.");
    }
    if (
      !effectState.inventory ||
      typeof effectState.inventory !== "object" ||
      Array.isArray(effectState.inventory) ||
      Object.values(effectState.inventory).some(
        (count) => !Number.isInteger(count) || count < 0,
      )
    ) {
      throw new Error("Inventory counts must be non-negative whole numbers.");
    }
    for (const field of ["npcStates", "relationshipStatuses"]) {
      if (
        !effectState[field] ||
        typeof effectState[field] !== "object" ||
        Array.isArray(effectState[field])
      ) {
        throw new Error(`${field} must be stored as an object.`);
      }
    }
    if (!Array.isArray(effectState.relationshipHistory)) {
      throw new Error("Relationship history must be stored as an array.");
    }
    if (
      !Number.isInteger(effectState.nextEffectSequence) ||
      effectState.nextEffectSequence < 1
    ) {
      throw new Error("The next effect sequence must be a positive integer.");
    }

    if (effectState.player) {
      for (const field of ["mood", "hygiene"]) {
        if (!Number.isFinite(effectState.player[field])) {
          throw new Error(`Invalid effect-managed player value for ${field}.`);
        }
      }

      for (const field of [
        "baseAttributes",
        "attributes",
        "baseSkills",
        "skills",
        "baseStats",
      ]) {
        const values = effectState.player[field];
        if (
          !values ||
          typeof values !== "object" ||
          Array.isArray(values) ||
          Object.values(values).some((value) => !Number.isFinite(value))
        ) {
          throw new Error(`Invalid effect-managed player values for ${field}.`);
        }
      }
      if (
        !effectState.player.appearance ||
        typeof effectState.player.appearance !== "object" ||
        Array.isArray(effectState.player.appearance)
      ) {
        throw new Error("A valid player appearance profile is required.");
      }
    }

    for (const [key, value] of Object.entries(effectState.gameVariables)) {
      if (!Number.isFinite(value)) {
        throw new Error(`Game variable "${key}" must be numeric.`);
      }
    }
    for (const [flagId, value] of Object.entries(effectState.storyFlags)) {
      if (typeof value !== "boolean") {
        throw new Error(`Story flag "${flagId}" must be boolean.`);
      }
    }
    for (const field of ["relationshipBases", "relationships"]) {
      for (const [characterId, relationship] of Object.entries(
        effectState[field],
      )) {
        if (
          !relationship ||
          typeof relationship !== "object" ||
          Array.isArray(relationship) ||
          Object.values(relationship).some((value) => !Number.isFinite(value))
        ) {
          throw new Error(
            `Relationship values for "${characterId}" must be numeric.`,
          );
        }
      }
    }

    this.state.money = nextMoney;
    this.state.inventory = structuredClone(effectState.inventory);
    this.state.influences = structuredClone(effectState.influences);
    this.state.nextInfluenceSequence = effectState.nextInfluenceSequence;
    this.state.player = structuredClone(effectState.player);
    this.state.storyFlags = structuredClone(effectState.storyFlags);
    this.state.gameVariables = structuredClone(effectState.gameVariables);
    this.state.relationshipBases = structuredClone(
      effectState.relationshipBases,
    );
    this.state.relationships = structuredClone(effectState.relationships);
    this.state.npcStates = structuredClone(effectState.npcStates);
    this.state.relationshipStatuses = structuredClone(
      effectState.relationshipStatuses,
    );
    this.state.relationshipHistory = structuredClone(
      effectState.relationshipHistory,
    );
    this.state.activeEffects = structuredClone(effectState.activeEffects);
    this.state.nextEffectSequence = effectState.nextEffectSequence;
  }
}
