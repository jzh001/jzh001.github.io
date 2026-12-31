export function randomFrom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = Math.imul(state ^ (state >>> 15), state | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

export function incidentSchedule(graph, { seed, shocks }) {
  if (!shocks) return [];
  const random = randomFrom(seed);
  return graph.incidentWindows.map(({ phase, start, jitter }) => {
    const available = graph.incidents.filter((incident) => incident.phase === phase);
    const incident = available[Math.floor(random() * available.length)];
    const starts = start + Math.floor(random() * (jitter + 1));
    return { ...incident, starts, ends: starts + incident.duration };
  });
}
