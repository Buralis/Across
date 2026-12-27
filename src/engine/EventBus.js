export class EventBus {
  constructor() {
    this.listeners = new Map();
  }

  subscribe(eventName, listener) {
    if (typeof eventName !== "string" || eventName.length === 0) {
      throw new Error("An event name is required.");
    }
    if (typeof listener !== "function") {
      throw new Error("An event listener must be a function.");
    }

    if (!this.listeners.has(eventName)) {
      this.listeners.set(eventName, new Set());
    }

    const eventListeners = this.listeners.get(eventName);
    eventListeners.add(listener);

    return () => eventListeners.delete(listener);
  }

  unsubscribe(eventName, listener) {
    const eventListeners = this.listeners.get(eventName);
    if (eventListeners) {
      eventListeners.delete(listener);
    }
  }

  emit(eventName, payload = undefined) {
    const eventListeners = this.listeners.get(eventName);
    if (!eventListeners) {
      return;
    }

    for (const listener of [...eventListeners]) {
      listener(payload);
    }
  }

  emitSafely(eventName, payload = undefined, { clonePayload = false } = {}) {
    const eventListeners = this.listeners.get(eventName);
    if (!eventListeners) return [];

    const errors = [];
    for (const listener of [...eventListeners]) {
      try {
        listener(clonePayload ? structuredClone(payload) : payload);
      } catch (error) {
        errors.push(error);
      }
    }
    return errors;
  }

  clear() {
    this.listeners.clear();
  }
}
