import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { test } from "node:test";
import {
  MAX_AGENTS, PLAYER, addAgent, advanceRound, applyAction, canAct, changePriority, commissionedServices, coverage,
  createGame, graphFromCity, policyScores, preferencesOf, removeAgent, resetGame,
} from "../assets/sim/engine.js";
import { benchmark } from "../assets/sim/benchmark.js";

const load = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url)));
const graph = graphFromCity(load("../assets/sim/city.json"));
const model = load("../assets/sim/policy.json");
const parity = load("./graphalloc-parity.json");
const holdModel = structuredClone(model);
holdModel.weights["action.weight"].forEach((row) => row.fill(0));
holdModel.weights["action.bias"].fill(0);

function verifyResources(game) {
  const counts = graph.resources.map(() => 0);
  for (const [index, bundles] of game.bundles.entries()) {
    const service = graph.services[index];
    assert.ok(bundles.length <= game.conditions.limits[index]);
    for (const resource of service.requires) counts[resource] += bundles.length;
  }
  for (const [index, capacity] of game.conditions.capacity.entries()) {
    assert.ok(game.free[index] >= 0);
    assert.equal(game.free[index] + counts[index], capacity);
  }
}

test("browser logits match PyTorch with and without an active incident", () => {
  for (const fixture of parity) {
    const game = createGame(graph, 3, { mode: fixture.mode });
    fixture.levels.forEach((level, index) => {
      for (let unit = 0; unit < level; unit++) assert.ok(applyAction(game, -1, index, PLAYER));
    });
    if (fixture.incident) {
      const event = graph.incidents.find(({ id }) => id === fixture.incident);
      game.schedule = [{ ...event, starts: 1, ends: 6 }];
      advanceRound(game, holdModel);
      verifyResources(game);
    }
    const predicted = policyScores(game, fixture.preferences, model);
    predicted.forEach((row, service) => row.forEach((score, action) => {
      assert.ok(Math.abs(score - fixture.scores[service][action]) < 0.001);
    }));
  }
  assert.equal(model.metadata.parameters, 2162);
  assert.ok(model.metadata.incidentSamples > 0);
  assert.ok(model.metadata.stagedSamples > 0);
  assert.ok(statSync(new URL("../assets/sim/policy.json", import.meta.url)).size < 24_000);
});

test("one checkpoint produces distinct preference-aligned rollouts", () => {
  const priorities = [[90, 5, 5], [5, 90, 5], [5, 5, 90]];
  const outcomes = priorities.map((weights) => {
    const game = createGame(graph, 1);
    game.agents[0].weights = weights;
    for (let round = 0; round < graph.rounds; round++) advanceRound(game, model);
    return coverage(game);
  });
  for (const [objective, outcome] of outcomes.entries()) {
    assert.ok(outcome[objective] >= Math.max(...outcomes.filter((_, i) => i !== objective)
      .map((other) => other[objective])) + 2);
  }
});

test("the recovery target is reachable in a single-agent run", () => {
  const game = createGame(graph, 1, { mode: "staged" });
  game.agents[0].weights = [0, 50, 50];
  while (advanceRound(game, model)) {}
  assert.ok(coverage(game).every((score) => score >= graph.coverageGoal));
  assert.equal(commissionedServices(game), 3);
});

test("shared rollouts conserve resources, record exchanges, and honor live edits", () => {
  const game = createGame(graph);
  for (let round = 0; round < 8; round++) {
    assert.ok(advanceRound(game, model));
    verifyResources(game);
  }

  const prior = game.agents[0];
  const previousScores = policyScores(game, preferencesOf(prior.weights), model);
  prior.weights = changePriority(prior.weights, 2, 98);
  const updatedScores = policyScores(game, preferencesOf(prior.weights), model);
  assert.notDeepEqual(updatedScores, previousScores);

  const boardBefore = structuredClone(game.bundles);
  const retired = game.agents[1].id;
  removeAgent(game, retired);
  for (let index = 0; index < MAX_AGENTS; index++) addAgent(game);
  assert.deepEqual(game.bundles, boardBefore);
  assert.equal(game.agents.length, MAX_AGENTS);
  assert.ok(game.agents.every(({ id }) => id !== retired));

  while (advanceRound(game, model)) verifyResources(game);
  assert.equal(game.round, graph.rounds);
  assert.equal(game.history.length, graph.rounds + 1);
  assert.ok(game.crossAgentTransfers > 0);
  assert.equal(advanceRound(game, model), false);

  const reset = resetGame(game);
  assert.equal(reset.round, 0);
  assert.deepEqual(reset.agents[0].weights, [2, 0, 98]);
  assert.deepEqual(reset.free, graph.resources.map(({ capacity }) => capacity));
});

test("manual dispatches, releases, and transfers are atomic", () => {
  const game = createGame(graph, 1);
  assert.equal(applyAction(game, 0, 1, PLAYER), false);
  assert.deepEqual(preferencesOf([0, 0, 0]), [1 / 3, 1 / 3, 1 / 3]);
  assert.equal(canAct(game, -1, 0), true);
  assert.ok(applyAction(game, -1, 0, PLAYER));
  assert.ok(applyAction(game, 0, 1, game.agents[0]));
  assert.equal(game.transfers, 1);
  verifyResources(game);
  assert.ok(applyAction(game, 1, -1, PLAYER));
  assert.deepEqual(game.free, graph.resources.map(({ capacity }) => capacity));
});

test("a supply cut recalls recent bundles and restores capacity when the incident clears", () => {
  const game = createGame(graph);
  const event = graph.incidents.find(({ id }) => id === "power");
  game.schedule = [{ ...event, starts: 1, ends: 2 }];
  for (const service of [0, 0, 2, 2, 3, 4, 8, 11]) assert.ok(applyAction(game, -1, service, PLAYER));
  assert.equal(game.free[0], 0);
  assert.ok(advanceRound(game, holdModel));
  assert.equal(game.incident.id, "power");
  assert.equal(game.conditions.capacity[0], 3);
  assert.equal(game.conditions.capacity[4], 4);
  assert.equal(game.bundles[0].length, 2);
  assert.deepEqual([4, 8, 11].map((service) => game.bundles[service].length), [0, 0, 0]);
  const impact = game.incidentImpacts[0];
  assert.equal(impact.recalled, 5);
  assert.ok(impact.after[0] < impact.before[0]);
  assert.deepEqual(impact.after, game.history[1]);
  verifyResources(game);
  assert.ok(advanceRound(game, holdModel));
  assert.equal(game.incident, null);
  assert.equal(game.free[0], 5);
  assert.equal(game.incidentImpacts.length, 1);
  verifyResources(game);
});

test("every seeded incident schedule includes a major supply crisis after buildup", () => {
  for (let seed = 0; seed < 24; seed++) {
    const game = createGame(graph, 3, { seed, shocks: true, mode: "staged" });
    const [opening, crisis, relief] = game.schedule;
    assert.deepEqual(game.schedule.map(({ phase }) => phase), ["opening", "crisis", "relief"]);
    assert.ok(crisis.starts >= 10 && crisis.starts <= 12);
    assert.equal(crisis.ends - crisis.starts, 7);
    assert.ok(crisis.supply.some(([index, delta]) => -delta >= graph.resources[index].capacity / 2));
    assert.ok(opening.ends <= crisis.starts && crisis.ends <= relief.starts);
  }
});

test("a demand-only surge raises service limits and changes the coverage denominator", () => {
  const game = createGame(graph);
  const event = graph.incidents.find(({ id }) => id === "evacuation");
  game.schedule = [{ ...event, starts: 1, ends: 2 }];
  assert.ok(applyAction(game, -1, 9, PLAYER));
  const before = coverage(game);
  advanceRound(game, holdModel);
  assert.equal(game.conditions.limits[1], 4);
  assert.ok(coverage(game).every((value, index) => value < before[index]));
  advanceRound(game, holdModel);
  assert.deepEqual(coverage(game), before);
  verifyResources(game);
});

test("paired comparisons are deterministic and do not mutate a live incident rollout", () => {
  const scenario = { seed: 41, shocks: true };
  const game = createGame(graph, 3, scenario);
  for (let index = 0; index < 6; index++) advanceRound(game, model);
  const before = JSON.stringify(game);
  const report = benchmark(graph, model, scenario, game.agents);
  assert.deepEqual(report, benchmark(graph, model, scenario, game.agents));
  assert.equal(JSON.stringify(game), before);
  assert.deepEqual(resetGame(game).schedule, game.schedule);
  assert.notDeepEqual(resetGame(game, { ...scenario, seed: 42 }).schedule, game.schedule);
  assert.equal(report.trials, 16);
  assert.equal(report.summaries[0].series.length, graph.rounds + 1);
  assert.ok(report.comparisons.find(({ id }) => id === "random").difference > 0);
});

test("a threshold payoff requires three bundles and exposes greedy's local optimum", () => {
  const staged = createGame(graph, 3, { mode: "staged" });
  const hospital = graph.services.findIndex(({ name }) => name === "Harbor Hospital");
  applyAction(staged, -1, hospital, PLAYER);
  applyAction(staged, -1, hospital, PLAYER);
  const before = coverage(staged)[0];
  assert.equal(commissionedServices(staged), 0);
  applyAction(staged, -1, hospital, PLAYER);
  assert.equal(commissionedServices(staged), 1);
  assert.ok(coverage(staged)[0] > before + 10);
  for (const seed of [41, 201]) {
    const result = benchmark(graph, model, { seed, mode: "staged", shocks: true }, staged.agents);
    const [gnn, greedy] = result.summaries;
    assert.ok(gnn.mean > greedy.mean + 10);
    assert.ok(gnn.commissioned > greedy.commissioned + 2);
  }
});
