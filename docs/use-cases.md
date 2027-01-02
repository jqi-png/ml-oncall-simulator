# Use cases

Pick a scenario in the header (SRE) or the deck's incident list.

| Situation | Scenario |
|---|---|
| Traffic surge, autoscaling lag | Checkout surge |
| Bad config push | Morning config push |
| Health checks that lie (dead GPU) | Intermittent 5xx |
| Correlated hardware failure | Scaling makes it worse |
| Retry storm | It won't come back |
| Slow dependency | Slow but idle |
| Silent data breakage | Catch-rate drop |
| Canary gate measuring the wrong thing | Merchant complaints |
| Training-serving skew | Europe only |
| Training failures (NaN, stalls, spot) | ML deck, Training group |
| LLM cost and memory | ML deck, LLM group |
| DDoS, cache, BGP, DNS, TLS | NET deck |
| Upstream API and format drift, PII, duplicates | DATA deck |
| Leaked API key, cryptominer, request smuggling | Card-testing bot, Busy GPUs, Pods keep reloading |

Every deck has agents in Off / Advise / Auto, so any row can also show automation: what it fixes, what it holds for a human, and what it gets wrong.
