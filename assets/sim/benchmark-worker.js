import { benchmark } from "./benchmark.js";

self.onmessage = ({ data: { graph, model, scenario, roster } }) => {
  try {
    const result = benchmark(graph, model, scenario, roster, undefined, (completed, trials) => {
      self.postMessage({ completed, trials });
    });
    self.postMessage({ result });
  } catch (error) {
    self.postMessage({ error: error.message });
  }
};
