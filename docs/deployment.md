# Deployment

Static site, no build.

- **Hosted:** https://jqi-png.github.io/ml-oncall-simulator/
- **Local:** `python3 -m http.server 8000`, open http://localhost:8000
- **Docker** (real HAProxy + a 1,024-node KWOK cluster): `docker compose -f docker/compose.yml up --build`, open http://localhost:8088
  - `DATA_DIR=~/exports` mounts your files for the DATA deck.
  - `compose.docker-exec.yml` enables `docker exec` from the page. It mounts the Docker socket; use only on a trusted machine.

Needs WebGL2 for 3D. State stays in the browser.
