# Stage 1: Build pure-TS ClipDrop standalone server
FROM node:26-alpine AS builder
WORKDIR /app

COPY package.json package-lock.json* ./
RUN npm ci || npm install

COPY tsconfig.json ./
COPY src ./src
RUN npm run build && npm prune --omit=dev

# Stage 2: Lightweight runtime compatible with Unraid & native Unraid Tailscale Serve
FROM node:26-alpine AS runtime
WORKDIR /app

RUN apk add --no-cache bash ca-certificates curl su-exec

ENV NODE_ENV=production \
    PORT=47821 \
    CLIPDROP_CONFIG_DIR=/config \
    CLIPDROP_MEDIA_DIR=/media \
    PUID=99 \
    PGID=100

COPY --from=builder /app/package.json ./
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/dist ./dist
COPY entrypoint.sh /entrypoint.sh

RUN sed -i 's/\r$//' /entrypoint.sh && chmod +x /entrypoint.sh \
 && printf '#!/bin/sh\nexec node /app/dist/cli-reset-password.js "$@"\n' > /usr/local/bin/clipdrop-reset-password \
 && chmod +x /usr/local/bin/clipdrop-reset-password

VOLUME ["/config", "/media"]
EXPOSE 47821

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD curl -fsS -I http://127.0.0.1:47821/api/health || exit 1

ENTRYPOINT ["/entrypoint.sh"]
CMD ["node", "dist/index.js"]
