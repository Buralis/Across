function addDestination(edges, invalidDestinations, from, destination, ids, sceneId, explicit = true) {
  if (destination == null) return;
  if (!destination || typeof destination !== "object" || Array.isArray(destination)) {
    invalidDestinations.push({ from, destination, reason: "Destination must be an object." });
    return;
  }

  if (destination.sceneId && destination.sceneId !== sceneId) {
    return;
  }

  if (typeof destination.blockId !== "string" || !destination.blockId) {
    if (destination.sceneId === sceneId) {
      invalidDestinations.push({ from, destination, reason: "A destination in this scene needs a block ID." });
    }
    return;
  }

  if (!ids.has(destination.blockId)) {
    invalidDestinations.push({
      from,
      destination,
      reason: 'Unknown block "' + destination.blockId + '".',
    });
    return;
  }

  edges.push({ from, to: destination.blockId, explicit });
}

export function analyzeSceneFlow(blocks, startBlockId = "", sceneId = "") {
  const entries = Array.isArray(blocks) ? blocks : [];
  const ids = new Set();
  const duplicateIds = new Set();
  for (const block of entries) {
    if (!block?.id) continue;
    if (ids.has(block.id)) duplicateIds.add(block.id);
    ids.add(block.id);
  }

  const edges = [];
  const invalidDestinations = [];
  entries.forEach((block, index) => {
    if (!block?.id) return;
    if (block.type === "choice") {
      for (const choice of block.choices ?? []) {
        addDestination(edges, invalidDestinations, block.id, choice.destination, ids, sceneId);
      }
    } else if (block.type === "condition") {
      addDestination(edges, invalidDestinations, block.id, block.trueNext, ids, sceneId);
      addDestination(edges, invalidDestinations, block.id, block.falseNext, ids, sceneId);
    } else if (block.type === "check") {
      addDestination(edges, invalidDestinations, block.id, block.check?.successNext, ids, sceneId);
      addDestination(edges, invalidDestinations, block.id, block.check?.failureNext, ids, sceneId);
    } else if (block.type === "jump") {
      addDestination(edges, invalidDestinations, block.id, block.destination, ids, sceneId);
    } else if (block.type !== "end") {
      if (Object.hasOwn(block, "next")) {
        addDestination(edges, invalidDestinations, block.id, block.next, ids, sceneId);
      } else {
        const next = entries[index + 1];
        if (next?.id) edges.push({ from: block.id, to: next.id, explicit: false });
      }
    }
  });

  const outgoing = new Map();
  const incoming = new Map();
  const explicitIncoming = new Map();
  const invalidByBlock = new Set(invalidDestinations.map((entry) => entry.from));
  for (const edge of edges) {
    if (!outgoing.has(edge.from)) outgoing.set(edge.from, []);
    outgoing.get(edge.from).push(edge.to);
    incoming.set(edge.to, (incoming.get(edge.to) ?? 0) + 1);
    if (edge.explicit) {
      explicitIncoming.set(edge.to, [...(explicitIncoming.get(edge.to) ?? []), edge.from]);
    }
  }

  const start = startBlockId && ids.has(startBlockId) ? startBlockId : entries.find((block) => block?.id)?.id;
  const reachable = new Set();
  const pending = start ? [start] : [];
  while (pending.length) {
    const current = pending.pop();
    if (reachable.has(current)) continue;
    reachable.add(current);
    pending.push(...(outgoing.get(current) ?? []));
  }

  return {
    reachable,
    unreachable: entries.map((block) => block?.id).filter((id) => id && !reachable.has(id)),
    incoming,
    explicitIncoming,
    invalidDestinations,
    invalidByBlock,
    duplicateIds,
    edgeCount: edges.length,
  };
}
