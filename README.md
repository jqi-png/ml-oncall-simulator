# ML on-call simulator

A browser game for practising SRE incident response on a machine-learning serving system. You're on call for a simulated fraud-scoring API that runs on a small cluster of A100 GPU nodes, with a gateway, an online feature store, a training pipeline and a model registry.

Pick an incident, read the alerts, charts and logs, run investigation commands, revert recent changes and pull runbook levers. Once the system has been stable for 10 minutes you get a postmortem: root cause, what a strong response looks like, your time to resolve, the error budget you burned, and a verdict on every action you took.

It's a single HTML file with no build step and no dependencies. Open `index.html` in a browser, or use the hosted version on GitHub Pages.

## What you can do

- **Runbook levers:** scale replicas, change batch size, rolling restart, load shedding, gateway retry budget, roll back or promote a canary, cordon and drain a GPU node, local feature cache, impute bad features, revert the feature ETL, rotate pipeline credentials, retrain.
- **Investigate:** `kubectl get pods`, `nvidia-smi`, request traces, feature stats by region, model scores by segment and version, crash dumps, gateway stats by client.
- **Recent changes:** deploys and config changes from the last few days, each of which can be reverted.
- **SLOs:** an error budget for 99.9% of requests under 300 ms, burn-rate alerts, and a model quality SLO (estimated AUC of at least 0.90).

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

The scenarios are deliberately open-ended, so try not to read the source first.

## Notes

Everything is simulated: traffic, latency, logs and the cluster. One tick is one minute of cluster time. GPU costs are approximate list prices.
