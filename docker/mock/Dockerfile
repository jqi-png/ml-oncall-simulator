FROM node:22-alpine
WORKDIR /app
COPY server.js /app/server.js
COPY nvidia-smi /usr/local/bin/nvidia-smi
RUN chmod +x /usr/local/bin/nvidia-smi
USER node
CMD ["node", "/app/server.js"]
