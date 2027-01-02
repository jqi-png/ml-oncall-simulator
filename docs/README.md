# Area XVI docs

An in-browser model of an ML platform (GPU serving fleet, training, data lake, network edge) for demoing common incidents and how people and agent loops handle them.

## Who it's for

1. **ML platform and SRE teams onboarding on-call engineers.** Run real failure modes (bad deploys, dead GPUs, silent data breakage) with no risk, then read the postmortem. Best fit.
2. **Teams deciding how much to automate.** Run the same incident with agents Off, Advise and Auto and compare outcomes, guardrails and mistakes.
3. **Sales engineers and consultants** showing customers what ML operations looks like end to end.
4. **Engineering leads** explaining an incident class to non-engineers.

## Docs

- [Use cases](use-cases.md): which scenario shows what
- [Demo playbook](demo-playbook.md): scripts and controls
- [Deployment](deployment.md): hosting and the Docker stack
- [Customizing](customize.md): your data, scenarios, agents
- [Architecture](architecture.md): code layout
- [Full reference](reference.md): every tab, incident and agent

Everything in the browser is simulated; nothing connects to production.
