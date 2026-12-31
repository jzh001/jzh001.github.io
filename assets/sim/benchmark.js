import { advanceRound, commissionedServices, createGame, preferencesOf } from "./engine.js";

export const BENCHMARK_TRIALS = 16;
export const POLICIES = [
  { id: "gnn", name: "Trained GNN", color: "#63dfbd" },
  { id: "greedy", name: "Greedy", color: "#f3c177" },
  { id: "random", name: "Random", color: "#b9aaf9" },
];

export function benchmark(graph, model, scenario, roster, trials = BENCHMARK_TRIALS, progress = () => {}) {
  const weights = graph.objectives.map(() => 0);
  roster.forEach((agent) => preferencesOf(agent.weights).forEach((value, index) => {
    weights[index] += value / roster.length;
  }));
  const summaries = POLICIES.map((policy) => ({
    ...policy, final: weights.map(() => 0), mean: 0, goal: 0, commissioned: 0,
    series: Array(graph.rounds + 1).fill(0), trialScores: [],
  }));

  for (let trial = 0; trial < trials; trial++) {
    const seed = (scenario.seed + trial) >>> 0;
    for (const result of summaries) {
      const game = createGame(graph, roster.length, { ...scenario, seed });
      game.agents.forEach((agent, index) => { agent.weights = [...roster[index].weights]; });
      while (advanceRound(game, model, result.id)) {}

      const utility = game.history.map((scores) => scores.reduce((sum, value, index) => sum + value * weights[index], 0));
      const mean = utility.slice(1).reduce((sum, value) => sum + value, 0) / graph.rounds;
      utility.forEach((value, index) => { result.series[index] += value / trials; });
      result.mean += mean / trials;
      result.trialScores.push(mean);
      const final = game.history.at(-1);
      final.forEach((value, index) => { result.final[index] += value / trials; });
      result.commissioned += commissionedServices(game) / trials;
      if (final.every((value) => value >= graph.coverageGoal)) result.goal++;
    }
    progress(trial + 1, trials);
  }

  const [gnn, ...baselines] = summaries;
  const comparisons = baselines.map(({ id, name, trialScores }) => {
    const margins = trialScores.map((score, index) => gnn.trialScores[index] - score);
    return {
      id, name, difference: margins.reduce((sum, margin) => sum + margin, 0) / trials,
      wins: margins.filter((margin) => margin > 0.05).length,
      ties: margins.filter((margin) => Math.abs(margin) <= 0.05).length,
    };
  });
  return { summaries, comparisons, trials };
}
