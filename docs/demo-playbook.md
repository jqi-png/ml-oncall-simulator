# Demo playbook

## 5 minutes
1. SRE, **Intermittent 5xx**, Start.
2. 3D view: fly to a red rock (W A S D), press **E**. It passes health checks but fails requests.
3. Approve the HAProxy agent's fix, set 10×, show the postmortem.

## 15 minutes
1. **Scaling makes it worse**, agents on Advise. Ask the fleet: "what is wrong?"
2. Approve the batch drain, scale by hand.
3. Rerun on Auto; compare postmortems.
4. ML deck, **Catch-rate drop**: infrastructure green, model failing.

## Controls
| Key | Does |
|---|---|
| W A S D / pad, Q E | Fly, down/up |
| E / F | Inspect / scan what's near |
| Drag, scroll | Look, zoom |

Tips: 3× or 10× skips waiting. `#ml`, `#net`, `#data` link to a deck. Simulate tabs inject faults without scoring.
