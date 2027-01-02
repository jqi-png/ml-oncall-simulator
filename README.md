# Area XVI

An in-browser model of an ML platform (GPU serving fleet, training, data lake, network edge) for demoing the most common incidents and how people and agent loops handle them. Start a scenario, investigate, fix it, and get a postmortem scoring every action.

**Best for** ML platform and SRE teams onboarding on-call engineers, and teams deciding how much to automate.

**Try it:** https://jqi-png.github.io/ml-oncall-simulator/

## Four decks

- **SRE:** 17 incidents on a 1,024-GPU serving fleet (surges, bad pushes, dead GPUs, security). 3D asteroid-belt view.
- **ML:** training, HPO, feature store, model registry, LLM serving. 17 incidents.
- **NET:** CDN, BGP, DNS, TLS, tunnels, device configs. 23 incidents.
- **DATA:** 15 real-shaped sources into a lake; mount your own files. 10 incidents.

Every deck has agent loops (Off / Advise / Auto) with guardrails and verification.

## Run

```sh
python3 -m http.server 8000                          # static, no build
docker compose -f docker/compose.yml up --build      # + real HAProxy and KWOK
```

## Docs

[Who it's for](docs/README.md) · [Use cases](docs/use-cases.md) · [Demo playbook](docs/demo-playbook.md) · [Deployment](docs/deployment.md) · [Customizing](docs/customize.md) · [Architecture](docs/architecture.md) · [Full reference](docs/reference.md)

Everything in the browser is simulated; nothing connects to production.
