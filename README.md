# ML on-call simulator

A browser game for practising SRE incident response on a machine-learning serving system. You're on call for a simulated fraud-scoring API that runs on a fleet of 1,024 A100 GPU nodes (or a 4-node training cluster, switchable in the header), with a gateway, an online feature store, a training pipeline and a model registry.

Pick an incident, read the alerts, charts and logs, run investigation commands, revert recent changes and pull runbook levers. Once the system has been stable for 10 minutes you get a postmortem: root cause, what a strong response looks like, your time to resolve, the error budget you burned, and a verdict on every action you took.

It's plain HTML and JavaScript with no build step and no dependencies: `index.html`, one script per agent loop in `agents/`, and the system graph, rack heatmap, terminal and live-stack panel in `ui/`. Open `index.html` in a browser, or use the hosted version on GitHub Pages.

## What you can do

- **System graph:** every service, pod, GPU node, rack, alert rule, security layer, agent loop, incident and lesson as one glowing force-directed network (about 2,700 nodes in the fleet), laid out in a Web Worker. Particles are requests and red ones failed; hover for details, click for an N-hop neighbourhood, search with `status:bad`, `cluster:security`, `type:pod`.
- **Fleet:** 4 zones × 8 racks × 32 nodes, each with a zone, rack and GPU-batch label, about 1,500 replicas and 115k req/s. Hardware and security incidents break a failure domain (a GPU batch, a rack, a spare rack), so you find what the failing nodes share and act on a label selector. A rack heatmap replaces the node cards.
- **Terminal:** a bastion shell. `kubectl get/describe/logs/top/events/cordon/uncordon/drain/scale/rollout/set env` with `-l rack=b03` and `--field-selector`, `kubectl exec -it <pod> -- bash` into a pod (ps, nvidia-smi, curl the health and metrics endpoints, the serving config), `ssh <node>` (dmesg, nvidia-smi -q, ipmitool, ps, ss), pipes into grep, head, tail, wc, sort, uniq and awk. Changes made there are graded like the levers.

- **Runbook levers:** scale replicas, change batch size, rolling restart, load shedding, gateway retry budget, roll back or promote a canary, cordon and drain a GPU node, local feature cache, impute bad features, revert the feature ETL, rotate pipeline credentials, retrain.
- **Investigate:** `kubectl get pods`, `nvidia-smi`, request traces, feature stats by region, model scores by segment and version, crash dumps, gateway stats by client.
- **Recent changes:** deploys and config changes from the last few days, each of which can be reverted.
- **SLOs:** an error budget for 99.9% of requests under 300 ms, burn-rate alerts, and a model quality SLO (estimated AUC of at least 0.90).

## Agent loops

Five agents run alongside you: an orchestrator, three specialists and a postmortem loop that feeds each incident's lessons back into the others. Each is its own module, and each runs its own observe → decide → act → verify loop on its own clock. Every agent has three modes: **Off**, **Advise** (the default: proposals wait for you to approve or dismiss them) and **Auto** (it acts on its own). The postmortem grades agent actions the same way it grades yours, so an agent that makes things worse costs you points.

| Module | What it watches | What it can do |
| --- | --- | --- |
| `agents/haproxy.js`: HAProxy availability | An HAProxy tier in front of the pods: health check (TCP, `httpchk /healthz`, or the `gpu_infer_probe.sh` external check), rise/fall, weights, roundrobin or leastconn | Switch to the GPU probe, put failing servers in MAINT, cut weight on a slow node (only if the rest of the fleet can take the load), drain a node that keeps failing, enable a stick-table retry budget, restore healed servers. It never takes more than half the backends out of rotation |
| `agents/hardening.js`: server hardening | Rotating scanners (nmap, trivy, kube-bench, lynis, Redis and gateway audits) and a CVE feed that publishes new vulnerabilities over time | Adds one security layer per loop, highest CVSS first: NetworkPolicy, sshd hardening, WAF with a body-size limit, Falco, cosign admission, mTLS, Pod Security. During an incident it freezes changes: anything that needs a restart waits, and a critical CVE gets a compensating control (a WAF virtual patch) instead |
| `agents/observability.js`: alert tuning | Every alert rule, scored against real user impact over the last hour: precision, recall, flapping, detection delay. Rules that are off still run in shadow mode | Adds a `for:` window to flapping rules, raises noisy thresholds, demotes rules that are still noisy to tickets, turns on shadow rules that caught an incident with no false positives, and downgrades another agent from Auto to Advise if its actions keep failing verification or it oscillates. SLO burn-rate alerts are protected |

| `agents/orchestrator.js`: orchestrator | User impact, every alert rule (including shadow rules), security signals, and the post-incident watches | Opens and classifies incidents (availability, security, model and data) and names a commander agent. In Auto it gates every other agent's automated changes: at most 5 in 10 minutes, no disruptive change within 5 minutes of another, and no hardening during a non-security incident unless critical. It pages you when nothing has helped after 8 minutes, and writes the incident report when the incident resolves |

| `agents/postmortem.js`: postmortem feedback | Every resolved incident, through the orchestrator's report | Writes what went well and what went badly, and turns each finding into a lesson the other loops enforce from then on (see below) |

### Postmortem feedback loop

Every resolved incident gets a review, and every finding becomes a lesson. In Advise you adopt each lesson; in Auto they're adopted at once.

| Lesson | Made from | How the loops enforce it |
| --- | --- | --- |
| Avoid | An agent action that made the incident worse | Held the next time the same signals fire |
| Needs approval | An agent action that did nothing, failed its check, or was undone by the regression guard | Waits for a human the next time |
| Learned fix | The on-call's fix, when the incident had a specific signal | Added to the incident's watch loop, so the orchestrator replays it on a recurrence |
| Detection | Specific rules that fired but weren't paging when the page found the incident | Switched on for good |
| Exempt | A fix the orchestrator held up although it worked | Skips the change budget and locks next time |
| For on-call | Human mistakes and blind spots | Shown in the report; the loops can't enforce these |

Lessons and watches last for the whole session. So if you fix *Catch-rate drop* by hand and then run it again, the orchestrator replays your fix itself. If a learned fix misfires on a lookalike incident, the next review turns it into a "needs approval" lesson.

The runtime also has a regression guard: if fleet-wide bad requests jump after a reversible HAProxy action, the action is undone at once and reported to the postmortem loop.

**PM-0001** is the postmortem of these agent loops' own failures while they were being built: nine defects found by the scenario sweeps and a browser click-through, none released. Its five generalisable fixes are listed as guardrail lessons.

### Incident reports and watch loops

When an incident resolves, the orchestrator writes a report: summary, key figures, how and when it was detected (and whether that was before you were paged), a timeline of agent and human actions, the commander loop's trace, remediation tasks, root cause and follow-ups. It also starts a **post-incident watch loop** on the incident's signal signature and switches those rules on. If the signature shows up again, the watch raises a recurrence alert and the orchestrator proposes replaying the fix that worked last time.

Three sample reports for security incidents from earlier in the week come with it (card testing through a leaked partner API key, a cryptominer loaded through a poisoned model file, and HTTP/2 request smuggling against HAProxy). Their watch loops run from the start. Reports can be copied as Markdown.

`agents/runtime.js` is the shared loop: scheduling, proposals and approvals, verification, the trace and the cards. Each card includes the scripts and config behind it (`haproxy.cfg`, the health-check scripts, scanner commands, Prometheus rules).

With every agent on Auto, the agents resolve *Intermittent 5xx*, *Tail latency*, *It won't come back* and *Rolling crashes* on their own, and in *Scaling makes it worse* they handle the dead GPU but leave the scaling to you. They have no playbook for the data and model scenarios, which still need a human.

With every agent on Auto, the orchestrator and its watch loops also contain all three security scenarios, usually before you are paged.

The HAProxy tier also adds two levers: the health-check type and the balance algorithm. Watch out for leastconn while servers are returning fast 500s.

## Scenarios

**Basic**

| Scenario | What's going on |
| --- | --- |
| Checkout surge | Traffic triples; new GPU nodes take about 12 minutes to arrive |
| Morning config push | Batch size 64 runs every pod out of GPU memory |
| Intermittent 5xx | A GPU has fallen off the bus but its pods still pass health checks |
| Catch-rate drop | An upstream column rename leaves a feature empty; infra looks green |
| Merchant complaints | A broken model passes a latency-only canary gate |
| Restarting pods | A memory leak in a new tokenizer |
| Slow but idle | Feature store brownout; more GPUs don't help |
| Quality slide | Training has silently failed for 3 days on expired credentials |

**Hard: needs debugging**

| Scenario | What you have to find |
| --- | --- |
| Tail latency | One thermally throttled node drags p99 while p50 looks fine |
| It won't come back | A metastable retry storm that outlives its trigger |
| Rolling crashes | A query of death walking through the fleet |
| Europe only | Training-serving skew in one region (amounts in cents) |
| Failed canary | A false alarm caused by Simpson's paradox in canary routing |
| Scaling makes it worse | A traffic surge plus a dead GPU on a node that was idle |

**Security: you are not paged straight away**

These start quietly. You get paged after 12 minutes, or sooner if a paging alert fires, so you can see whether the agents notice first.

| Scenario | What's going on |
| --- | --- |
| Card-testing bot | Extra traffic from one partner's API key |
| Busy GPUs, normal traffic | One node's GPUs are doing something besides inference |
| Pods keep reloading | Model reloads nobody asked for, coming from HAProxy |

The scenarios are deliberately open-ended, so try not to read the source first.

## Two cluster sizes

`main` opens on the 1,024-node fleet; the `small-cluster` branch opens on the 4-node cluster the game started with. Both have the size switch in the header, and the agent sweep gives the same result on both: with every agent on Auto, the same 7 scenarios resolve on their own, all grade A; on Advise, none do.

## Run it locally with Docker

The browser game needs no backend. The Docker stack adds a real one to practise against: HAProxy 2.9 in front of six mock model servers, a load generator, and a control service, behind nginx.

```sh
docker compose -f docker/compose.yml up --build
# open http://localhost:8088
```

Served that way, the page finds the stack's API and adds a **Live Docker stack** panel: the real HAProxy backend (state, weight, check result, req/s, errors, p99), runtime-API buttons (MAINT, Ready, weight), fault injection per container (dead GPU, thermal throttle, cryptominer, OOM crashes, crash now), the load rate, and a live health-check agent loop with Off / Advise / Auto. The containers also appear in the system graph. HAProxy's own stats page is at `/haproxy/stats`.

The mock servers reproduce the simulator's central trap: with a dead GPU, `/v1/score` returns 500 while the CPU-only `/healthz` stays green, so HAProxy keeps the server in rotation until the agent's deep probe takes it out.

To let the page's terminal run `docker ps` and `docker exec <container> <cmd>` (for example `docker exec score-3 nvidia-smi`), add the opt-in file, which mounts the Docker socket into the control service:

```sh
docker compose -f docker/compose.yml -f docker/compose.docker-exec.yml up --build
```

Anything that can reach the Docker socket can control Docker on your machine. The control service only allows exec in the stack's own containers and the web port binds to 127.0.0.1, but leave that file out unless you want the feature.

## Notes

Everything is simulated: traffic, latency, logs, the cluster, the scanners and the CVEs (the CVE numbers are made up). One tick is one minute of cluster time. GPU costs are approximate list prices.
