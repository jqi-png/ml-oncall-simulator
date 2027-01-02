# Deployment

Area XVI is a static site. Any of these work.

## GitHub Pages or any static host

Serve the repository root as-is: there is nothing to build. The hosted copy is at https://jqi-png.github.io/ml-oncall-simulator/ (from `main`). To host your own, fork the repository and enable Pages on `main`, or copy the folder to any web server or bucket.

On hosts without directory listings, the DATA deck reads `mount/index.json` to find the sample files; update it if you add files there.

## Locally

```sh
python3 -m http.server 8000
# open http://localhost:8000
```

Opening `index.html` straight from disk works too, except the 3D views: browsers don't load ES modules from `file://`.

## Docker stack (real HAProxy and Kubernetes API)

```sh
docker compose -f docker/compose.yml up --build
# open http://localhost:8088
```

This adds a real backend to demonstrate against: HAProxy in front of mock model servers with fault injection, and a KWOK cluster mirroring the 1,024-node fleet. From your machine:

```sh
kubectl -s http://127.0.0.1:8081 get nodes -l batch=B7
kubectl -s http://127.0.0.1:8081 -n fraud get pods -o wide
```

Options:

- `DATA_DIR=~/exports docker compose -f docker/compose.yml up` mounts a folder of your own files for the DATA deck (read-only).
- `-f docker/compose.docker-exec.yml` lets the page's terminal run `docker ps` and `docker exec` in the stack's containers. It mounts the Docker socket, which gives control of Docker on that machine, so only add it on a machine you trust. The web port binds to 127.0.0.1.

## Browser support

Current Chrome, Edge, Firefox and Safari. The 3D views need WebGL2; *Mount a folder…* needs Chrome or Edge (other browsers can drop files instead). State (deck, agent modes, snapshots, RPG progress) is kept in the browser's localStorage; nothing is sent anywhere.
