# Adapting it to your environment

Area XVI ships with a fictional company (a fraud-scoring API, six CDN customers, fifteen data sources). Most demos work as they are; this page covers making it look and behave like your own environment.

## Without touching code

- **Fleet size.** The header switches between 1,024 GPU nodes (4 zones × 8 racks × 32 nodes) and a 4-node cluster. The `small-cluster` branch opens on the small one.
- **Your own data (DATA deck).** Put files in `mount/<feed-name>/` and serve the repo, use **Mount a folder…** in Chrome or Edge, or drop files on the *Mount your data* tab. Everything is parsed in the browser and nothing is uploaded. With Docker: `DATA_DIR=~/exports docker compose -f docker/compose.yml up` mounts any folder read-only. Supported formats are listed in the main README. On a host without directory listings (GitHub Pages), list the files in `mount/index.json`.
- **Your own scenarios (ML, NET, DATA).** The *Simulate* tab stacks faults, schedules them, and runs game days without scoring.
- **Agent posture.** Each agent is Off, Advise or Auto, per deck; the orchestrator can freeze everything.
- **Deep links.** `#ml`, `#net` and `#data` open a deck directly; the last deck is remembered per browser.

## Adding an SRE scenario

Scenarios are entries in the `SC` object in `index.html`, plus an `<option>` in the scenario picker (`<select>` in the header). An entry has:

| Field | Meaning |
|---|---|
| `name` | Shown in the picker and the postmortem |
| `page` | The page text the on-call receives |
| `setup(S)` | Breaks the world at start: set state on `S`, write log lines with `log(S, source, level, text)` |
| `tick(S, e)` | Runs every simulated minute (`e` = minutes since start): ongoing symptoms and logs |
| `fixed(S)` | True once the underlying cause is gone; stable for 10 minutes ends the incident |
| `chg` | Recent changes shown in the sidebar (`id`, `ago`, `who`, `what`); `rv[id](S)` runs when one is reverted |
| `v` | The verdict for each action (`fix`, `help`, `noop`, `harm`) used to score the response |
| `hints`, `root`, `ideal` | Progressive hints, the root cause and the strong response, shown in the postmortem |

Start from a similar scenario (for example `oom` for a bad config push) and change the symptoms. The ML, NET and DATA decks follow the same shape in the `SC` objects of `ml/sim.js`, `net/sim.js` and `data/sim.js`.

## Adding an agent rule

SRE agent loops are modules in `agents/` registered with `Agents.register({...})` (see the header of `agents/runtime.js`): `observe` returns what the loop sees, `decide` returns proposals (`key`, `label`, `why`, `kind`, `arg`, `verifyIn`), `apply` carries one out and `verify` says whether it helped. The runtime handles modes, approvals, the orchestrator's budget, verification and the trace. The other decks' agents are in `ml/agents.js`, `net/agents.js` and `data/agents.js`.

## Adding a data source

Sources live in `data/sim.js`: each has a payload generator shaped like the real API, settings (encoding, OCR, dedupe, redaction), and a mapping to a canonical model. Parsing and normalisation (timestamps, number notations, encodings) are in `data/formats.js`, file readers for mounted data in `data/mount.js`.

## Branding and naming

Company, customer and service names are plain strings in the simulation files. Keep any names you add fictional or your own: don't put real customers' data or names in a hosted copy.
