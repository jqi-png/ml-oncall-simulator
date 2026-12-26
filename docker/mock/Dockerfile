FROM node:22-alpine AS base
WORKDIR /app
COPY server.js kube.js /app/
COPY nvidia-smi /usr/local/bin/nvidia-smi
RUN chmod +x /usr/local/bin/nvidia-smi
USER node
CMD ["node", "/app/server.js"]

# the control service also runs kubectl against the KWOK cluster for the page's terminal
FROM base AS control
USER root
ARG TARGETARCH
ARG KUBECTL=v1.36.1
ADD --chmod=755 https://dl.k8s.io/release/${KUBECTL}/bin/linux/${TARGETARCH}/kubectl /usr/local/bin/kubectl
USER node
