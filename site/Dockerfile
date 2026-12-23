# Builds the vault into a static website with Quartz, rebuilding whenever a note changes.
FROM node:22-slim
RUN apt-get update && apt-get install -y --no-install-recommends git rsync ca-certificates \
 && rm -rf /var/lib/apt/lists/*
ARG QUARTZ_VERSION=v5.5.0
ARG GEIST_VERSION=5.3.1
# Everything under /app is created as node: a later chown -R would store a second copy of it in the image.
WORKDIR /app
RUN chown node:node /app
USER node
RUN git clone --depth 1 --branch "${QUARTZ_VERSION}" https://github.com/jackyzha0/quartz.git . \
 && rm -rf .git docs content
# The reading font, served by the lab itself (no Google Fonts)
RUN mkdir -p /tmp/font quartz/static/fonts && cd /tmp/font \
 && npm pack --silent "@fontsource/geist@${GEIST_VERSION}" && tar xzf *.tgz \
 && for w in 400 500 600 700; do cp package/files/geist-latin-$w-normal.woff2 \
      package/files/geist-latin-ext-$w-normal.woff2 /app/quartz/static/fonts/ || exit 1; done
COPY --chown=node:node quartz.config.yaml ./quartz.config.yaml
RUN npm ci --no-audit --no-fund && npx quartz plugin install \
 && npm cache clean --force
COPY --chown=node:node custom.scss ./quartz/styles/custom.scss
COPY --chown=node:node LabFrame.tsx ./quartz/components/frames/DefaultFrame.tsx
COPY --chown=node:node sky.js ./quartz/static/sky.js
USER root
COPY build-loop.sh gen-pages.mjs /usr/local/bin/
RUN mkdir -p /out && chown node:node /out
USER node
CMD ["sh", "/usr/local/bin/build-loop.sh"]
