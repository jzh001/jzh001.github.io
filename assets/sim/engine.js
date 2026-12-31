import { incidentSchedule, randomFrom } from "./incidents.js";

const AGENT_COLORS = ["#63dfbd", "#f3c177", "#b9aaf9", "#78b9ff", "#f497aa", "#a8d779"];
const PRESETS = [[80, 10, 10], [10, 80, 10], [10, 10, 80], [50, 35, 15], [25, 30, 45], [34, 33, 33]];
const HOLD_THRESHOLD = 0.06;

export const MAX_AGENTS = AGENT_COLORS.length;
export const PLAYER = { id: 0, name: "You", color: "#e8f5fa" };

export function graphFromCity(city) {
  const neighbors = city.resources.map(() => []);
  city.services.forEach((service, index) => {
    service.requires.forEach((resource) => neighbors[resource].push(index));
  });
  const commissioning = city.services.map(() => null);
  for (const [index, threshold, bonus] of city.commissioning.services) {
    commissioning[index] = { threshold, bonus };
  }
  return { ...city, neighbors, stages: commissioning };
}

function productionValue(graph, stage, level) {
  const gradual = level - 0.115 * level * level;
  if (!stage) return gradual;
  const { sharpness, partialBenefit } = graph.commissioning;
  const switchOn = (units) => 1 / (1 + Math.exp(-sharpness * (units - stage.threshold + 0.5)));
  return partialBenefit * gradual + stage.bonus * (switchOn(level) - switchOn(0));
}

function conditions(graph, incident, mode) {
  const capacity = graph.resources.map((resource) => resource.capacity);
  const limits = graph.services.map((service) => service.limit);
  const impact = graph.services.map((service) => [...service.impact]);
  for (const [index, amount] of incident?.supply ?? []) capacity[index] += amount;
  for (const [index, extra, multiplier] of incident?.demand ?? []) {
    limits[index] += extra;
    impact[index] = impact[index].map((value) => value * multiplier);
  }
  const stages = mode === "staged" ? graph.stages : graph.services.map(() => null);
  const maximum = graph.objectives.map((_, objective) => impact.reduce(
    (total, values, index) => total + values[objective] * productionValue(graph, stages[index], limits[index]), 0));
  return { capacity, limits, impact, maximum, stages };
}

export function preferencesOf(weights) {
  const total = weights.reduce((sum, value) => sum + value, 0);
  return total ? weights.map((weight) => weight / total) : weights.map(() => 1 / weights.length);
}

export function changePriority(weights, index, value) {
  const updated = [...weights];
  const [first, second] = weights.map((_, position) => position).filter((position) => position !== index);
  const remaining = 100 - value;
  const previous = weights[first] + weights[second];
  updated[index] = value;
  updated[first] = Math.round(remaining * (previous ? weights[first] / previous : 0.5));
  updated[second] = remaining - updated[first];
  return updated;
}

export function coverage(game) {
  const result = game.graph.objectives.map(() => 0);
  const { impact, maximum, stages } = game.conditions;
  impact.forEach((values, index) => {
    const production = productionValue(game.graph, stages[index], game.bundles[index].length);
    values.forEach((value, objective) => {
      result[objective] += 100 * value * production / maximum[objective];
    });
  });
  return result;
}

export function commissionedServices(game) {
  return game.conditions.stages.reduce((total, stage, index) =>
    total + Number(Boolean(stage && game.bundles[index].length >= stage.threshold)), 0);
}

export function createGame(graph, count = 3, { seed = 1, shocks = false, mode = "smooth" } = {}) {
  const start = conditions(graph, null, mode);
  const game = {
    graph,
    scenario: { seed: seed >>> 0, shocks, mode },
    schedule: incidentSchedule(graph, { seed, shocks }),
    incident: null,
    conditions: start,
    random: randomFrom(seed ^ 0x8767dceb),
    round: 0,
    nextId: 1,
    nextBundle: 1,
    agents: [],
    free: [...start.capacity],
    bundles: graph.services.map(() => []),
    events: [],
    history: [[0, 0, 0]],
    incidentImpacts: [],
    transfers: 0,
    crossAgentTransfers: 0,
  };
  const size = Math.min(MAX_AGENTS, Math.max(1, count));
  for (let index = 0; index < size; index += 1) addAgent(game);
  return game;
}

export function addAgent(game) {
  const slot = AGENT_COLORS.findIndex((color) => !game.agents.some((agent) => agent.color === color));
  if (slot < 0) return;
  const id = game.nextId++;
  game.agents.push({
    id, name: `Agent ${id}`, color: AGENT_COLORS[slot], weights: [...PRESETS[slot]], last: "Ready",
  });
}

export function removeAgent(game, id) {
  if (game.agents.length > 1) game.agents = game.agents.filter((agent) => agent.id !== id);
}

export function resetGame(game, scenario = game.scenario) {
  const reset = createGame(game.graph, game.agents.length, scenario);
  reset.agents = game.agents.map((agent) => ({ ...agent, weights: [...agent.weights], last: "Ready" }));
  reset.nextId = game.nextId;
  return reset;
}

export function canAct(game, from, to) {
  const { services } = game.graph;
  if (!Number.isInteger(from) || !Number.isInteger(to)) return false;
  if (from === to || from < -1 || to < -1 || from >= services.length || to >= services.length) return false;
  if (from >= 0 && game.bundles[from].length === 0) return false;
  if (to < 0) return true;
  if (game.bundles[to].length >= game.conditions.limits[to]) return false;
  return services[to].requires.every((resource) =>
    game.free[resource] > 0 || (from >= 0 && services[from].requires.includes(resource)));
}

export function applyAction(game, from, to, actor) {
  if (!canAct(game, from, to)) return false;

  const { services } = game.graph;
  let released;
  if (from >= 0) {
    released = game.bundles[from].pop();
    services[from].requires.forEach((resource) => game.free[resource]++);
  }
  if (to >= 0) {
    game.bundles[to].push({ id: actor.id, name: actor.name, color: actor.color, serial: game.nextBundle++ });
    services[to].requires.forEach((resource) => game.free[resource]--);
  }

  let text;
  if (from >= 0 && to >= 0) {
    game.transfers++;
    const displaced = released.id > 0 && actor.id > 0 && released.id !== actor.id;
    if (displaced) game.crossAgentTransfers++;
    text = `Moved ${displaced ? `${released.name}’s` : "a"} bundle from ${services[from].name} to ${services[to].name}.`;
  } else if (to >= 0) {
    text = `Dispatched a bundle to ${services[to].name}.`;
  } else {
    text = `Released a bundle from ${services[from].name}.`;
  }

  if (actor.id) actor.last = text;
  recordEvent(game, { name: actor.name, color: actor.color, text, from, to });
  if (actor.id === PLAYER.id) game.history[game.round] = coverage(game);
  return true;
}

function recordEvent(game, event) {
  game.events.unshift({ round: game.round, from: -1, to: -1, ...event });
  game.events.length = Math.min(game.events.length, 80);
}

function updateIncident(game) {
  const incident = game.schedule.find(({ starts, ends }) => starts <= game.round && game.round < ends) ?? null;
  if (incident === game.incident) return;
  const before = incident ? coverage(game) : null;

  if (game.incident) {
    recordEvent(game, { name: "Incident cleared", color: "#a6bac7", text: `${game.incident.name} has ended.`, incident: true });
  }
  game.incident = incident;
  game.conditions = conditions(game.graph, incident, game.scenario.mode);
  const { services } = game.graph;
  game.free = [...game.conditions.capacity];
  services.forEach(({ requires }, index) => {
    requires.forEach((resource) => { game.free[resource] -= game.bundles[index].length; });
  });

  let recalled = 0;
  const recall = (index) => {
    game.bundles[index].pop();
    services[index].requires.forEach((resource) => game.free[resource]++);
    recalled++;
  };
  game.bundles.forEach((bundles, index) => {
    while (bundles.length > game.conditions.limits[index]) recall(index);
  });

  while (game.free.some((stock) => stock < 0)) {
    let newest = -1;
    let from = -1;
    services.forEach(({ requires }, index) => {
      const latest = game.bundles[index].at(-1);
      if (latest && latest.serial > newest && requires.some((resource) => game.free[resource] < 0)) {
        newest = latest.serial;
        from = index;
      }
    });
    recall(from);
  }
  if (incident) {
    game.incidentImpacts.push({ id: incident.id, round: game.round, before, after: coverage(game), recalled });
    recordEvent(game, { name: incident.name, color: "#ffc489", text: incident.description, incident: true });
  }
  if (recalled) {
    const text = `${recalled} ${recalled === 1 ? "bundle paused" : "bundles paused"} to match current supply and demand.`;
    recordEvent(game, { name: "City", color: "#ffc489", text, incident: true });
  }
}

function dense(input, weights, bias, relu = true) {
  return weights.map((row, index) => {
    let value = bias[index];
    for (let column = 0; column < input.length; column++) value += row[column] * input[column];
    return relu ? Math.max(value, 0) : value;
  });
}

function neighborMean(nodes, indices) {
  const mean = Array(nodes[0].length).fill(0);
  for (const index of indices) {
    for (let column = 0; column < mean.length; column++) mean[column] += nodes[index][column];
  }
  return mean.map((value) => value / indices.length);
}

export function policyScores(game, normalizedPreferences, model) {
  const { graph } = game;
  const { capacity, limits, impact, stages } = game.conditions;
  const weights = model.weights;
  const layer = (input, name, relu) => dense(input, weights[`${name}.weight`], weights[`${name}.bias`], relu);

  const demand = graph.services.map(({ requires }, index) => {
    const stage = stages[index];
    const freeBundles = Math.min(limits[index], ...requires.map((resource) => game.free[resource]));
    return layer([game.bundles[index].length / limits[index], limits[index] / 4,
      ...impact[index].map((value) => value / 10), ...normalizedPreferences,
      (stage?.threshold ?? 0) / 4, (stage?.bonus ?? 0) / 6, freeBundles / 4], "demand");
  });
  const resource = capacity.map((amount, index) =>
    layer([amount / 12, game.free[index] / amount, ...neighborMean(demand, graph.neighbors[index])], "resource"));
  return graph.services.map(({ requires }, index) => {
    const hidden = layer([...demand[index], ...neighborMean(resource, requires)], "update");
    return layer(hidden, "action", false);
  });
}

function greedyScores(game, preferences) {
  const { impact, maximum, stages } = game.conditions;
  return game.bundles.map((bundles, index) => {
    const level = bundles.length;
    const value = impact[index].reduce((sum, points, goal) => sum + 100 * points * preferences[goal] / maximum[goal], 0);
    const production = (units) => productionValue(game.graph, stages[index], units);
    const gain = production(level + 1) - production(level);
    const loss = production(level) - production(Math.max(0, level - 1));
    return [gain * value, loss * value];
  });
}

function candidates(game, direct, accept) {
  direct.forEach((possible, to) => {
    if (possible) accept(-1, to);
  });
  game.bundles.forEach((bundles, from) => {
    if (!bundles.length) return;
    direct.forEach((possible, to) => {
      if (!possible && canAct(game, from, to)) accept(from, to);
    });
  });
}

export function chooseAction(game, scores) {
  let best = null;
  let value = HOLD_THRESHOLD;

  // Evaluate direct dispatches first so an equal score never triggers a transfer.
  candidates(game, scores.map((_, to) => canAct(game, -1, to)), (from, to) => {
    const cost = from < 0 ? 0 : scores[from][1] + game.graph.switchCost;
    const score = scores[to][0] - cost;
    if (score > value) {
      best = [from, to];
      value = score;
    }
  });
  return best;
}

function actionFor(game, agent, model, policy) {
  if (policy === "random") {
    const moves = [];
    candidates(game, game.bundles.map((_, to) => canAct(game, -1, to)), (from, to) => moves.push([from, to]));
    return moves[Math.floor(game.random() * moves.length)] ?? null;
  }
  const preferences = preferencesOf(agent.weights);
  return chooseAction(game, policy === "greedy" ? greedyScores(game, preferences) : policyScores(game, preferences, model));
}

export function advanceRound(game, model, policy = "gnn") {
  if (game.round >= game.graph.rounds) return false;

  const offset = game.round % game.agents.length;
  game.round++;
  updateIncident(game);
  let moved = false;
  for (let index = 0; index < game.agents.length; index++) {
    const agent = game.agents[(offset + index) % game.agents.length];
    const action = actionFor(game, agent, model, policy);
    if (action) moved = applyAction(game, ...action, agent) || moved;
    else agent.last = "Held position.";
  }
  if (!moved) {
    recordEvent(game, { name: "City", color: "#9fb4c7",
      text: "All agents held position. Adjust their priorities to change the allocation." });
  }
  game.history[game.round] = coverage(game);
  return true;
}
