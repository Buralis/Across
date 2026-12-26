function addEdge(edges, from, destination, explicit = true) {
  const blockId = destination?.blockId;
  if (typeof blockId === "string" && blockId) edges.push({ from, to: blockId, explicit });
}

export function analyzeSceneFlow(blocks, startBlockId = "") {
  const entries = Array.isArray(blocks) ? blocks : [];
  const ids = new Set(entries.map((block) => block.id).filter(Boolean));
  const edges = [];

  entries.forEach((block, index) => {
    if (!block?.id) return;
    if (block.type === "choice") {
      for (const choice of block.choices ?? []) addEdge(edges, block.id, choice.destination);
    } else if (block.type === "condition") {
      addEdge(edges, block.id, block.trueNext);
      addEdge(edges, block.id, block.falseNext);
    } else if (block.type === "check") {
      addEdge(edges, block.id, block.check?.successNext);
      addEdge(edges, block.id, block.check?.failureNext);
    } else if (block.type === "jump") {
      addEdge(edges, block.id, block.destination);
    } else if (block.type !== "end") {
      if (Object.hasOwn(block, "next")) {
        addEdge(edges, block.id, block.next);
      } else {
        const next = entries[index + 1];
        if (next?.id) edges.push({ from: block.id, to: next.id, explicit: false });
      }
    }
  });

  const outgoing = new Map();
  const incoming = new Map();
  const explicitIncoming = new Map();
  for (const edge of edges) {
    if (!ids.has(edge.to)) continue;
    if (!outgoing.has(edge.from)) outgoing.set(edge.from, []);
    outgoing.get(edge.from).push(edge.to);
    incoming.set(edge.to, (incoming.get(edge.to) ?? 0) + 1);
    if (edge.explicit) {
      explicitIncoming.set(edge.to, [...(explicitIncoming.get(edge.to) ?? []), edge.from]);
    }
  }

  const start = startBlockId && ids.has(startBlockId) ? startBlockId : entries[0]?.id;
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
    unreachable: entries.map((block) => block.id).filter((id) => id && !reachable.has(id)),
    incoming,
    explicitIncoming,
    edgeCount: edges.length,
  };
}
