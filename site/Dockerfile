# Builds the vault into a static website with Quartz, rebuilding whenever a note changes.
FROM node:22-slim
RUN apt-get update && apt-get install -y --no-install-recommends git rsync ca-certificates \
 && rm -rf /var/lib/apt/lists/*
ARG QUARTZ_VERSION=v5.5.0
WORKDIR /app
RUN git clone --depth 1 --branch "${QUARTZ_VERSION}" https://github.com/jackyzha0/quartz.git . \
 && rm -rf .git docs content
COPY quartz.config.yaml ./quartz.config.yaml
COPY custom.scss ./quartz/styles/custom.scss
RUN npm ci --no-audit --no-fund && npx quartz plugin install && chown -R node:node /app
COPY build-loop.sh gen-tasks.mjs /usr/local/bin/
RUN mkdir -p /out && chown node:node /out
USER node
CMD ["sh", "/usr/local/bin/build-loop.sh"]
