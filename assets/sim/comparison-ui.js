const $ = (id) => document.getElementById(id);
const number = (value) => value.toFixed(1);

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  node.textContent = text;
  return node;
}

function drawChart(summaries, rounds, crisis) {
  const top = Math.max(20, Math.ceil(Math.max(...summaries.flatMap(({ series }) => series)) / 20) * 20);
  const x = (round) => 46 + 510 * round / rounds;
  const y = (score) => 141 - 129 * score / top;
  const axes = [0, top / 2, top].map((value) => `
    <path d="M46 ${y(value)}H556" stroke="#345265"/>
    <text x="40" y="${y(value) + 4}" text-anchor="end">${value}%</text>`).join("");
  const lines = summaries.map(({ series, color }) => {
    const points = series.map((value, round) => `${x(round)},${y(value)}`).join(" ");
    return `<polyline points="${points}" fill="none" stroke="${color}" stroke-width="2.5" stroke-linejoin="round"/>`;
  }).join("");
  const band = crisis
    ? `<rect x="${x(crisis.start)}" y="12" width="${x(crisis.start + crisis.jitter + 1) - x(crisis.start)}" height="129" fill="#ffb68f" opacity=".12"/>`
    : "";
  $("comparison-chart").innerHTML = `
    <g fill="#a6bac7" font-family="system-ui, sans-serif" font-size="11">
      ${band}${axes}<text x="46" y="161">0</text><text x="556" y="161" text-anchor="end">Round ${rounds}</text>
    </g>${lines}`;
}

function showResults(result, graph, scenario) {
  const staged = scenario.mode === "staged";
  const crisis = scenario.shocks ? graph.incidentWindows.find(({ phase }) => phase === "crisis") : null;
  const count = graph.stages.filter(Boolean).length;
  const cards = result.summaries.map(({ name, color, mean, final, goal, commissioned }) => {
    const card = element("article", "comparison-card", "");
    card.style.setProperty("--policy", color);
    const scores = final.map((value, index) => `${graph.objectives[index].name} ${number(value)}%`).join(" · ");
    card.append(
      element("h3", "", name),
      element("strong", "comparison-score", `${number(mean)}%`),
      element("p", "comparison-final", `Final: ${scores}`),
      element("span", "comparison-goal", staged
        ? `${number(commissioned)}/${count} staged services online at finish`
        : `Goal met in ${goal}/${result.trials}`),
    );
    return card;
  });
  $("comparison-cards").replaceChildren(...cards);
  drawChart(result.summaries, graph.rounds, crisis);
  $("comparison-detail").textContent = result.comparisons.map(({ name, difference, wins, ties }) =>
    `GNN vs. ${name}: ${difference >= 0 ? "+" : ""}${number(difference)} percentage points, ${wins}/${result.trials} wins${ties ? ` and ${ties} ${ties === 1 ? "tie" : "ties"}` : ""}.`).join(" ")
    + (crisis ? ` Shaded rounds ${crisis.start}–${crisis.start + crisis.jitter} mark when the major shock can start.` : "");
  $("comparison-results").hidden = false;
}

function runWorker(data, update) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL("benchmark-worker.js", import.meta.url), { type: "module" });
    worker.onmessage = ({ data: message }) => {
      if (message.result || message.error) {
        worker.terminate();
        if (message.error) reject(new Error(message.error));
        else resolve(message.result);
      } else {
        update(message.completed, message.trials);
      }
    };
    worker.onerror = (event) => {
      worker.terminate();
      reject(new Error(event.message || "Comparison worker stopped"));
    };
    worker.postMessage(data);
  });
}

export function setupComparison(currentGame, model) {
  const button = $("run-comparison");
  const status = $("comparison-status");
  let last = null;
  let running = false;
  const signature = (game) => JSON.stringify([game.scenario, game.agents.map(({ weights }) => weights)]);

  function notifyChange() {
    if (last && !running && last.signature !== signature(currentGame())) {
      status.textContent = "Settings changed. Run again to compare the current team.";
    } else if (last && !running) {
      status.textContent = last.message;
    }
  }

  button.disabled = false;
  button.addEventListener("click", async () => {
    const game = currentGame();
    const key = signature(game);
    const scenario = { ...game.scenario };
    const roster = game.agents.map(({ weights }) => ({ weights: [...weights] }));
    button.disabled = true;
    running = true;
    status.textContent = "Simulating paired rollouts…";
    try {
      const result = await runWorker({ graph: game.graph, model, scenario, roster }, (completed, trials) => {
        status.textContent = `Simulated ${completed} of ${trials} paired scenarios…`;
      });
      showResults(result, game.graph, scenario);
      last = {
        signature: key,
        message: `${result.trials} paired rollouts per policy · ${scenario.mode === "staged" ? "staged" : "smooth"} · ${roster.length} ${roster.length === 1 ? "agent" : "agents"} · seed ${scenario.seed}${scenario.shocks ? " onward" : " · incidents off"}`,
      };
      running = false;
      notifyChange();
    } catch (error) {
      status.textContent = "Comparison could not run. Try again.";
      console.error(error);
    } finally {
      running = false;
      button.disabled = false;
    }
  });
  return notifyChange;
}
