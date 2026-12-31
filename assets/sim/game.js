import {
  MAX_AGENTS, PLAYER, addAgent, advanceRound, applyAction, canAct, changePriority, coverage,
  createGame, graphFromCity, preferencesOf, removeAgent, resetGame,
} from "./engine.js";
import { setupComparison } from "./comparison-ui.js";

const $ = (id) => document.getElementById(id);
const ART_SIZE = [720, 430];
const SERVICE_X = 490;
const RESOURCE_X = 205;
const serviceY = (index) => 43 + index * 31.5;
const resourceY = (index) => 58 + index * 52;

function randomSeed() {
  return Math.floor(Math.random() * 4294967296);
}

function initialScenario() {
  const params = new URLSearchParams(location.search);
  const seed = params.get("seed");
  return { seed: /^\d{1,10}$/.test(seed ?? "") && Number(seed) <= 4294967295 ? Number(seed) : randomSeed(),
    shocks: params.get("shocks") !== "off", mode: params.get("mode") === "smooth" ? "smooth" : "staged" };
}

function make(tag, className = "", text = "") {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text) element.textContent = text;
  return element;
}

async function loadJson(name) {
  const response = await fetch(new URL(name, import.meta.url));
  if (!response.ok) throw new Error(`Failed to load ${name} (${response.status})`);
  return response.json();
}

const mapArt = `
  <defs>
    <pattern id="small-grid" width="14" height="14" patternUnits="userSpaceOnUse">
      <path d="M 14 0 L 0 0 0 14" fill="none" stroke="#4f7080" stroke-opacity=".11"/>
    </pattern>
    <pattern id="dock-hatch" width="6" height="6" patternUnits="userSpaceOnUse">
      <path d="M0 6 6 0" stroke="#7595a2" opacity=".23"/>
    </pattern>
  </defs>
  <rect width="720" height="430" fill="#172f3b"/>
  <path d="M0 253 135 241 207 263 309 248 329 266 295 310 190 321 159 370 88 386 0 374Z" fill="#183941"/>
  <path d="M445 259 492 247 585 260 663 244 720 265V430H415L392 394 398 356Z" fill="#1b3940"/>
  <path d="M499 0H720V210L663 201 565 239 473 226 442 185 446 124Z" fill="#203b45"/>
  <path d="M0 0H330L319 83 342 147 306 213 202 220 164 197 61 208 0 188Z" fill="#1a3742"/>
  <g fill="#0e222f" opacity=".55">
    <path d="M17 52H99V88H17ZM121 37H176V80H121ZM256 37H299V84H256ZM33 105H82V143H33ZM106 100H173V142H106ZM245 127H299V154H245ZM18 163H76V187H18ZM186 161H257V191H186ZM17 271H66V300H17ZM132 268H181V296H132ZM147 321H212V354H147ZM220 313H276V347H220ZM14 339H60V367H14ZM38 391H143V415H38ZM216 382H251V417H216Z"/>
    <path d="M520 21H568V59H520ZM586 22H656V67H586ZM548 80H597V125H548ZM620 84H697V123H620ZM576 150H630V174H576ZM499 161H548V198H499ZM648 142H710V168H648ZM482 291H522V329H482ZM568 268H620V294H568ZM641 272H692V304H641ZM469 360H532V399H469ZM545 362H604V411H545ZM628 331H702V358H628ZM628 379H702V412H628Z"/>
  </g>
  <g fill="none" stroke="#517484" stroke-width="2" opacity=".48">
    <path d="M0 94H190L240 112H335M0 151H157L196 126M87 0V210M187 0V206M303 0V174M0 208 278 208 321 175M0 288H112L186 277H317M0 340H97L133 360H290M198 269V422M60 245V430M277 283V430"/>
    <path d="M469 70H720M481 134H720M451 201H556L605 181H720M535 0V204M610 0V220M674 0V182M458 309H720M458 344H720M437 404H720M536 254V430M616 255V430M683 252V430"/>
  </g>
  <path d="M360 -25C328 61 332 110 367 153C401 194 454 190 438 244C426 294 348 313 353 374C356 408 383 435 376 448" fill="none" stroke="#0f2230" stroke-width="88"/>
  <path d="M360 -25C328 61 332 110 367 153C401 194 454 190 438 244C426 294 348 313 353 374C356 408 383 435 376 448" fill="none" stroke="#133141" stroke-width="64"/>
  <path d="M360 -25C328 61 332 110 367 153C401 194 454 190 438 244C426 294 348 313 353 374C356 408 383 435 376 448" fill="none" stroke="#315464" stroke-width="1" stroke-dasharray="5 7"/>
  <path d="M0 220C120 216 227 221 318 219L463 273 586 240 720 218" fill="none" stroke="#0e202a" stroke-width="10"/>
  <path d="M0 220C120 216 227 221 318 219L463 273 586 240 720 218" fill="none" stroke="#72909a" stroke-width="4"/>
  <path d="M288 104 457 96" stroke="#0b1d2a" stroke-width="10"/>
  <path d="M288 104 457 96" stroke="#72909a" stroke-width="3.5"/>
  <path d="M484 207h24v26h-24zM520 214h24v21h-24zM377 338h24v39h-24z" fill="url(#dock-hatch)"/>
  <rect width="720" height="430" fill="url(#small-grid)"/>
  <g fill="#a1bdc9" font-family="system-ui, sans-serif" font-size="10" letter-spacing="2.1" font-weight="600">
    <text x="22" y="25">NORTHBANK</text><text x="546" y="21">EAST DOCK</text>
    <text x="22" y="268">WEST END</text><text x="594" y="419">SOUTHBANK</text>
  </g>
  <g transform="translate(692 23)" stroke="#8bb4be" fill="none">
    <path d="M0 18V0m-4 6 4-6 4 6"/><text x="0" y="29" text-anchor="middle" fill="#a1bdc9" stroke="none" font-size="9">N</text>
  </g>`;

function put(element, x, y) {
  element.style.left = `${100 * x / ART_SIZE[0]}%`;
  element.style.top = `${100 * y / ART_SIZE[1]}%`;
}

function pointChange(value) {
  const sign = value < -0.05 ? "−" : value > 0.05 ? "+" : "";
  return `${sign}${Math.abs(value).toFixed(1)} pp`;
}

function createPin(name, onClick, className = "") {
  const pin = make("button", `map-pin ${className}`.trim());
  pin.type = "button";
  pin.append(make("span", "pin-dot"), make("span", "pin-label", name));
  pin.addEventListener("click", onClick);
  return pin;
}

function setup(city, model) {
  const graph = graphFromCity(city);
  let game = createGame(graph, 3, initialScenario());
  let timer = null;
  let mode = "map";
  let selected = Math.max(0, game.conditions.stages.findIndex(Boolean));
  let focusedResource = null;
  let agentCards = new Map();
  const comparisonChanged = setupComparison(() => game, model);
  $("goal").textContent = `Goal: reach ${graph.coverageGoal}% in all three objectives by round ${graph.rounds}.`;
  const { samples, incidentSamples, stagedSamples, parameters } = model.metadata;
  $("training-note").append(` Training used ${samples.toLocaleString("en-US")} states, including ${stagedSamples.toLocaleString("en-US")} in Staged restoration and ${incidentSamples.toLocaleString("en-US")} with active incidents. The model has ${parameters.toLocaleString("en-US")} parameters.`);
  const metrics = graph.objectives.map((objective) => {
    const card = make("div", "metric");
    card.style.setProperty("--metric", objective.color);
    const header = make("div", "metric-header");
    const amount = make("strong", "metric-amount");
    header.append(make("span", "", objective.name), amount);
    const track = make("span", "metric-track");
    const fill = make("span", "metric-fill");
    const goal = make("span", "metric-goal");
    goal.style.left = `${graph.coverageGoal}%`;
    track.setAttribute("aria-hidden", "true");
    track.append(fill, goal);
    card.append(header, track);
    $("metrics").append(card);
    return { amount, fill };
  });

  const servicePins = graph.services.map((service, index) => {
    const pin = createPin(service.name, () => {
      selected = index;
      focusedResource = null;
      render();
    });
    $("pins").append(pin);
    return pin;
  });

  const selectResource = (index) => {
    mode = "network";
    focusedResource = focusedResource === index ? null : index;
    render();
  };

  const resourcePins = graph.resources.map((resource, index) => {
    const pin = createPin(resource.short, () => selectResource(index), "resource-pin");
    $("pins").append(pin);
    return pin;
  });

  const stock = graph.resources.map((resource, index) => {
    const button = make("button");
    button.type = "button";
    button.title = `Show ${resource.name} on the dependency network`;
    const amount = make("b");
    button.append(make("span", "", resource.short), amount);
    button.addEventListener("click", () => selectResource(index));
    $("stock").append(button);
    return { button, amount };
  });

  function drawNetwork() {
    const lines = [];
    graph.services.forEach(({ requires }, service) => {
      for (const resource of requires) {
        const highlighted = focusedResource === null ? service === selected : resource === focusedResource;
        lines.push(`<path class="edge${highlighted ? " selected" : ""}" d="M ${RESOURCE_X} ${resourceY(resource)} C 320 ${resourceY(resource)} 385 ${serviceY(service)} ${SERVICE_X} ${serviceY(service)}"/>`);
      }
    });
    $("board-art").innerHTML = `
      <defs><pattern id="network-grid" width="20" height="20" patternUnits="userSpaceOnUse"><circle cx="1" cy="1" r="1" fill="#355968" opacity=".38"/></pattern></defs>
      <rect width="720" height="430" fill="url(#network-grid)"/>
      <g fill="#a1bdc9" font-family="system-ui, sans-serif" font-size="11" font-weight="600" letter-spacing="2">
        <text x="${RESOURCE_X - 25}" y="22" text-anchor="end">RESOURCES</text>
        <text x="${SERVICE_X + 20}" y="22">SERVICES</text>
      </g>
      ${lines.join("")}`;
  }

  function drawMap() {
    const transfer = game.events.find(({ round, from, to }) => round === game.round && from >= 0 && to >= 0);
    let line = "";
    if (transfer) {
      const [x1, y1] = graph.services[transfer.from].position;
      const [x2, y2] = graph.services[transfer.to].position;
      line = `<path d="M ${x1} ${y1} Q ${(x1 + x2) / 2} ${(y1 + y2) / 2 - 30} ${x2} ${y2}" fill="none" stroke="#91f4d5" stroke-width="2" stroke-dasharray="5 5" opacity=".78"/>`;
    }
    $("board-art").innerHTML = mapArt + line;
  }

  function renderBoard() {
    const network = mode === "network";
    $("board").classList.toggle("network", network);
    $("map-view").setAttribute("aria-pressed", String(!network));
    $("graph-view").setAttribute("aria-pressed", String(network));
    if (network) drawNetwork();
    else drawMap();

    graph.services.forEach((service, index) => {
      const pin = servicePins[index];
      const bundles = game.bundles[index];
      const limit = game.conditions.limits[index];
      const stage = game.conditions.stages[index];
      put(pin, ...(network ? [SERVICE_X, serviceY(index)] : service.position));
      pin.setAttribute("aria-pressed", String(index === selected && focusedResource === null));
      pin.setAttribute("aria-label", `${service.name}, ${bundles.length} of ${limit} bundles`);
      pin.title = service.name;
      pin.dataset.occupied = String(bundles.length > 0);
      pin.dataset.urgent = String(game.incident?.demand.some(([target]) => target === index) ?? false);
      pin.dataset.stage = stage ? (bundles.length >= stage.threshold ? "ready" : "pending") : "none";
      pin.style.setProperty("--pin-color", bundles.at(-1)?.color ?? "#7899aa");
    });

    graph.resources.forEach((resource, index) => {
      const pin = resourcePins[index];
      const capacity = game.conditions.capacity[index];
      put(pin, RESOURCE_X, resourceY(index));
      pin.hidden = !network;
      pin.setAttribute("aria-pressed", String(focusedResource === index));
      pin.setAttribute("aria-label", `${resource.name}, ${game.free[index]} of ${capacity} available`);
      pin.style.setProperty("--pin-color", game.free[index] ? "#89c6cc" : "#f3c177");
      const { button, amount } = stock[index];
      button.dataset.empty = String(game.free[index] === 0);
      button.dataset.reduced = String(capacity < resource.capacity);
      button.setAttribute("aria-pressed", String(network && focusedResource === index));
      amount.textContent = `${game.free[index]} / ${capacity}`;
    });

    $("board-help").textContent = network
      ? "Select a resource or service to trace its dependencies."
      : "Select a service to inspect its resource needs.";
    $("board-key").textContent = network ? "Lines show required resources"
      : game.scenario.mode === "staged" ? "Dashed ring marks a staged service" : "Color shows the latest dispatch";
  }

  function renderService() {
    const service = graph.services[selected];
    const level = game.bundles[selected].length;
    const stage = game.conditions.stages[selected];
    $("service-zone").textContent = service.zone;
    $("service-name").textContent = service.name;
    $("service-stage").hidden = !stage;
    if (stage) $("service-stage").textContent = level >= stage.threshold
      ? "Commissioned · main benefit unlocked"
      : `Commissioning · ${level} / ${stage.threshold} bundles`;
    $("service-level").textContent = `${level} / ${game.conditions.limits[selected]} bundles assigned`;
    $("service-requirements").textContent = service.requires.map((index) =>
      `${graph.resources[index].name} (${game.free[index]} free)`).join(" · ");
    const done = game.round === graph.rounds;
    $("dispatch").disabled = done || !canAct(game, -1, selected);
    $("release").disabled = done || !canAct(game, selected, -1);
  }

  function renderIncident() {
    const report = $("incident-report");
    const incident = game.incident;
    report.hidden = !incident;
    if (!incident) {
      delete report.dataset.incident;
      $("incident-name").textContent = "";
      return;
    }
    if (report.dataset.incident !== incident.id) {
      report.dataset.incident = incident.id;
      const severe = incident.phase === "crisis";
      report.dataset.severe = String(severe);
      $("incident-type").textContent = severe ? "Major supply shock" : "Active incident";
      $("incident-name").textContent = incident.name;
      $("incident-description").textContent = incident.description;
      const supply = incident.supply.map(([index, amount]) =>
        `${amount > 0 ? "+" : "−"}${Math.abs(amount)} ${graph.resources[index].name.toLowerCase()}`);
      const demand = incident.demand.map(([index, extra]) =>
        `${graph.services[index].name}${extra ? ` needs ${extra} more bundle${extra === 1 ? "" : "s"}` : " is a higher priority"}`);
      $("incident-effects").textContent = [...supply, ...demand].join(" · ");
      const impact = game.incidentImpacts.at(-1);
      $("incident-impact").hidden = !impact;
      if (impact) {
        $("incident-recalls").textContent = `${impact.recalled} ${impact.recalled === 1 ? "bundle" : "bundles"} paused`;
        const deltas = graph.objectives.map(({ name }, index) =>
          make("li", "", `${name} ${pointChange(impact.after[index] - impact.before[index])}`));
        $("incident-deltas").replaceChildren(...deltas);
      }
    }
    const remaining = incident.ends - game.round;
    $("incident-duration").textContent = `${remaining} ${remaining === 1 ? "round" : "rounds"} left`;
  }

  function renderAgentList() {
    agentCards = new Map();
    $("agents").replaceChildren();
    for (const agent of game.agents) {
      const card = make("div", "agent");
      card.style.setProperty("--agent", agent.color);
      const heading = make("div", "agent-header");
      const remove = make("button", "", "×");
      remove.type = "button";
      remove.setAttribute("aria-label", `Remove ${agent.name}`);
      remove.title = `Remove ${agent.name}`;
      remove.disabled = game.agents.length === 1;
      remove.addEventListener("click", () => {
        removeAgent(game, agent.id);
        renderAgentList();
        render();
        comparisonChanged();
        $("add-agent").focus();
      });
      heading.append(make("h3", "", agent.name), remove);

      const last = make("p", "agent-last");
      const sliders = make("div", "priorities");
      const priorities = graph.objectives.map((objective, index) => {
        const wrapper = make("div", "priority");
        wrapper.style.setProperty("--priority", objective.color);
        const label = make("label", "priority-label", objective.name);
        const value = make("output");
        const input = make("input");
        input.id = `agent-${agent.id}-${objective.id}`;
        input.type = "range";
        input.min = "0";
        input.max = "100";
        input.value = agent.weights[index];
        input.setAttribute("aria-label", `${agent.name} ${objective.name} priority`);
        label.htmlFor = input.id;
        label.append(value);
        input.addEventListener("input", () => {
          agent.weights = changePriority(agent.weights, index, input.valueAsNumber);
          renderAgentStats();
          comparisonChanged();
        });
        wrapper.append(label, input);
        sliders.append(wrapper);
        return { input, value };
      });
      card.append(heading, last, sliders);
      $("agents").append(card);
      agentCards.set(agent.id, { last, priorities });
    }
    renderAgentStats();
  }

  function renderAgentStats() {
    $("agent-count").textContent = `(${game.agents.length})`;
    $("add-agent").disabled = game.agents.length === MAX_AGENTS;
    for (const agent of game.agents) {
      const score = preferencesOf(agent.weights);
      const { last, priorities } = agentCards.get(agent.id);
      last.textContent = agent.last;
      priorities.forEach(({ input, value }, index) => {
        const percentage = Math.round(score[index] * 100);
        input.value = agent.weights[index];
        value.textContent = `${percentage}%`;
        input.setAttribute("aria-valuetext", `${percentage}% of priority weight`);
      });
    }
  }

  function renderEvents() {
    const count = game.transfers;
    $("transfers").textContent = `${count} ${count === 1 ? "transfer" : "transfers"} · ${game.crossAgentTransfers} between agents`;
    const events = game.events.slice(0, 8).map(({ round, name, color, text, incident }) => {
      const item = make("li");
      item.style.setProperty("--actor", color);
      if (incident) item.dataset.incident = "true";
      item.append(make("span", "event-round", `R${round}`), make("strong", "", name), ` · ${text}`);
      return item;
    });
    $("events").replaceChildren(...(events.length ? events : [make("li", "empty", "Run the agents or dispatch a bundle to get started.")]));
  }

  function renderHistory() {
    const chart = $("history-chart");
    const x = (round) => 36 + 446 * round / graph.rounds;
    const y = (percentage) => 82 - 72 * percentage / 100;
    const guides = [0, graph.coverageGoal, 100].map((percentage) =>
      `<path d="M36 ${y(percentage)}H482" stroke="#345265"${percentage === graph.coverageGoal ? ' stroke-dasharray="4 4"' : ""}/>
        <text x="29" y="${y(percentage) + 4}" text-anchor="end">${percentage}%</text>`).join("");
    const incidents = game.schedule.filter(({ starts }) => starts <= game.round).map(({ starts, ends }) =>
      `<rect x="${x(starts)}" y="10" width="${x(Math.min(ends, game.round)) - x(starts)}" height="72" fill="#ffc489" opacity=".12"/>
       <path d="M${x(starts)} 10V82" stroke="#ffc489" stroke-opacity=".5" stroke-dasharray="2 3"/>`).join("");
    const series = graph.objectives.map((objective, index) => {
      const points = game.history.map((scores, round) => `${x(round)},${y(scores[index])}`);
      return `<polyline points="${points.join(" ")}" fill="none" stroke="${objective.color}" stroke-width="2"/>
        <circle cx="${x(game.round)}" cy="${y(game.history[game.round][index])}" r="2.5" fill="${objective.color}"/>`;
    }).join("");
    const onset = game.incidentImpacts.map(({ round, before, after }) => after.map((value, index) =>
      Math.abs(value - before[index]) >= 1
        ? `<path d="M${x(round)} ${y(before[index])}V${y(value)}" stroke="${graph.objectives[index].color}" stroke-width="2" stroke-dasharray="2 2"/>`
        : "").join("")).join("");
    $("history-note").hidden = !onset;
    chart.innerHTML = `<g fill="#a6bac7" font-family="system-ui, sans-serif" font-size="10">
      ${incidents}${guides}<text x="36" y="100">0</text><text x="482" y="100" text-anchor="end">Round ${graph.rounds}</text>
      </g>${series}${onset}`;
  }

  function render() {
    const round = make("strong", "", `${game.round} / ${graph.rounds}`);
    $("round").replaceChildren("Round ", round);
    const done = game.round === graph.rounds;
    $("play").disabled = done;
    $("step").disabled = done || timer !== null;
    $("play").textContent = timer === null ? "Run agents" : "Pause";
    const scores = coverage(game);
    let status = game.round ? "Paused" : "Ready to play";
    if (timer !== null) status = "Agents running";
    if (done) status = scores.every((score) => score >= graph.coverageGoal) ? "Recovery goal met" : "Rollout complete · recovery goal missed";
    if ($("run-status").textContent !== status) $("run-status").textContent = status;
    scores.forEach((percentage, index) => {
      metrics[index].amount.textContent = `${percentage.toFixed(1)}%`;
      metrics[index].fill.style.width = `${percentage}%`;
    });
    renderBoard();
    renderService();
    renderIncident();
    renderAgentStats();
    renderEvents();
    renderHistory();
  }

  function stop() {
    if (timer !== null) clearInterval(timer);
    timer = null;
  }

  function nextRound() {
    advanceRound(game, model);
    if (game.round === graph.rounds) stop();
    render();
  }

  function start() {
    timer = setInterval(nextRound, Number($("speed").value));
  }

  function syncScenarioForm() {
    const { seed, shocks, mode } = game.scenario;
    $("scenario-mode").value = mode;
    $("scenario-seed").value = seed;
    $("scenario-shocks").checked = shocks;
    $("scenario-label").textContent = `${mode === "staged" ? "Staged" : "Smooth"} · seed ${seed} · incidents ${shocks ? "on" : "off"}`;
  }

  function restart(scenario) {
    stop();
    const switched = scenario.mode !== game.scenario.mode;
    game = resetGame(game, scenario);
    if (switched) selected = Math.max(0, game.conditions.stages.findIndex(Boolean));
    syncScenarioForm();
    renderAgentList();
    render();
    comparisonChanged();
  }

  const views = [
    { tab: $("simulation-tab"), panel: $("simulation-view"), hash: "#simulation-view" },
    { tab: $("comparison-tab"), panel: $("policy-comparison"), hash: "#policy-comparison" },
  ];
  function showView(index, updateUrl = true) {
    if (index === 1 && timer !== null) {
      stop();
      render();
    }
    views.forEach(({ tab, panel }, position) => {
      const selectedView = position === index;
      tab.setAttribute("aria-selected", String(selectedView));
      tab.tabIndex = selectedView ? 0 : -1;
      panel.hidden = !selectedView;
    });
    if (updateUrl) history.replaceState(null, "", views[index].hash);
  }
  views.forEach(({ tab }, index) => {
    tab.addEventListener("click", () => showView(index));
    tab.addEventListener("keydown", (event) => {
      if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
      event.preventDefault();
      const next = event.key === "Home" ? 0 : event.key === "End" ? 1 : 1 - index;
      showView(next);
      views[next].tab.focus();
    });
  });
  showView(location.hash === "#policy-comparison" ? 1 : 0, false);

  $("play").addEventListener("click", () => {
    if (timer !== null) {
      stop();
      render();
    } else {
      start();
      nextRound();
    }
  });
  $("speed").addEventListener("change", () => {
    if (timer !== null) {
      stop();
      start();
    }
  });
  $("step").addEventListener("click", nextRound);
  $("reset").addEventListener("click", () => restart(game.scenario));
  const settings = $("scenario-settings");
  $("settings-open").addEventListener("click", () => {
    stop();
    render();
    settings.showModal();
  });
  $("settings-close").addEventListener("click", () => settings.close());
  $("shuffle-seed").addEventListener("click", () => { $("scenario-seed").value = randomSeed(); });
  $("scenario-form").addEventListener("submit", (event) => {
    event.preventDefault();
    restart({ seed: $("scenario-seed").valueAsNumber, shocks: $("scenario-shocks").checked,
      mode: $("scenario-mode").value });
    settings.close();
  });
  $("add-agent").addEventListener("click", () => {
    addAgent(game);
    renderAgentList();
    render();
    comparisonChanged();
    if ($("add-agent").disabled) $("agents").lastElementChild.querySelector("input").focus();
  });
  $("map-view").addEventListener("click", () => {
    mode = "map";
    focusedResource = null;
    render();
  });
  $("graph-view").addEventListener("click", () => {
    mode = "network";
    render();
  });
  $("dispatch").addEventListener("click", () => {
    applyAction(game, -1, selected, PLAYER);
    render();
  });
  $("release").addEventListener("click", () => {
    applyAction(game, selected, -1, PLAYER);
    render();
  });

  $("reset").disabled = false;
  $("settings-open").disabled = false;
  syncScenarioForm();
  renderAgentList();
  render();
  window.addEventListener("pagehide", stop);
}

Promise.all([loadJson("city.json"), loadJson("policy.json")])
  .then(([city, model]) => setup(city, model))
  .catch((error) => {
    $("run-status").textContent = "The city or policy failed to load. Refresh the page to try again.";
    console.error(error);
  });
