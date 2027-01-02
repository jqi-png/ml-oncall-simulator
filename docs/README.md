# Area XVI documentation

Area XVI is an interactive demo environment for ML platform operations. It shows, on a realistic model of a company's stack, the operational situations teams deal with most often, and how people and agent loops handle them: capacity, bad deploys, failing hardware, data and model quality, network edge problems, data ingestion and security.

| Document | For |
|---|---|
| [Use cases](use-cases.md) | What the demo covers, by team and by situation, and which scenario shows each one |
| [Demo playbook](demo-playbook.md) | Ready-made demo scripts (5, 15 and 45 minutes), tips for presenting, and the 3D controls |
| [Deployment](deployment.md) | Hosting it: GitHub Pages, any static server, the Docker stack with real HAProxy and a real Kubernetes API |
| [Adapting it to your environment](customize.md) | Bringing your own data, sizing the fleet, and adding your own scenarios, sources and agent rules |
| [Architecture](architecture.md) | How the code is laid out, how the simulation and agent loops work, and what runs where |

The main [README](../README.md) is the full feature reference for every deck, tab, incident and agent.

## What it is, and what it is not

- **It is** a self-contained, in-browser model of an ML serving platform (gateway, HAProxy, GPU fleet, feature store, training, model registry), an ML platform, a CDN and network edge, and a data lake, with live metrics, logs, a terminal, runbook levers and agent loops that observe, act and verify.
- **It is** a way to show stakeholders, customers and new team members what an incident looks like end to end, what good response looks like, and where automation helps or hurts.
- **It is not** connected to your production systems. Traffic, logs, scanners and CVEs in the browser are simulated (the CVE numbers are made up). The Docker stack adds real HAProxy containers and a real Kubernetes API (KWOK) to demonstrate against, and the DATA deck parses real files you mount, all locally.
