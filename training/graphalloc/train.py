"""Train a CPU-exportable graph policy using GraphAllocBench CityPlannerEnv."""

import argparse
import copy
import json
from pathlib import Path
import tempfile

import numpy as np
import torch
from graphallocbench.city_env.env_model import CityPlannerEnv
from torch import nn


ROOT = Path(__file__).resolve().parents[2]
CITY = ROOT / "assets/sim/city.json"
MODEL = ROOT / "assets/sim/policy.json"
WIDTH = 24


class GraphPolicy(nn.Module):
    """Typed, mean-aggregating demand → resource → demand message passing."""

    def __init__(self, requirements):
        super().__init__()
        self.register_buffer("to_resource", requirements.T / requirements.sum(0)[:, None])
        self.register_buffer("to_demand", requirements / requirements.sum(1)[:, None])
        self.demand = nn.Linear(11, WIDTH)
        self.resource = nn.Linear(WIDTH + 2, WIDTH)
        self.update = nn.Linear(2 * WIDTH, WIDTH)
        self.action = nn.Linear(WIDTH, 2)

    def forward(self, demand, resource):
        demand_hidden = self.demand(demand).relu()
        resource_messages = self.to_resource @ demand_hidden
        resource_hidden = self.resource(torch.cat((resource, resource_messages), dim=-1)).relu()
        demand_messages = self.to_demand @ resource_hidden
        return self.action(self.update(torch.cat((demand_hidden, demand_messages), dim=-1)).relu())


class TrainingCity:
    def __init__(self, city, directory):
        self.city = city
        self.base_capacity = np.array([resource["capacity"] for resource in city["resources"]])
        self.base_limits = np.array([service["limit"] for service in city["services"]])
        self.base_impact = np.array([service["impact"] for service in city["services"]], dtype=float)
        count = len(self.base_limits)
        self.stages = np.zeros(count, dtype=int)
        self.bonuses = np.zeros(count)
        for index, threshold, bonus in city["commissioning"]["services"]:
            self.stages[index] = threshold
            self.bonuses[index] = bonus
        config = {
            "resource_count": len(self.base_capacity),
            "demand_count": count,
            "avail_resources": self.base_capacity.tolist(),
            "demands": self.base_limits.tolist(),
            "max_steps": city["rounds"],
            "weights": {"type": "fixed", "values": [1 / 3] * 3},
            "scalarization_method": "linear",
            "normalize_objectives": False,
            "dependencies": [
                [i, j] for i, service in enumerate(city["services"]) for j in service["requires"]
            ],
            "objectives": [
                {"type": "eval_production", "params": [self.curve(impact) for impact in column]}
                for column in self.base_impact.T
            ],
        }
        config_path = directory / "scenario.yml"
        config_path.write_text(json.dumps(config))
        self.env = CityPlannerEnv(config_path)
        self.env.reset()
        self.requirements = self.env.requirements_matrix.astype(int)
        self.switch_cost = city["switchCost"]

        # Query the upstream objective function for both variants of the city.
        self.max_level = max(int(self.base_limits.max()), max(
            self.base_limits[index] + extra
            for incident in city["incidents"] for index, extra, _ in incident["demand"]
        ))
        self.curves = {mode: self.build_curves(mode) for mode in ("smooth", "staged")}
        self.indices = np.arange(count)
        self.reset()

    def build_curves(self, mode):
        count = len(self.base_limits)
        commissioning = self.city["commissioning"]
        self.env.config["objectives"] = [
            {
                "type": "eval_production",
                "params": [
                    self.curve(impact, self.stages[index], self.bonuses[index], commissioning)
                    if mode == "staged" else self.curve(impact)
                    for index, impact in enumerate(column)
                ],
            }
            for column in self.base_impact.T
        ]
        curves = np.zeros((count, self.max_level + 2, 3))
        production = np.zeros(count)
        for index in range(count):
            for level in range(1, self.max_level + 1):
                production[index] = level
                curves[index, level] = self.env.get_objectives(production, None)
            production[index] = 0
        return curves

    @staticmethod
    def curve(impact, threshold=0, bonus=0, commissioning=None):
        def term(value):
            return {"y": 0, "y_inv": 0, "constant": float(value)}

        fraction = commissioning["partialBenefit"] if threshold else 1
        coefficients = {"outer_op": "none", "a": term(-0.115 * impact * fraction), "b": term(impact * fraction)}
        if threshold:
            sharpness = commissioning["sharpness"]
            midpoint = threshold - 0.5
            coefficients.update(
                h=term(impact * bonus), i=term(sharpness), j=term(midpoint),
                c=term(-impact * bonus / (1 + np.exp(sharpness * midpoint))),
            )
        return coefficients

    @property
    def free(self):
        return self.env.allocation_matrix[-1]

    @property
    def levels(self):
        return (self.env.allocation_matrix[:-1].sum(1) / self.requirements.sum(1)).astype(int)

    def reset(self, mode="smooth"):
        self.mode = mode
        self.env.avail_resources = self.base_capacity.tolist()
        self.env.reset()
        self.serials = [[] for _ in self.base_limits]
        self.clock = 0
        self.set_incident(None)

    def set_incident(self, incident):
        self.incident = incident
        self.capacity = self.base_capacity.copy()
        self.limits = self.base_limits.copy()
        multipliers = np.ones(len(self.limits))
        if incident:
            for index, amount in incident["supply"]:
                self.capacity[index] += amount
            for index, extra, multiplier in incident["demand"]:
                self.limits[index] += extra
                multipliers[index] = multiplier
        self.impact = self.base_impact * multipliers[:, None]
        curves = self.curves[self.mode] * multipliers[:, None, None]
        self.values = 100 * curves / curves[self.indices, self.limits].sum(0)
        self.marginal = np.diff(self.values, axis=1)

        self.env.avail_resources = self.capacity.tolist()
        self.free[:] = self.capacity - self.env.allocation_matrix[:-1].sum(0)
        for index, assigned in enumerate(self.serials):
            while len(assigned) > self.limits[index]:
                self.release(index)
        while (self.free < 0).any():
            shortages = self.free < 0
            eligible = [index for index, assigned in enumerate(self.serials)
                        if assigned and self.requirements[index, shortages].any()]
            self.release(max(eligible, key=lambda index: self.serials[index][-1]))

    def release(self, source):
        assert self.env.try_allocate((1, source)) == 1
        self.serials[source].pop()

    def observation(self, preferences):
        levels = self.levels
        staged = self.mode == "staged"
        free_bundles = np.where(self.requirements, self.free, np.inf).min(1)
        demand = np.column_stack((
            levels / self.limits, self.limits / 4, self.impact / 10,
            np.broadcast_to(preferences, (len(self.limits), 3)),
            self.stages * staged / 4, self.bonuses * staged / 6, np.minimum(free_bundles, self.limits) / 4,
        ))
        resource = np.column_stack((self.capacity / 12, self.free / self.capacity))
        return demand, resource

    def target(self, preferences):
        levels = self.levels
        add = self.marginal[self.indices, levels] @ preferences
        add = np.where(levels < self.limits, add, 0)
        remove = self.marginal[self.indices, np.maximum(levels - 1, 0)] @ preferences
        remove = np.where(levels > 0, remove, 0)

        if self.mode == "staged":
            for index in np.flatnonzero(self.stages > levels + 1):
                remaining = self.stages[index] - levels[index]
                missing = (remaining - self.free) * self.requirements[index]
                if (missing > 0).any():
                    # Allow one bundle transfer to bridge a shortage, but only when
                    # an existing donor can release every missing resource together.
                    works = np.all(self.requirements >= missing, axis=1) & (levels > 0)
                    works[index] = False
                    if not works.any():
                        continue
                steps = np.arange(remaining)
                discount = 0.92 ** steps
                values = self.marginal[index, levels[index] + steps] @ preferences
                commitment = float(values @ discount / discount.sum())
                if levels[index] > 0:
                    remove[index] += 0.45 * max(0, commitment - add[index])
                add[index] = max(add[index], commitment)

        # Price contested resources using the value of other services on the graph.
        opportunities = self.requirements.T @ (add / self.requirements.sum(1))
        pressure = 0.24 * (1 - self.free / self.capacity) ** 2
        cost = self.requirements @ (opportunities * pressure / self.requirements.sum(0))
        scores = np.column_stack((add - cost, remove - cost))
        mask = np.column_stack((levels < self.limits, levels > 0))
        return scores, mask

    def candidates(self):
        levels = self.levels
        room = levels < self.limits
        direct = np.all(self.free >= self.requirements, axis=1) & room
        after_release = self.free + self.requirements
        moved = (after_release[:, None, :] >= self.requirements).all(2)
        moved &= (levels > 0)[:, None] & room & ~direct
        np.fill_diagonal(moved, False)
        return direct, moved

    def choose(self, scores):
        direct, moved = self.candidates()
        add = np.where(direct, scores[:, 0], -np.inf)
        transfer = np.where(moved, scores[None, :, 0] - scores[:, None, 1] - self.switch_cost, -np.inf)
        target = int(np.argmax(add))
        source, destination = np.unravel_index(transfer.argmax(), transfer.shape)
        if transfer[source, destination] > max(add[target], 0.06):
            return int(source), int(destination)
        if add[target] > 0.06:
            return -1, target
        return None

    def apply(self, action):
        if action is None:
            return
        source, target = action
        if source >= 0:
            self.release(source)
        assert self.env.try_allocate((0, target)) == 1
        self.clock += 1
        self.serials[target].append(self.clock)

    def collect(self, count, seed):
        rng = np.random.default_rng(seed)
        features = []
        incident_samples = 0
        staged_samples = 0
        self.reset()
        duration = self.city["rounds"]
        for index in range(count):
            round_number = index % duration
            if round_number == 0:
                self.reset("staged" if rng.random() < 0.62 else "smooth")
                schedule = []
                if rng.random() > 0.25:
                    for window in self.city["incidentWindows"]:
                        pool = [event for event in self.city["incidents"] if event["phase"] == window["phase"]]
                        event = pool[rng.integers(len(pool))]
                        starts = window["start"] + int(rng.integers(window["jitter"] + 1))
                        schedule.append((starts, starts + event["duration"], event))
            round_number += 1
            event = next((event for start, end, event in schedule if start <= round_number < end), None)
            if event is not self.incident:
                self.set_incident(event)
            incident_samples += int(event is not None)
            staged_samples += int(self.mode == "staged")
            if index % 8 == 0:
                # Deliberately include user edits and reallocations in the state distribution.
                removable = np.flatnonzero(self.levels)
                if removable.size and rng.random() < 0.6:
                    self.release(rng.choice(removable))
            prefs = rng.dirichlet([0.55] * 3)
            labels, mask = self.target(prefs)
            features.append((*self.observation(prefs), labels, mask))
            if rng.random() < 0.35:
                add, transfer = self.candidates()
                actions = [(-1, int(target)) for target in np.flatnonzero(add)]
                actions += [tuple(action) for action in np.argwhere(transfer)]
                action = actions[int(rng.integers(len(actions)))] if actions else None
            else:
                action = self.choose(labels)
            self.apply(action)
        return [torch.tensor(np.stack(part), dtype=torch.float32) for part in zip(*features)], incident_samples, staged_samples

    def rollouts(self, predict):
        results = {}
        for name, prefs in {
            "balanced": [1 / 3] * 3, "health": [0.9, 0.05, 0.05],
            "access": [0.05, 0.9, 0.05], "resilience": [0.05, 0.05, 0.9],
        }.items():
            self.reset()
            for _ in range(self.city["rounds"]):
                self.apply(self.choose(predict(np.array(prefs))))
            results[name] = np.round(self.values[self.indices, self.levels].sum(0), 1).tolist()
        return results


def train(args):
    np.random.seed(args.seed)
    torch.manual_seed(args.seed)
    torch.set_num_threads(2)
    device = args.device or ("mps" if torch.backends.mps.is_available() else "cpu")
    city = json.loads(CITY.read_text())
    with tempfile.TemporaryDirectory() as directory:
        board = TrainingCity(city, Path(directory))
        training, incident_samples, staged_samples = board.collect(args.samples, args.seed)
        train_set = [part.to(device) for part in training]
        valid_cpu, _, _ = board.collect(1600, args.seed + 1)
        valid = [part.to(device) for part in valid_cpu]
        model = GraphPolicy(torch.tensor(board.requirements, dtype=torch.float32)).to(device)
        optimizer = torch.optim.AdamW(model.parameters(), lr=0.004)
        scheduler = torch.optim.lr_scheduler.CosineAnnealingLR(optimizer, T_max=args.epochs, eta_min=0.00035)
        best = float("inf")
        print(f"Training {sum(p.numel() for p in model.parameters()):,} parameters on {device}", flush=True)

        def loss(batch):
            demand, resource, target, mask = batch
            return ((model(demand, resource) - target).square() * mask).sum() / mask.sum()

        for epoch in range(args.epochs):
            for indices in torch.randperm(args.samples, device=device).split(256):
                optimizer.zero_grad(set_to_none=True)
                loss([part[indices] for part in train_set]).backward()
                optimizer.step()
            scheduler.step()
            with torch.no_grad():
                error = float(loss(valid))
            if error < best:
                best = error
                checkpoint = copy.deepcopy(model.state_dict())
            if (epoch + 1) % 15 == 0 or epoch + 1 == args.epochs:
                print(f"Epoch {epoch + 1}: held-out RMSE {error ** 0.5:.3f}", flush=True)

        model.load_state_dict(checkpoint)
        model.cpu().eval()

        def infer(prefs):
            tensors = [torch.tensor(x[None], dtype=torch.float32) for x in board.observation(prefs)]
            with torch.no_grad():
                return model(*tensors)[0].numpy()

        with torch.no_grad():
            validation = model(*valid_cpu[:2]).numpy()
        targets = valid_cpu[2].numpy()
        mask = valid_cpu[3].numpy().astype(bool)
        absolute_error = np.abs(validation[mask] - targets[mask]).mean()
        results = board.rollouts(infer)
        oracle = board.rollouts(lambda prefs: board.target(prefs)[0])
        metadata = {
            "kind": "preference-conditioned bipartite GNN",
            "training": "Distilled threshold lookahead using GraphAllocBench CityPlannerEnv objectives",
            "seed": args.seed,
            "device": device,
            "samples": args.samples,
            "incidentSamples": incident_samples,
            "stagedSamples": staged_samples,
            "epochs": args.epochs,
            "parameters": sum(p.numel() for p in model.parameters()),
            "heldOutMAE": round(float(absolute_error), 3),
            "rollouts": results,
            "oracleRollouts": oracle,
        }
        weights = {
            name: value.detach().numpy().round(5).tolist()
            for name, value in model.named_parameters()
        }
        # Format the float32-derived values compactly while retaining five decimals.
        def decimals(value):
            return [decimals(item) for item in value] if isinstance(value, list) else round(value, 5)

        # Fixed inputs verify the exported JavaScript policy independently of gameplay.
        prefs = np.array([0.2, 0.65, 0.15])
        parity = []
        for mode, event in (("smooth", None), ("staged", city["incidents"][0])):
            board.reset(mode)
            for index in (0, 3, 6, 8):
                board.apply((-1, index))
            board.set_incident(event)
            parity.append({"mode": mode, "incident": event["id"] if event else None, "levels": board.levels.tolist(),
                           "preferences": prefs.tolist(), "scores": decimals(infer(prefs).tolist())})
        payload = {"metadata": metadata, "weights": {k: decimals(v) for k, v in weights.items()}}
        args.output.write_text(json.dumps(payload, separators=(",", ":")) + "\n")
        args.fixture.write_text(json.dumps(parity, indent=2) + "\n")
        print(json.dumps(metadata, indent=2))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--device", choices=("cpu", "mps"))
    parser.add_argument("--samples", type=int, default=32000)
    parser.add_argument("--epochs", type=int, default=125)
    parser.add_argument("--seed", type=int, default=19)
    parser.add_argument("--output", type=Path, default=MODEL)
    parser.add_argument("--fixture", type=Path, default=ROOT / "test/graphalloc-parity.json")
    train(parser.parse_args())
