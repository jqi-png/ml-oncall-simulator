# Use cases

Each deck shows one team's side of the same company. Every use case below has a scenario you can start from the header (SRE deck) or from the deck's incident list, and most have a matching agent loop, so you can show the same situation handled by a person, by an agent in Advise mode, and by an agent on Auto.

## SRE: serving reliability

| Use case | What the audience sees | Scenario |
|---|---|---|
| Traffic surge and autoscaling lag | Demand passes capacity while new GPU nodes take 12 minutes; load shedding bridges the gap | Checkout surge |
| Bad config push | A batch-size change runs every pod out of GPU memory; the fix is a revert, not more replicas | Morning config push |
| Health checks that lie | A dead GPU returns 500 on inference while `/healthz` stays green; a deep probe takes it out | Intermittent 5xx |
| Slow dependency | A feature-store brownout makes the fleet slow but idle; scaling doesn't help | Slow but idle |
| Memory leak after a release | Pods restart in a wave after a new tokenizer | Restarting pods |
| One bad node in the tail | A thermally throttled node drags p99 while p50 looks fine | Tail latency |
| Metastable failure | A retry storm that outlives its trigger; retry budgets and shedding break the loop | It won't come back |
| Query of death | A request that crashes every pod it lands on | Rolling crashes |
| Correlated hardware failure | Failing nodes share a GPU batch; act on a label selector (`batch=B7`), not node by node | Scaling makes it worse |

## ML: model and data quality

| Use case | What the audience sees | Scenario |
|---|---|---|
| Silent data breakage | An upstream column rename empties a feature; infrastructure is green, catch rate drops | Catch-rate drop |
| Canary gates that measure the wrong thing | A broken model passes a latency-only gate | Merchant complaints |
| Stale models | Training has failed quietly for 3 days on expired credentials | Quality slide |
| Training-serving skew | One region serves amounts in cents; the model was trained in dollars | Europe only |
| Misleading experiment results | A canary "fails" because of Simpson's paradox in routing | Failed canary |
| Training at scale | Stalled allreduce, NaN loss, data-loader bottlenecks, spot reclaims, quota contention | ML deck incidents |
| Label leakage | A model that is "too good to be true" offline and catches nothing live | ML deck: Too good to be true |
| LLM serving cost and memory | KV-cache OOM at long context, prompt cost growth, MoE expert collapse | ML deck: LLM group |
| Hyperparameter search | Ten search methods over 17 optimizers, judged on learning curves, with a cost/quality front | ML deck: HPO tab |

## NET: edge, CDN and network

| Use case | What the audience sees | Scenario |
|---|---|---|
| Layer-7 attack on one tenant | One customer's flood saturates a shared origin; mitigation without breaking their clients | L7 flood on Quanta Games |
| Cache misconfiguration | A random query parameter drops the hit ratio to 4% | Orbital cache hit ratio 4% |
| BGP and anycast | One POP stops announcing and Europe lands in Tokyo | Europe routed to Tokyo |
| DNS changes and TTLs | A CNAME revert that resolver caches don't honour; a DNSSEC rollover gone wrong | DNS group |
| Certificates and TLS policy | A CAA record blocks renewal; a global TLS default leaks to a regulated customer | Security group |
| Data exposure | Authenticated responses cached without the session; a public ingest bucket | Security group |
| Tunnels, VPNs and proxies | WireGuard key rotation, IKE proposals, MTU blackholes, dropped WebSocket and X-Forwarded-For headers | Tunnels & proxy group |
| Device configuration | OSPF MTU mismatch, pruned trunk VLANs, unsaved configs, ACLs that block logging | Network group |
| Safe rollouts to many tenants | Template-driven changes in canary waves behind health gates, with drift enforcement | Deploy tab |

## DATA: ingestion and the lake

| Use case | What the audience sees | Scenario |
|---|---|---|
| Upstream API changes | A renamed field goes silently null | X engagement went blank |
| Format drift | Epoch milliseconds, compact numbers, a CSV encoding change | Formats group |
| Documents and media | Image-only PDFs that need OCR; HEVC uploads with variable frame rate | Documents, Media |
| Duplicates from retries | At-least-once webhooks double-count revenue | Revenue double counted |
| PII in analytics | Redaction turned off upstream; purge and rebuild gold | Phone numbers in the brand dashboard |
| Small files and API quotas | Per-message writes; a backfill that burns the YouTube quota | Lake, APIs |
| Feature selection and statistics | Correlation, leakage checks, multiple-testing control, Simpson's paradox | Explore, Features and Lab tabs |
| Your own files | Mount a folder; the deck proposes feeds, models and mappings | Mount your data tab |

## Security (SRE deck)

These start quietly and page after 12 minutes, so you can show whether detection and the agents get there first.

| Use case | Scenario |
|---|---|
| Leaked partner API key used for card testing | Card-testing bot |
| Cryptominer loaded through a poisoned model file | Busy GPUs, normal traffic |
| HTTP/2 request smuggling against HAProxy | Pods keep reloading |

## Automation and governance (every deck)

- **Human in the loop:** every agent is Off, Advise (proposes, waits for approval) or Auto.
- **Guardrails:** an orchestrator caps automatic changes (5 per 10 minutes), keeps agents off the same target, holds high-risk changes for a human and can freeze everything.
- **Verification:** each change is checked a few minutes later and undone or escalated if it didn't help.
- **Learning from incidents:** postmortems turn findings into lessons the loops enforce, and watch loops replay a fix that worked when the same signature returns.
- **Review:** every action, human or agent, is scored in the postmortem, with the root cause and what a strong response looks like.
