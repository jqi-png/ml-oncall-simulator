# Architecture

Plain HTML/JS, no backend. Only dependency: three.js (vendored).

| Path | Holds |
|---|---|
| `index.html` | SRE deck: simulation, scenarios, scoring |
| `agents/` | SRE agent loops and shared runtime |
| `ml/`, `net/`, `data/` | The other decks |
| `ui/` | Graph, 3D views, inspector, terminal, shared kit |
| `docker/` | Optional real backend |

Each deck ticks one simulated minute at a time. Actions are scored against the scenario's verdicts; after 10 stable minutes a postmortem is written. Agents observe → decide → act → verify, gated by an orchestrator.
