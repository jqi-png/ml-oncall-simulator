# Demo playbook

Open the hosted page or your own deployment ([Deployment](deployment.md)). Everything runs in the browser; nothing needs signing in. The header holds the deck switch (SRE, ML, NET, DATA), the scenario picker, **Start**, **Surprise me**, the speed (1×, 3×, 10×) and the cluster size.

## Before you present

- Pick the cluster size: **1,024 GPU nodes** for scale, **4 GPU nodes** for a small, easy-to-follow system.
- Set agents to the mode you want to show (the Agent loops section of the sidebar). Advise is the default.
- Use **3×** or **10×** to skip waiting; **Pause** to explain a moment.
- Returning visitors skip the guided tour; the **?** button replays it.
- Link straight to a deck with `#ml`, `#net` or `#data`.

## 5 minutes: "what an incident looks like"

1. SRE deck, scenario **Intermittent 5xx**, **Start**.
2. Show the page text and the error-budget burn in Status.
3. In the 3D view, fly to the red rocks (W A S D) and press **E** on one: the inspector shows a pod passing health checks while failing requests.
4. Open the HAProxy agent's proposal: switch to the GPU probe. Approve it.
5. Let the system stabilise (10×) and open the postmortem: root cause, time to resolve, budget burned, and the verdict on each action.

## 15 minutes: "people and agents together"

1. **Scaling makes it worse** with agents on Advise. Show that the failing nodes share a GPU batch (Ask the fleet: "what is wrong?").
2. Approve the batch drain; do the scaling yourself with the levers.
3. Rerun the same scenario with agents on **Auto** and compare the postmortems.
4. Orchestration tab: the commander, held changes and the verification steps.
5. Switch to **ML**, start **Catch-rate drop**: infrastructure is green while model quality falls. Show the drift watcher and the Experiments loop (train, evaluate, canary, promote).

## 45 minutes: "the whole company"

1. SRE: one reliability scenario and one security scenario (**Card-testing bot**), to show detection before paging.
2. ML: a training incident (**Training run stalled**), the Snapshots tab to find the first bad step, and the HPO tab.
3. NET: **Europe routed to Tokyo** on the globe, then the Deploy tab to roll a TLS change out in canary waves.
4. DATA: mount a folder of your own exports (Mount your data), review the proposed mappings, then run **Revenue double counted**.
5. Close on the postmortem feedback loop: rerun an incident you fixed by hand and show the orchestrator replaying your fix.

## The 3D views

| View | Where |
|---|---|
| Asteroid belts: every service, pod and GPU as a rock, each cluster a belt | SRE deck, **3D** |
| The fraud model as a sun: flares are live scored transactions | ML deck, **Sun** |
| The network as galaxies of solar systems | NET deck, **Universe** |
| The lake as a terraformed world | DATA deck, **World** |

Controls are the same everywhere:

| Key | Does |
|---|---|
| W A S D (or the on-screen pad) | Fly toward where you look |
| Q / E (SRE) | Down / up |
| Drag, scroll | Look around, zoom |
| **E** near an object | Inspect it (opens the inspector) |
| **F** near an object | Scan it: status, key metrics, unhealthy neighbours |
| Click | Select |

A running incident becomes a quest with markers over the trouble and arrows at the screen edge when it's behind you. *2D* and *Layers* in the SRE deck are flat views that are easier to read on a projector.

## Tips

- Open-ended scenarios make the best demos when the presenter hasn't memorised them: ask the audience what they'd check next.
- **Simulate** tabs (ML, NET, DATA) inject faults and game days without scoring, for free-form exploration.
- Incident reports copy as Markdown, useful for a follow-up email.
