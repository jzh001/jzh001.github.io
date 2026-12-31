# Zhiheng Jiang

Research homepage at <https://jzh001.github.io/>. The layout and stylesheet are adapted from [Minimal Light](https://github.com/yaoyao-liu/minimal-light/tree/3786d5d480d2cfb1e384ae83bf43752998d78f80) by Yaoyao Liu.

Profile icons are from [Font Awesome Free 6.7.2](https://github.com/FortAwesome/Font-Awesome/tree/6.7.2), licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).

## Local development

With Ruby 3.2 or newer, run `bundle install` and `bundle exec jekyll serve`, then open <http://localhost:4000/>. Edit `index.md` for the homepage, `_config.yml` for profile links, and `assets/pdf/cv.pdf` for the CV.

Run the same build and smoke tests used in GitHub Actions with:

```sh
JEKYLL_ENV=production bundle exec jekyll build --strict_front_matter
python3 -m unittest discover -s test
```

GitHub Actions checks pull requests and pushes. The default branch publishes the tested output to the repository's existing `gh-pages` branch.

## GraphAllocBench simulation

The Easter egg beside GraphAllocBench opens `/graphalloc-game/`. Harbor District is a 24-round storm recovery scenario with 12 services, seven resources, and 36 dependency edges. Dispatch bundles manually or run up to six agents that share a resource pool. Adjust priorities during the rollout and inspect exchanges in the dispatch log.

An incident-enabled rollout has three phases: an opening demand surge, a seven-round supply crisis beginning between rounds 10 and 12, and late relief. The major event cuts at least half of one resource’s capacity and also affects a second resource. Capacity cuts recall the newest bundles using scarce resources. The incident panel and coverage chart separate the immediate drop from recovery after agents respond. Reset replays the current seed. Scenario Settings can change the seed or turn off incidents.

Staged restoration makes Harbor Hospital, Bus Exchange, and Flood Pumps pay out most of their benefit at three bundles, inspired by [GraphAllocBench’s sparse-reward and local-optimum cases](https://arxiv.org/html/2601.20753v4#S5.SS1). Switch to Smooth recovery in Scenario Settings to use the same city and incidents with a diminishing-returns objective for every service.

Policy Comparison runs the GNN, an immediate-gain greedy heuristic, and a random feasible-action baseline in a browser worker. Under each of 16 paired seeds, the policies start with the same empty board, incident schedule, and snapshot of agent priorities. The main score averages each agent’s preference-weighted city coverage over all rounds. The panel also shows final objective coverage, goal completion, and pairwise wins. A policy win is a lead of more than 0.05 percentage points on a shared seed.

All agents use one 2,162-parameter GNN across both modes. The trainer queries [GraphAllocBench CityPlannerEnv](https://github.com/jzh001/GraphAllocBench/tree/f4714d222b316eb17f8fbfc8ef24aa98fac20178) for concave and steep logistic objective curves. It samples feasible allocations with and without incidents. Its teacher estimates the average discounted gain of a feasible build sequence through the commissioning threshold and accounts for contested resources. Greedy only considers the next move. The exported GNN scores actions on the browser CPU.

To retrain from an installed GraphAllocBench checkout and check the JavaScript export, run:

```sh
MPLBACKEND=Agg ../GraphAllocBench/.venv/bin/python training/graphalloc/train.py --device mps
node --test test/graphalloc.test.mjs
```

Use `--device cpu` when Metal is unavailable. The training script writes the policy to `assets/sim/policy.json` and PyTorch parity fixtures for normal and incident conditions to `test/graphalloc-parity.json`. The exported metadata records held-out error and final coverage for four preference settings.
