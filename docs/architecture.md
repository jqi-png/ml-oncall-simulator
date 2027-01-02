# Architecture

Plain HTML and JavaScript, no build step and no backend. The only runtime dependency is three.js r188 (MIT), vendored in `vendor/three/` and loaded through an import map only when a 3D view opens. The notebook's optional Python kernel loads Pyodide from a CDN on first use.

## Layout

| Path | What's there |
|---|---|
| `index.html` | The SRE deck: the simulation (`S`), scenarios (`SC`), metrics, levers, grading and postmortems, the page shell and deck switch |
| `agents/` | SRE agent loops: `runtime.js` (the shared observe → decide → act → verify loop), the orchestrator, postmortem, HAProxy, hardening, observability, capacity and release agents |
| `ml/` | ML deck: `sim.js` (transactions, in-browser models, training, registry, LLM), `agents.js`, `hpo.js` + `hpoui.js`, `snapshots.js` + `snapui.js`, `weights.js`, `world.js` (the sun) |
| `net/` | NET deck: `sim.js` (edge, DNS, certificates, feeds), `devices.js` (configurable routers and switches with an IOS-style CLI), `tunnels.js`, `deploy.js`, `agents.js`, `globe.js`, `world.js` (the universe) |
| `data/` | DATA deck: `sim.js` (sources and the lake), `formats.js`, `mount.js`, `features.js` + `featui.js`, `stats.js`, `agents.js`, `world.js` (the terraformed world) |
| `ui/` | Shared UI: `graph.js` (the system graph, layout in a Web Worker), `sreworld.js` (the asteroid-belt 3D view), `world3d.js` (the shared three.js world kit), `rpg.js` (ship, inspect/scan, quests), `meshops.js` (mesh processing: weld, subdivide, relax, displace), `texgen.js` (procedural textures), `sunfx.js` (plasma and corona shaders), `inspect.js`, `term.js`, `ask.js`, `fleet.js`, `orchview.js`, `notebook.js`, `tour.js`, `live.js` |
| `mount/` | Sample files for the DATA deck and `index.json` for hosts without directory listings |
| `docker/` | The optional local stack: HAProxy, mock model servers, a load generator, a control service, nginx and KWOK |

## Simulation

Each deck owns a world that advances in ticks of one simulated minute, at 1×, 3× or 10×. A tick runs the active scenario's `tick`, each agent module's `sim`, computes metrics and alerts, then each agent's `post`. Decks pause while another deck is showing; the SRE deck keeps its state.

Scoring: every action (lever, terminal command, inspector button, approved agent proposal) is matched against the scenario's verdict table. When `fixed` holds for 10 minutes the postmortem is written with time to resolve, error budget burned, and a verdict per action.

## Agent loops

Agents run on their own clocks through `agents/runtime.js`. In Advise their proposals wait in the sidebar and in *Ask the fleet* ("approve 1"); in Auto the orchestrator gates them (change budget, spacing, high-risk holds, freeze). Executed changes are verified after `verifyIn` ticks and undone or escalated if they didn't help. The postmortem loop turns findings into lessons enforced from then on, and watch loops replay a learned fix on recurrence.

## 3D views

`ui/world3d.js` is a small kit shared by all four 3D views: renderer with bloom, orbit or free-fly camera (W A S D), labels, picking (including instanced meshes), tours, search and the HUD. `ui/rpg.js` adds the ship, E inspect, F scan and quests on top, fed by an adapter per deck. Geometry is processed in our own code (`ui/meshops.js`) and textures are generated on a canvas (`ui/texgen.js`), so nothing is downloaded beyond three.js.

## The Docker stack

`docker/compose.yml` runs real HAProxy 2.9 in front of six mock model servers that reproduce the central trap (500s on `/v1/score` while `/healthz` stays green), plus KWOK with the 1,024 simulated nodes and a 1,536-replica Deployment. The page detects the stack, shows a *Live Docker stack* panel, and mirrors drains, cordons and faults into KWOK so the real scheduler moves pods. See [Deployment](deployment.md).
