# Area XVI

Area XVI is an interactive demo environment for ML platform operations. It models a company's whole stack (a fraud-scoring API on a fleet of 1,024 A100 GPU nodes, or a 4-node cluster, with a gateway, HAProxy, an online feature store, training, a model registry, an LLM, a CDN and network edge, and a data lake) and demonstrates the situations teams meet most often: traffic surges, bad deploys, failing hardware, silent data breakage, model regressions, edge and DNS problems, ingestion drift and security incidents.

Teams use it to show stakeholders and customers what an incident looks like end to end, to compare how people and agent loops handle it (Off, Advise or Auto, with guardrails and verification), to walk new engineers through their platform's failure modes, and to demo on real files and a real Kubernetes API through the optional Docker stack. Start a scenario, follow the alerts, charts and logs, run investigation commands, revert changes or pull runbook levers, and once the system has been stable for 10 minutes a postmortem shows the root cause, what a strong response looks like, time to resolve, error budget burned and a verdict on every action, human or agent.

**Documentation:** [docs/](docs/README.md): [use cases](docs/use-cases.md), [demo playbook](docs/demo-playbook.md), [deployment](docs/deployment.md), [adapting it to your environment](docs/customize.md) and [architecture](docs/architecture.md). This README is the full feature reference.

It's plain HTML and JavaScript with no build step. The only dependency is three.js (r188, MIT), vendored in `vendor/three/` (core, OrbitControls, bloom post-processing and RoomEnvironment) and loaded only when you open a deck's 3D tab (World, Sun, Universe): `index.html`, one script per agent loop in `agents/`, the ML, NET and DATA decks in `ml/`, `net/` and `data/`, and the system graph, rack heatmap, terminal and live-stack panel in `ui/`. Serve the folder (`python3 -m http.server`) and open it, or use the hosted version on GitHub Pages. Opening `index.html` straight from disk works too, except the 3D tabs: browsers don't load ES modules from `file://`.

## The screen

The system graph fills the whole window, and everything else floats over it on windows at about 80% opacity, so the graph shows through:

- **Sidebar of collapsible sections:** status and SLOs, runbook levers, golden signals, agent loops, incident reports, recent changes, investigation tools, the live Docker stack. Each shows a one-line summary when closed. By default only one is open at a time (turn off **One at a time** to open several), and the arrow at the top shrinks the sidebar to a rail of icons. Inside a section, groups fold under small headings (only the first starts open), and Status has three views: **Overview**, **Request path** and **All signals**.
- **Inspector,** on the right.
- **Console dock** at the bottom, with tabs for **Ask the fleet**, the terminal, logs, the rack heatmap, the agent orchestration view and your responses. It starts collapsed to its tab bar: click a tab to open it, click it again to close it, or drag the top edge to resize it.

The graph re-centres in whatever space the panels leave, and on a wide screen nothing scrolls. On a phone the graph is full screen, and the panels, inspector and console open one at a time as bottom sheets from a bar along the bottom edge.

## Exploring the 3D views

The 3D views (SRE 3D, DATA World, ML Sun, NET Universe) can be explored hands-on. You fly a ship with W A S D; near anything, E inspects it and F scans it (in NET a scan runs the real console tool, so it counts as investigation). The running incident is your quest: reach the trouble, gather two clues (scans of glowing objects, helpful actions, or the oracle's hint for 10 XP), resolve it. Quest markers float over whatever is glowing, with arrows at the screen edge when it's behind you. XP comes from discoveries, clues and graded actions (fixes and helpful moves earn it, harmful moves cost it) and from the final grade; your level, title and codex of discovered objects are kept per deck in this browser.

## The ML deck

Press **ML** in the header (or open `#ml`) for the ML engineer's side of the same world, or **NET** for the network engineer's (see below). It has its own clock, incidents and grading, and the SRE deck keeps its state while you're away.

Everything in it is live, and every control changes the world. The models train in your browser on synthetic card transactions, and the labels are real: each transaction is fraud or not under a known rule.

| Tab | What you can do |
|---|---|
| **Sun** | The fraud model as a sun (three.js, with bloom), shaded with light physics: blackbody colour from a temperature field (granules, 4900–5750 K penumbral filaments with outward Evershed flow, a 3850 K umbra with umbral dots), per-channel limb darkening, sunspots as Wilson depressions with parallax, and faculae brightening toward the limb; a streaming corona. The surface is a turbulent plasma (domain-warped noise, magnetic veins, a limb that brightens) with a hair-like filament corona; Flare and activity loops follow dipole magnetic field lines (rho = L sin^2 theta, footpoints on opposite-polarity spots), sheared into S-shaped sigmoids, with a reconnection cusp during a flare's impulsive phase; X-class flares launch coronal mass ejections, decaying loops rain plasma back down. Sunspots are groups (leader, follower, smaller spots and pores sharing a ragged penumbra) that grow when their subsystem is in trouble. *131 Å* (the default) shows flaring plasma; *Visible* shows the photosphere as SDO/HMI sees it; *171 Å* and *131 Å* show the extreme-ultraviolet corona and flaring plasma. *Whole sphere* spreads the regions over the globe, *Facing view* puts them all on one side for screenshots; flares rise as twisting plasma loops. A glowing shell marks the alert threshold: flares that pierce it are alerts and erupt. Each flare rises from the zone of its most unusual feature (amount, velocity, geo…), zones brighten as they drive alerts, and the panel lists the latest eruptions. Every flare is one probabilistic outcome: a live transaction the model just scored. Its height and class (B, C, M, X) follow the predicted fraud probability, its colour the outcome against the alert threshold: caught fraud, false alarm, missed fraud or a correct pass. Click a flare to investigate it: probability, decision, the truth, how often transactions scored like it were really fraud, and its most unusual features. The flare spectrum counts all 3,000 live scores by outcome with a calibration plot; filter by outcome or probability band. Sunspots are the subsystems and flare red with the deck's alerts; HPO trials and training ranks rise as loops over their regions, and feature drift blows a solar wind. |
| **Overview** | Live AUC, catch rate and decline rate at the production threshold, drift, training throughput, fleet GPUs, feature freshness, pipeline health, LLM cost; event stream |
| **Compute & fleets** | A compact map of every node and GPU the ML org runs on, coloured by utilisation, with a per-node inspector (GPU util, memory, temperature, ECC; exclude a node or run diagnostics on it). Node pools (training A100s, LLM-serving H100s, ETL CPUs): GPU type, node count, autoscaling, spot share and monthly cost. Who holds the training pool right now, priority classes with preemption, GPU quotas for dev clusters and HPO, and the training job's resource requests (CPU per GPU, memory, `/dev/shm`, checkpoint interval, auto-resume) |
| **My cluster** | Your own private debug cluster (1–2 nodes, spot or on-demand, idle auto-stop) in an isolated namespace with read-only sampled data. A console with `nvidia-smi`, `kubectl get pods`, `profile` (torch profiler step breakdown), `py-spy dump`, `nccl-tests`, `dcgmi diag` (also against a fleet node), `df -h /dev/shm`, and `repro risk-encoder-v4 [--lr --prec --clip --warmup --workers]`, which reruns the production job from its last good checkpoint so you can try a fix there and then apply it to production |
| **Training** | A distributed run (`risk-encoder-v4`, 64 GPUs): loss, gradient norm, throughput; learning rate, warmup, clipping, precision, loader workers and the NCCL timeout, all hot-reloaded; per-rank GPU utilisation, temperature and ECC errors; exclude a node; resume from any checkpoint |
| **Snapshots** | Metadata snapshots of every stage of the training loop, never the weights: the data cursor at each shard (epoch, shard, offset, samples, tokens, dataset version), every N training steps (loss, grad norm, effective LR, loss scale, Adam moment norms, and per-tensor weight norm, grad norm, update ratio, non-finite count and a content fingerprint for all 76 tensors), each evaluation, each checkpoint write (a reference: URI, shards, manifest digest, whether it can be restored), each hot-reloaded config change and each event (NaN, rank excluded, resume, restart). Only the fields that changed since the previous snapshot are stored, with a full keyframe every K; numbers are re-recorded when they move past a relative threshold (exact, 0.1%, 1%, 5%), so a rebuilt value is never further off than the threshold. A timeline by stage, the delta and the rebuilt state of any snapshot, per-tensor tables, a comparison of any two, a search for the first bad snapshot (NaN, grad-norm spike, oversized update, config change, loss jump) with the last healthy one and the checkpoint to resume from, storage against keyframes-only and against copying the weights each time (about 2.2 GB a copy), and NDJSON export. Kept in localStorage `area16-snapshots-v1` (last 5 sessions) |
| **Ingestion & ETL** | Five sources (Kafka, SFTP, REST) with schema versions and contracts, the raw → silver → gold → feature store flow, ETL and materialisation jobs (run, pause, backfill), quarantine, schema mappings, and a form to onboard a new source |
| **Data lake** | Cultivate the lake: compact small files, vacuum, dedupe, partition, set retention, move to the cold tier, drop orphans; size, cost and possible savings |
| **Feature store** | Lifecycle (draft → staging → production → deprecated → archived), version pinning, freshness against SLA, PSI drift per feature, train-serve skew, which models read each feature |
| **Models** | Registry with lineage (data snapshot → feature view → commit), canary at 10% with a live comparison, promote, roll back, archive; ensemble members with live AUC, weights, retraining, fixed weights or stacking |
| **HPO** | A sweep over 17 optimizers (AdamW, Adam, NAdam, RAdam, AMSGrad, RMSprop, SGD + momentum, Lion, Muon, Adafactor, ADOPT, Schedule-Free AdamW, Shampoo, SOAP, Prodigy, LAMB, Sophia) plus learning rate, weight decay, batch size, schedule, warmup and β₂ (conditional on the optimizer). Ten methods: random, grid, Sobol, GP Bayesian optimisation (Matérn-5/2 ARD, EI / UCB / PI / joint Thompson sampling, kriging believers for parallel trials), SMAC (random-forest surrogate), TPE, CMA-ES, HyperBand, BOHB and PBT (weight inheritance), with ASHA or median pruning for the rest. Trials follow learning curves and are judged only by intermediate evaluations. Learning curves with rungs, the method's current reasoning, an optimizer leaderboard with optimizer-state memory, importance, the cost/quality Pareto front, parallel coordinates, a regret benchmark of every method, and applying the winner to the training run (engine `ml/hpo.js`, tab `ml/hpoui.js`) |
| **LLM** | `risk-copilot`: dense 13B or MoE 8×7B, bf16/int8/int4 weights, KV cache dtype, context window, history in the prompt, prefix caching, speculative decoding, 2:4 sparsity, router aux loss and capacity factor; memory against 2× H100, time to first token, time per output token, cost per 1k requests, quality, expert load |
| **LLM weights** | The `risk-copilot` checkpoint layer by layer: per-layer precision (bf16, fp8, int8, int4), RTN, GPTQ or AWQ with a group size, residual scaling, layer skipping, expert ablation, a LoRA adapter. Each layer's tensors with shapes and sizes, the weight distribution before and after quantisation, and the signal-to-noise ratio measured on sampled weights for every method. A **self-quantisation agent** (off, advise, or auto) observes memory and quality, picks the layer whose next precision step costs the least quality per GB, quantises and calibrates it, and verifies against a quality floor, reverting and pinning the layer when the check fails |
| **Agents** | Six agent loops on the ML platform: a training guardian (bad GPUs, divergence, crashed runs, slow data loaders), a drift watcher (opens a retrain experiment when production falls behind, never promotes), a pipeline doctor (failing jobs, breaking schema changes, train-serve skew), a model monitor (broken ensemble members, losing canaries, models that look too good to be true), a compute steward (runaway HPO, starved production jobs, training on spot) and an LLM tuner (KV-cache OOM, prompt cost and latency, router collapse). Each is off, advise (proposes and waits for you) or auto. An orchestrator caps automatic changes at 5 per 10 minutes, keeps agents from changing the same target within 5 minutes, holds high-risk changes for a human, and can freeze everything; every change is verified a few minutes later and undone or escalated if it did not help |
| **Experiments** | The test → deploy → verify loop. Train a candidate in the browser (model, data window, size, hyperparameters), evaluate it on fresh holdout data against production (overall AUC, six slices, calibration, a leakage check), pass or fail the gates you set, register it, canary it on live traffic for as long as you choose, then promote it if its live lift clears the bar or roll it back. Sweeps train three variants and deploy only the best one that passes. In advise mode the loop waits for you before the canary and before promoting |
| **Simulate** | Build your own scenarios: fraud-pattern shifts, copilot demand surges, small-file explosions, spot moves, dev-cluster floods, the weekly retrain, plus every known incident. Inject now or in 3–20 minutes, stack them, clear them, or run a game day (holiday peak, bad-data Monday, budget crunch, copilot launch day) and watch live AUC, catch rate, throughput and LLM memory. Nothing here is graded |
| **Debug** | AUC by slice (with the canary alongside), a threshold slider with a confusion matrix, a calibration diagram, permutation importance, and a what-if scorer for a single transaction, and **Show the math**: the same transaction traced through every number the production model computes (raw → engineered → standardised features, each weight × input, hidden units, every boosted stump's branch and leaf, each ensemble member's log-odds and weight, down to the final probability). Models also shows the real parameters of each registered model: edit logistic-regression weights, view MLP weight matrices and boosted stumps, quantise any model to int8, int4 or int2, evaluate on live traffic and register the result. LLM shows how every figure (memory, KV cache, latency, cost, replicas) is computed |
| **Notebook** | Jupyter-style cells. The **JavaScript** kernel is built in and works offline; the **Python** kernel is real CPython with numpy (Pyodide, about 10 MB, loaded on first run from a CDN). Both reach the live world: sample traffic, train, evaluate, register a model, then canary and promote it. The JS kernel also has `ml.explain`, `ml.quantize`, `ml.evalLive`, `ml.weights` (layers, sampled weights, quantise, SNR, the agent), `ml.dev(cmd)` and `ml.fleet()` |

### ML incidents

| Group | Incident | What is going on |
|---|---|---|
| Training | Training run stalled | One GPU has an uncorrectable ECC error and hangs an allreduce; every other rank reads 100% while waiting |
| Training | Loss went NaN | 10× learning rate, no warmup or clipping, fp16 overflow; the newest checkpoint is already poisoned |
| Training | GPUs at 30% | Streaming appends left 2.1M tiny files; the data loader is the bottleneck |
| Training | HPO burning the budget | lr range up to 1.0 with no early stopping; the weekly retrain is starved |
| Training | Can't resume | A preempted checkpoint upload plus a 3-day lifecycle rule deleted the rest |
| Data | Catch rate sliding | Covariate drift plus a new card-testing pattern (concept drift); retrain, canary, promote |
| Data | Velocity frozen | The online store hit maxmemory; materialisation fails, so velocity features are hours stale |
| Data | Null storm | An upstream producer changed `mcc` from INT to STRING without a compatibility check |
| Models | Too good to be true | v8 learned a label-derived feature (`cb_30d`): 0.997 offline, and it catches nothing live |
| Models | Great offline, bad online | Feature v4 serves amounts in cents; the model was trained in dollars |
| Models | One bad member | An archived feature id was reused, so one ensemble member reads unrelated numbers |
| Models | Fine-tune regression | A fine-tune on fraud-ring cases forgot everything else; it is on canary |
| Compute | Spot reclaim storm | The training pool moved to 70% spot; every reclaim kills the 64-GPU job, and checkpoints every 2,000 steps lose more than they gain |
| Compute | Retrain stuck pending | Five dev clusters (three idle) plus HPO fill the pool, and prod-retrain has dev's priority without preemption |
| LLM | Expert collapse | Router fine-tuned without the load-balancing loss; two experts take 78% of tokens |
| LLM | Copilot bill tripled | The prompt now carries the full 90-day history with prefix caching off |
| LLM | Copilot OOM at long context | A 32k context with a bf16 KV cache no longer fits in 2× 80 GB |

## The NET deck

Press **NET** in the header (or open `#net`) for the network engineer's side. You run the edge for six customers, and **each customer has its own CDN distribution** on the anycast network: their custom domain, certificate, TLS profile, cache rules and WAF. Clients reach eight POPs by anycast. Cache misses go to three origin regions that every customer shares, so one customer's misses or attack traffic can slow everyone. You also own DNS and the pipes customers send their data through. It has its own clock, incidents and grading, and pauses while you're on another deck.

| Tab | What you can do |
|---|---|
| **Universe** | The network as three spiral galaxies of solar systems (three.js), each system in its own heliosphere that glows amber or red with its health, joined by hyperlanes carrying routed, customer and backbone traffic, with live traffic: requests fly from user swarms in each region to the POP their anycast route picks, cache hits bounce straight back, misses go through the reverse proxy station to an origin, and failures and blocked attack traffic burst where they die; drains and BGP changes reroute the flow, and POPs swell with load. Office network: every subnet in IPAM is a system, its gateway the star and each address in use a planet on an orbit set by its host number, coloured by interface state and reachability probes. Edge: one system per anycast region with its POPs and origins, and the edge reverse proxy as a ring station with a beam per route. Customers: each customer's distribution, certificate, WAF, proxy routes and feeds in orbit. Tunnels are wormholes between systems: a down tunnel flickers red. Click anything for its details and actions. |
| **Tunnels & proxy** | Five tunnels with endpoints, inner networks, encapsulation overhead and the MTU that leaves: the Marlow IPsec site-to-site (IKE proposal), WireGuard between origin regions (keys, handshakes, keepalive), GRE to the DDoS scrubbing centre (divert during a flood), a VXLAN segment stretching the ingest VLAN, and the on-call WireGuard remote-access VPN. The edge reverse proxy's routes: host and path to an upstream pool, Host header, client IP forwarding (X-Forwarded-For), WebSocket upgrade, read timeout, bypass. Console: `wg show`, `tunnels`, `proxy routes`, `proxy-log <customer>`, a WebSocket handshake with curl. |
| **Overview** | Edge availability, request rate, cache hit ratio, p95, origin load, attack traffic blocked, DNS and DNSSEC health, certificates, feeds; an edge map of client catchments, POPs and origins; customer health; event stream |
| **Customers & CDNs** | Each customer's distribution: domain and CNAME, who hosts their DNS, resolvers holding stale answers, certificate and renewal, TLS profile, HSTS and mTLS; cache TTL, cache-key rules (query strings, authenticated requests), origin shield and purge; WAF mode, per-IP rate limits, bot management, under-attack mode, the top request signatures with a block button, null routing; the portal view the customer sees with their scoped API token; their data feeds |
| **Edge & BGP** | The anycast edge on a spinning globe (also on the Overview): POP pillars sized by load and coloured by state, catchment arcs with requests flying along them (red: clients landing far from home), POP → origin links. Drag to turn it, click a POP to drain or withdraw it. Below it, every POP's BGP state, load and router config version (roll back, drain, withdraw, announce); origin regions with health checks, weights, utilisation and scale-out |
| **DNS** | The zones we host, with editable records, an add-record form, change history with revert, what resolvers currently see for each customer domain, the legacy-LB proxy and public-resolver flush, and DNSSEC (KSK, DS at the registrar) |
| **Security** | Certificates across customers, TLS profiles (the edge default and per-customer overrides), WAF across customers, and posture: the public ingest bucket, cached private responses, global under-attack mode |
| **Customer data** | Seven feeds bringing customer data into the lake: SFTP with an allowlist, signed webhooks with rotating secrets, an S3 drop bucket (Block Public Access, PII tokenisation), PrivateLink, an IPsec VPN with IKE proposals, Kafka with mTLS, and an HTTPS API |
| **Network** | The routers, switches and servers behind the ingest edge, configured like real gear through an IOS-style CLI and forms that write the same commands. **Topology** is computed from the configs: links, VLANs over trunks, port channels, OSPF adjacencies, 19 reachability probes (customers in, servers out, management SSH, syslog, NTP, DHCP) and a packet tester that walks a packet through routing, ACLs and NAT and back. **Devices**: interfaces (static IP, secondary, DHCP, shutdown, speed, duplex, MTU, TCP MSS), switchports (access, trunk allowed and native VLANs, voice VLAN, port security, portfast, BPDU guard, EtherChannel LACP/PAgP/static), VLANs and SVIs, static routes, OSPF (networks, areas, passive interfaces, costs, timers, default origination, redistribution), BGP neighbours, standard and extended ACLs with hit counts, NAT (PAT, static, port forwards), DHCP pools, exclusions and relays, HSRP, and services (SSH and RSA keys, users, enable secret, vty lines, NTP, syslog, SNMP, banner, CDP/LLDP, spanning tree). **CLI**: a terminal per device with exec, privileged and config modes, abbreviations, `no`, `do`, `?`, `show … \| include/section/begin`, `ping`, `traceroute`, `write memory` and `reload`. **Addressing**: subnet calculator with binary, subnet splitting, VLSM planner (one click turns a row into a VLAN, gateway and DHCP pool snippet), route summarisation, IPAM with next free address, and static IPs for every server. **Config store**: running vs startup vs versioned backups (author and message), diff, restore, approve a baseline, export and import `.cfg`, a backup collector; kept in browser storage between visits. **Compliance**: golden rules per device with one-click fixes. The ingest link's security group, MSS clamp and MTU live here too |
| **Deploy** | Change config for many customers at once. Groups (built in: all, regulated, APIs, web and media, Enterprise, DNS hosted by us; plus your own) and templates (regulated baseline, API edge, static site, under attack, TLS 1.3 only; plus your own) over TLS profile, HSTS, WAF, rate limit, bot management, cache TTL, cache key, authenticated-request caching and origin shield. **Auto-config** recommends settings per customer from what it is. The plan shows every change per customer with risk checks (breaks kiosks or API clients, TLS 1.0 on a regulated customer, caching private data, origin load) and a forecast of extra origin misses; high-risk plans need an explicit override. Rollouts go in waves (canary on the smallest customer, one at a time, or all at once), each wave baked behind a health gate on success ratio and p95, with automatic rollback. Bind a template to a group as a policy to see drift and **Enforce** it to correct drift automatically. Edge config versions go to POP groups the same way: a canary POP first, halted and rolled back if it stops announcing anycast |
| **Agents** | Eight agent loops: an edge guardian (per-customer rate limits, bot rules and signatures against floods), a cache tuner (cache-busting keys, cached private responses), a routing watcher (POPs that stop announcing, dead origins with paused health checks, hot origins and POPs), a DNS sentinel (reverts a change that mis-points a customer, repairs DNSSEC), a cert & TLS warden (renewals, fixing CAA first; regulated customers off TLS 1.0) and a feed doctor (SFTP allowlists from signed tickets, rotated webhook secrets, IKE proposals, MSS clamping, public buckets), a config steward (backs up every change, writes running configs to startup once they have run cleanly, fixes drift from the golden rules, restores the approved version when a reload lost config) and a network doctor (aligns OSPF MTUs and timers, re-adds VLANs a trunk pruned, parks the port of a host that duplicates an address, re-targets a port forward, inserts a narrow ACL permit for a required flow; never removes an ACL or reloads a device). Same off/advise/auto modes, orchestrator and verification as the ML deck. Edge-wide moves (global under-attack mode, the global TLS default, purge-all, null routes) are never automated |
| **Simulate** | Floods and surges on any customer, cache busting, POP withdrawals, origin failures, certificates about to expire, a TLS default change, device-config drift (telnet re-enabled, a public SNMP community, an unused port left on, an unsaved change), plus every known incident; now or later, stacked, or as a game day (Black Friday, Patch Tuesday, compliance audit week, change window gone wrong, DNS has a bad day), with availability, worst customer, origin load, network probes and attack traffic charted. Not graded |
| **Console** | `dig` (types, resolver regions, DNSSEC), `curl -sv` with cookies, `openssl s_client`, `traceroute --from`, the BGP looking glass, router config history, `waf top`, and logs for ACME, SFTP, webhooks and IKE, `s3 status`, `ping -M do -s`, `tcpdump` |

### NET incidents

| Group | Incident | What is going on |
|---|---|---|
| Edge & CDN | L7 flood on Quanta Games | An uncacheable HTTP flood on one customer saturates the shared origin; a JavaScript challenge would break their game clients |
| Edge & CDN | Orbital cache hit ratio 4% | A deploy added a random query parameter, and the cache key includes the full query string |
| Edge & CDN | Europe routed to Tokyo | A router prefix-list typo at Frankfurt stopped it announcing the anycast /24 |
| Edge & CDN | Origin down, traffic still sent | us-east lost its gateway route while its health check was still paused from maintenance |
| DNS | Helios API unreachable after DNS change | A CNAME pointed at a decommissioned LB with a 24-hour TTL; reverting doesn't clear resolver caches |
| DNS | SERVFAIL for a third of users | A KSK rollover removed the old key before the registrar had the new DS |
| Security | Kestrel certificate expired | Their CAA record allows only DigiCert, so ACME renewal failed for 30 days |
| Security | TLS 1.0 on a bank | The edge default was set to compat for one customer's kiosks; regulated customers inherited it |
| Security | Patient data in the cache | Authenticated responses were cached without the session in the key; cached objects outlive the fix until you purge |
| Security | Customer upload bucket is public | A terraform change turned off Block Public Access on an ingest bucket |
| Customer data | Northwind files not arriving | Their egress IP changed; a scanner is also knocking from another address |
| Customer data | Helios webhooks rejected | They rotated their signing secret on schedule |
| Tunnels & proxy | Europe 5xx on cache misses | A quarterly WireGuard key rotation updated only us-east; eu-west still expects the old public key, so the tunnel that carries cache fill and database reads is down |
| Tunnels & proxy | Quanta matchmaking disconnects | A proxy route migration rebuilt `/ws` from a template that drops the hop-by-hop Upgrade and Connection headers; every WebSocket handshake gets 400 |
| Tunnels & proxy | Northwind customers rate-limited | A shared header policy stopped forwarding X-Forwarded-For; Northwind's per-client rate limiter sees six proxy IPs and returns 429 |
| Customer data | Marlow VPN down | Their firewall upgrade changed the IKEv2 proposal (DH group 20) |
| Customer data | Kestrel uploads hang | A security-group change dropped ICMP fragmentation-needed: a path MTU blackhole |
| Network | SFTP uploads fail intermittently | A new build agent cloned from the SFTP server's image kept its static IP; ARP flaps between the two |
| Network | Everything behind the core lost the internet | Jumbo frames on one end of the routed core link: OSPF stuck in EXSTART on an MTU mismatch |
| Network | Ingest rack fell off the network | `switchport trunk allowed vlan 40` without `add` pruned every other VLAN from the uplink |
| Network | Central logging and NTP went silent | A new outbound ACL on the servers VLAN allowed DNS and SSH only; removing it undoes the security change |
| Network | Core switch rebooted, INGEST gateway gone | The gateway SVI was never written to startup-config; restore it from the config store and save |
| Network | Customer SFTP refused after a server migration | The server moved to a new address; the port forward still points at the old one |

## The DATA deck

Press **DATA** in the header (or open `#data`) for the data engineer's side: heterogeneous ingestion into one lake. Fifteen sources are shaped like the real ones, each with its own format, delivery and quirks: the X API v2 filtered stream (NDJSON), Reddit listings, the Instagram Graph API, the YouTube Data API v3 with its 10,000-unit daily quota, the TikTok Research API, an S3 bucket of contract PDFs with a Textract OCR fallback, a SharePoint drive through Microsoft Graph, S3 video uploads through MediaConvert and Whisper, podcast RSS, the Zendesk incremental export, Stripe webhooks (at-least-once), Salesforce Bulk API CSV, Postgres CDC through Debezium in Avro, a partner SFTP CSV, and the GA4 BigQuery export. Every minute each source emits real sample payloads, which go through that source's settings (encoding, OCR, decoders, dedupe, PII redaction) and its mapping to a canonical model. Conformance, drift and errors are measured on those records, not assumed. The deck has its own clock, incidents and grading.

| Tab | What you can do |
|---|---|
| **World** | The lake as a terraformed 3D world (three.js, with bloom). Terrain, terraces, islands, towers and the spire carry procedurally generated rock, hull-panel and bark textures (normal and roughness maps); the system's star hangs in the sky with its own filament corona. The lake is real-looking water: drops, waterfalls and your ship send out interfering ripple trains with crest highlights and Fresnel reflections; click the water to drop a stone. carved bronze, silver and gold terraces with groves, waterfalls and cliff lights around a central spire, under a nebula sky with ranges on the horizon. Fifteen sources on islands grouped by platform family stream records (red ones fail the contract) into bronze towers; silver and gold sit on terraces above with lineage arcs between them; the eight agents fly as drones to whatever they last changed. Tower height follows row count, caps turn amber or red for small files, duplicates, staleness or PII. Click a source or table for its details and actions; search, tour, labels. |
| **Overview** | Conformance (weighted by volume), ingest rate, worst source, open findings, quarantine, lake size, YouTube quota, your mounted data; a flow diagram from every source through bronze and silver to the gold data products, with failing paths in red |
| **Sources** | Every source's raw payload, last batch (rejected records and why, duplicates, PII), and its mapping: each canonical field's payload path and transform, editable, with the first parsed value and error count. Settings per source: encoding, PII redaction, writer batching, dedupe on the natural key, OCR for documents, decoders and constant frame rate for video, backfill, cursor and poll interval for YouTube. Replay quarantine, pause, re-run auto-config |
| **Mount your data** | Bring your own files (see below). They are grouped into proposed feeds by folder and record shape; review each feed's model and mapping, change any field, then ingest it as a source |
| **Auto-config** | For every source, what auto-config would change now: the payloads are profiled field by field (types; timestamp notation: ISO with Z or offset, no offset, epoch seconds, ms or µs, RFC 2822; number notation: 1.2K, 1.240,50, $9,000, minor units; encodings; language codes), matched to a canonical model and turned into a mapping with transforms. Apply one or all. The canonical models and transforms are listed |
| **Consistency** | Cross-platform consistency: a matrix of social platforms × canonical fields (coverage, transform, errors), every source's timestamp as sent, as interpreted and as stored in UTC, engagement per platform (a platform without shares makes totals under-count), and language codes against BCP-47 |
| **Lake** | Bronze, silver and gold tables: rows, files, small-file share, size, freshness, duplicates per 1,000, PII rows, mojibake and completeness gaps. Compact, dedupe, rebuild, purge PII, move to cold tier, or drop |
| **Quality** | Findings from the checks (conformance, schema drift, new fields, duplicates, freshness against the source SLA, UTC timestamps, cross-platform engagement, PII, encoding, small files, gold completeness, API quota) with one-click fixes, the quarantine per source with replay, and the pipeline log |
| **Explore** | Pick a dataset (gold.customer_360 → churn features, gold.daily_signals, or any folder you mounted) and a target. Profile every column (type, missing, distinct, moments, skew, distribution, lineage). A correlation matrix with four measures (Pearson, Spearman, an information coefficient from mutual information that also sees U shapes, and a mixed measure using Cramér's V and η for categorical columns), cluster-ordered; click a cell for the pair inspector: scatter with least-squares and binned-mean lines, target rate per decile with Wilson intervals, class densities, contingency tables or group means, with r and its CI, ρ, AUC, Mann–Whitney, Cohen d, χ², ANOVA. Cross-correlation of two time series over ±30 lags with the ±1.96/√n band and prewhitening (differencing, or detrending plus weekly seasonality), the lag it finds turned into a feature in one click, and the autocorrelation. PCA with a scree plot, the Kaiser count, the participation ratio, PC1 × PC2 coloured by the target, and loadings |
| **Features** | Every candidate with its signal (AUC or r), mutual information, Benjamini–Hochberg q, its most correlated partner, VIF, missing share, shape and flags (leak, too predictive, identifier, constant, missing, skewed, non-linear, redundant, shared trend, upstream source failing), and an automatic keep/drop decision with the reason; override any of them. Build features: log, sqrt, z-score, winsorise, squared or absolute distance from the centre (for U shapes), quantile bins, missing indicators, ratios, products, differences, frequency and out-of-fold target encoding (an in-sample version shows what leakage does), age and date parts, and lags, rolling means, differences and percent change for time series; suggestions come from the flags and from the lags the cross-correlation finds. A model check fits regularised logistic regression (or least squares) with stratified 5-fold (or forward-chaining) cross-validation: CV metric ± sd, train gap, log loss, ROC against production, standardised coefficients, permutation importance and greedy forward selection. A registry versions feature sets (features, recipes, target, CV score, who and why) in the browser, with diffs, promotion to production, a feature-store style spec and JSON export |
| **Lab** | Pre-register a hypothesis, then run Welch t, Mann–Whitney U, Kolmogorov–Smirnov, χ², one-way ANOVA, Pearson or a permutation test, with the formula, statistic, p on a log meter, effect size with its interval and assumption checks. Screen every feature against the target with Bonferroni and Benjamini–Hochberg, and add pure-noise columns to watch false discoveries appear. A confounding check stratifies an exposure by a third variable and compares crude and adjusted effects (the churn data contains a Simpson's paradox: discounts look harmful overall and help inside every plan). Bootstrap any statistic, test Granger causality in both directions with F-tests and AIC, and size an experiment with the power calculator. Results go to a lab notebook marked confirmatory or exploratory, exportable as Markdown or JSON. A counter tracks how many tests you have run and the chance at least one is a false positive |
| **Agents** | Eight agent loops that keep formats consistent, the lake clean and the production feature set honest: a schema sentinel (re-infers a mapping when a mapped path disappears), a format normaliser (epoch units, offsets, number notation, encodings), a doc & media worker (OCR for image-only PDFs, decoders and CFR for new codecs), a lake quality guard (dedupe at ingest and in silver, replays, rebuilds), a lake janitor (batching, compaction), a PII guard (redaction on, purge and rebuild gold; purges always wait for a human) an API budget keeper (pauses backfills, incremental cursors; never adds API keys) and a feature curator (takes leaks, identifiers, constants and duplicates out of the production feature set as a new version, verified by cross-validation and rolled back if the score falls; serves the last good snapshot of features whose source is failing). Same off/advise/auto modes, orchestrator and verification as the other decks |
| **Simulate** | Break sources the way real platforms break: renamed fields, millisecond timestamps, timestamps without offsets, compact numbers, an encoding change, scanned PDFs, HEVC uploads, retry storms, volume surges and outages, a backfill, redaction switched off, a writer that stops batching, a leak, duplicates or an identifier shipped to the production feature set, plus every known incident; now or later, stacked, or as a game day (API changelog day, quarter-end documents, launch week media, privacy review, feature review). Not graded |

### Mount your own data

Three ways in, all parsed in the browser with no libraries and nothing uploaded:

- **The repo's `mount/` folder.** Put files in `mount/<feed-name>/` and serve the repo (`python3 -m http.server`, or the Docker stack). The tab lists the folder and re-checks it every 5 seconds; new or changed files are re-ingested. With Docker, point it at any folder: `DATA_DIR=~/exports docker compose -f docker/compose.yml up`, mounted read-only at `/mount/`. Files you add are ignored by git except the bundled samples.
- **Mount a folder…** (Chrome and Edge) reads any folder on your machine directly and watches it while the page is open.
- **Drop** files or whole folders on the tab, or choose files.

Formats: PDF (text layer, metadata, scanned detection), DOCX, XLSX, PPTX, CSV/TSV (any delimiter, Windows-1252 detection), JSON, NDJSON, X/Twitter archives (`tweets.js`), Reddit and YouTube API JSON, Avro (schema), Parquet (schema and row count), MP4/MOV (codecs, resolution, fps, variable frame rate), MP3, WAV, PNG/JPEG/GIF (EXIF), WebVTT/SRT, RSS, EML, HTML. The samples in `mount/` mirror real exports, including a Stripe event retried twice, a scanned invoice with no text layer, a vendor CSV in Windows-1252 and a header-only HEVC clip with a variable frame rate.

### DATA incidents

| Group | Incident | What is going on |
|---|---|---|
| Schema | X engagement went blank | X renamed `retweet_count` to `repost_count`; shares is optional, so nothing failed, it just went null |
| Documents | Contracts search returns nothing | Procurement started scanning paper contracts: image-only PDFs with no text layer |
| Media | Uploaded videos stuck in processing | Phones upload HEVC with a variable frame rate; the profile only decodes H.264 |
| Formats | TikTok posts dated year 58,000 | The Research API moved `create_time` to epoch milliseconds |
| Formats | Vendor names full of Ã© | The partner moved its CSV from Windows-1252 to UTF-8 without notice |
| Formats | YouTube views will not parse | The fallback endpoint returns compact numbers like 1.2M |
| Quality | Revenue double counted | Stripe retried webhooks while dedupe on event id was off |
| APIs | YouTube quota about to run out | A backfill with full `search.list` polling burns 100 units per call; extra API keys break the terms |
| Privacy | Phone numbers in the brand dashboard | A sentiment config turned PII redaction off on two social sources; gold needs a purge and rebuild |
| Lake | Bronze queries take minutes | The X writer flushes per message: millions of tiny files |

## The flight deck

The whole page is styled as a spacecraft console drifting through a star cluster:

- **Sky:** about 5,000 stars on a sphere around you, with a tilted galactic band and nebulae. They turn with the camera, so the slow spin feels like drifting. When the camera swings or flies to a target, the stars streak into warp lines.
- **Instruments:** the windows are glass panels with corner brackets and faint scan lines, set in a HUD typeface (Chakra Petch). Along the bottom of the graph run a heading tape and a pitch and zoom readout. A radar scope shows the whole system from above, with blips for faults, and clicking a blip flies to that node.
- **Targeting:** hovering a node shows rotating brackets. Selecting one locks on with a ring and a status readout, and every click sends out a ripple.
- **Physics:** labels float and lean away from your cursor, and buttons lean toward it.
- **Boot sequence:** a short boot runs once per session (click or press any key to skip), then the windows slide into place. Everything starts minimized: the sidebar is a rail of icons, the inspector opens when you select something, and the console shows only its tabs.

Reduced-motion settings turn off the boot sequence, warp, twinkle and drift.

**First visit:** a one-minute guided tour follows the boot sequence. A spotlight moves across the graph, the controls, the scenarios, the panels, the inspector, the console, Ask the fleet and the agents. Next/Back, arrow keys, Skip or Esc at any point. It ends with a choice between starting a first incident and exploring on your own. Returning visitors never get it automatically; anyone who visited before the tour existed gets a small "Take the tour" toast once. The **?** button in the header replays it.

## What you can do

- **System graph, in 3D:** every service, pod, GPU node, rack, alert rule, security layer, agent loop, incident and lesson as one glowing force-directed network (about 2,700 nodes in the fleet), laid out in three dimensions in a Web Worker and drawn with a perspective camera. Drag to rotate (or use the arrow keys), Shift-drag to pan, scroll or pinch to zoom; it spins slowly until you touch it. Nearer nodes are bigger and brighter, and labels show for the nearest ones only (or all, or none). Labels float: each springs toward its node, drifts a little, pushes overlapping labels aside, and a moving cursor blows labels out of its way; they settle back when it passes, a leader line ties a displaced label to its node, and clicking a label selects its node. It opens in **Layers**, one floor per tier stacked top to bottom: edge traffic; serving and inference (the 1,024-node fleet); the **training fleet** (2 pods × 4 racks × 16 nodes of 8×H100 on InfiniBand, with a scheduler, the nightly train_daily, a hyperparameter sweep, an eval harness and a checkpoint store); the **data lake** (Kafka ingest, raw, silver and gold zones and their tables, an Iceberg catalog and 48 object-storage nodes); features and pipelines (the feature store, ETL and a Spark cluster); security and alerting; and the control plane of agents and incidents. Data-lake and training failures (a bad ETL rename, expired credentials) show on the tables and nodes they hit. **3D** mixes the tiers into one cloud, and **2D** is still there. Particles are requests and red ones failed; search with `status:bad`, `cluster:security`, `type:pod`.
- **3D: asteroid belts.** The *3D* view is a three.js space you float through with W A S D (toward where you look; drag to look around). It keeps the force layout, and every service, pod and GPU is a small tumbling asteroid (instanced, mesh-processed rock shapes; `ui/meshops.js`) glowing in its status colour. Each cluster trails a belt of dust, requests are shooting stars with fading tails (red ones failed), and a Geminid-like shower streams from one radiant, heavier while something fails. A ring drains with the error budget. Each belt is filled with tumbling debris, Q / E move down and up, and an on-screen W A S D pad works with a mouse or touch. Near a rock, **E** inspects it (it opens in the inspector, and the camera rides along with it) and **F** scans it; clicking works too, and the inspector's selection flies you there. *2D* and *Layers* stay flat canvas views.
- **Ask the fleet:** a prompt tab in the console. Ask in plain English ("what is wrong?", "how is the training fleet?", "show the data lake", "what do the agents suggest?") and it answers from the live state, including what the failing nodes share. Tell it to act ("drain the unhealthy nodes", "drain batch B7", "scale to 2000", "roll back", "rotate the data-lake credentials", "approve 1", "agents auto") and it shows the equivalent terminal command or lever and runs it only when you say yes, so it's graded like doing it yourself. It's a small intent parser, not a language model, so it works offline.
- **Inspector:** click anything in the graph to inspect it, then drill down zone › rack › node › pod (a rack shows its 32 nodes as cells, a node its pods). Each level has its state and buttons to look (`nvidia-smi`, `dmesg`, logs, metrics, describe, open a shell) and to change things (cordon, drain, quarantine a node, a rack or a GPU batch). The buttons run terminal commands, so they're graded like the levers.
- **Orchestration view:** how the agent loops coordinate. A graph shows signals flowing into the orchestrator, the commander it named, the changes it's holding, escalations to you, each loop's changes and the postmortem's lessons flowing back; a timeline has a lane per loop with every observe, decide, act, verify and hold step.
- **Fleet:** 4 zones × 8 racks × 32 nodes, each with a zone, rack and GPU-batch label, about 1,500 replicas and 115k req/s. Hardware and security incidents break a failure domain (a GPU batch, a rack, a spare rack), so you find what the failing nodes share and act on a label selector. A rack heatmap replaces the node cards.
- **Terminal:** a bastion shell (`ssh <node> -- <cmd>` runs one command). `kubectl get/describe/logs/top/events/cordon/uncordon/drain/scale/rollout/set env` with `-l rack=b03` and `--field-selector`, `kubectl exec -it <pod> -- bash` into a pod (ps, nvidia-smi, curl the health and metrics endpoints, the serving config), `ssh <node>` (dmesg, nvidia-smi -q, ipmitool, ps, ss), pipes into grep, head, tail, wc, sort, uniq and awk. Changes made there are graded like the levers.

- **Runbook levers:** scale replicas, change batch size, rolling restart, load shedding, gateway retry budget, roll back or promote a canary, cordon and drain a GPU node, local feature cache, impute bad features, revert the feature ETL, rotate pipeline credentials, retrain.
- **Investigate:** `kubectl get pods`, `nvidia-smi`, request traces, feature stats by region, model scores by segment and version, crash dumps, gateway stats by client.
- **Recent changes:** deploys and config changes from the last few days, each of which can be reverted.
- **SLOs:** an error budget for 99.9% of requests under 300 ms, burn-rate alerts, and a model quality SLO (estimated AUC of at least 0.90).

## Agent loops

Seven agents run alongside you: an orchestrator, five specialists and a postmortem loop that feeds each incident's lessons back into the others. Each is its own module, and each runs its own observe → decide → act → verify loop on its own clock. Every agent has three modes: **Off**, **Advise** (the default: proposals wait for you to approve or dismiss them) and **Auto** (it acts on its own). The postmortem grades agent actions the same way it grades yours, so an agent that makes things worse costs you points.

| Module | What it watches | What it can do |
| --- | --- | --- |
| `agents/haproxy.js`: HAProxy availability | An HAProxy tier in front of the pods: health check (TCP, `httpchk /healthz`, or the `gpu_infer_probe.sh` external check), rise/fall, weights, roundrobin or leastconn | Switch to the GPU probe, put failing servers in MAINT, cut weight on a slow node (only if the rest of the fleet can take the load), drain a node that keeps failing, enable a stick-table retry budget, restore healed servers. It never takes more than half the backends out of rotation |
| `agents/hardening.js`: server hardening | Rotating scanners (nmap, trivy, kube-bench, lynis, Redis and gateway audits) and a CVE feed that publishes new vulnerabilities over time | Adds one security layer per loop, highest CVSS first: NetworkPolicy, sshd hardening, WAF with a body-size limit, Falco, cosign admission, mTLS, Pod Security. During an incident it freezes changes: anything that needs a restart waits, and a critical CVE gets a compensating control (a WAF virtual patch) instead |
| `agents/observability.js`: alert tuning | Every alert rule, scored against real user impact over the last hour: precision, recall, flapping, detection delay. Rules that are off still run in shadow mode | Adds a `for:` window to flapping rules, raises noisy thresholds, demotes rules that are still noisy to tickets, turns on shadow rules that caught an incident with no false positives, and downgrades another agent from Auto to Advise if its actions keep failing verification or it oscillates. SLO burn-rate alerts are protected |
| `agents/capacity.js`: capacity | Demand against the capacity of the healthy replicas (measured before load shedding, which hides it), queueing, Pending pods, nodes provisioning | Scales out to about 65% utilisation, sheds low-priority traffic while new GPU nodes come up, turns shedding off once capacity has caught up, and scales in after 30 quiet minutes. It never scales to fix crash loops or dead GPUs |
| `agents/release.js`: release and change | Recent deploys, config pushes, data-pipeline and routing changes; canary score distributions and segment mix; GPU memory slope per version; feature null rates and regional drift; training health; feature-fetch latency | One rule per signature, each tied to the change it implicates: abort a canary whose scores are off, re-run a gate that compared biased populations and then promote, roll back a model that leaks memory, revert a batch-size push that OOMs, revert an ETL or feature-view change, rotate expired training credentials and retrain, serve features from cache when requests wait on the feature store. It lists other changes as suspects but never reverts on a hunch. It is the orchestrator's commander for model and data incidents |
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

The scenarios are deliberately open-ended, so they make the best demos when the person driving hasn't read the source. See the [use cases](docs/use-cases.md) for which scenario shows which situation.

## Two cluster sizes

`main` opens on the 1,024-node fleet; the `small-cluster` branch opens on the 4-node cluster. Both have the size switch in the header, and the agent sweep gives the same result on both: with every agent on Auto, all 17 scenarios resolve on their own (13 grade A, 3 B, 1 C) and no agent action is graded harmful; on Advise, none resolve without you.

## Run it locally with Docker

The browser demo needs no backend. The Docker stack adds a real one to demonstrate against, in two parts:

- **Real containers, one to one:** HAProxy 2.9 in front of six mock model servers, a load generator and a control service, behind nginx.
- **The 1,024-node fleet on a real Kubernetes API, with [KWOK](https://kwok.sigs.k8s.io):** a real control plane (etcd, API server, scheduler, controller manager) whose kubelets are faked, seeded with the simulator's 1,024 GPU nodes (same names, zones, racks and GPU batches) and a 1,536-replica Deployment. Nobody has to run 1,536 pods: the whole cluster takes a few hundred MB.

```sh
docker compose -f docker/compose.yml up --build
# open http://localhost:8088
```

Served that way, the page finds the stack's API and adds a **Live Docker stack** panel: the real HAProxy backend (state, weight, check result, req/s, errors, p99), runtime-API buttons (MAINT, Ready, weight), fault injection per container (dead GPU, thermal throttle, cryptominer, OOM crashes, crash now), the load rate, and a live health-check agent loop with Off / Advise / Auto. The containers also appear in the system graph. HAProxy's own stats page is at `/haproxy/stats`.

When the page is on the 1,024-node fleet, the simulator is mirrored into KWOK every few seconds: drains, cordons, quarantines, injected GPU faults (as node labels) and the replica count. The real scheduler then moves the evicted pods, so when the agents drain `batch=B7` you can watch 91 real nodes cordon and their pods land on the spare racks. In the page's terminal, `kubectl config use-context kwok-fleet` switches kubectl to the real cluster (exec and ssh stay simulated, since KWOK pods have no containers). From your own machine:

```sh
kubectl -s http://127.0.0.1:8081 get nodes -l batch=B7
kubectl -s http://127.0.0.1:8081 -n fraud get pods -o wide
```

The mock servers reproduce the simulator's central trap: with a dead GPU, `/v1/score` returns 500 while the CPU-only `/healthz` stays green, so HAProxy keeps the server in rotation until the agent's deep probe takes it out.

To let the page's terminal run `docker ps` and `docker exec <container> <cmd>` (for example `docker exec score-3 nvidia-smi`), add the opt-in file, which mounts the Docker socket into the control service:

```sh
docker compose -f docker/compose.yml -f docker/compose.docker-exec.yml up --build
```

Anything that can reach the Docker socket can control Docker on your machine. The control service only allows exec in the stack's own containers and the web port binds to 127.0.0.1, but leave that file out unless you want the feature.

## Notes

In the browser everything is simulated, and nothing connects to production systems: traffic, latency, logs, the cluster, the scanners and the CVEs (the CVE numbers are made up). One tick is one minute of cluster time. GPU costs are approximate list prices.
