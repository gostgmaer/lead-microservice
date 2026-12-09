# ═══════════════════════════════════════════════════════════════════════════
# Lead Microservice — Dockerfile
# ═══════════════════════════════════════════════════════════════════════════

FROM node:20-alpine AS builder

WORKDIR /app

RUN corepack enable && corepack prepare pnpm@10.33.2 --activate

# Copy manifest + lockfile first for Docker layer caching
COPY package.json pnpm-lock.yaml ./

# Install production dependencies only
RUN pnpm install --frozen-lockfile --prod

# Copy application source (node_modules excluded via .dockerignore)
COPY . .


# ── Production runner ────────────────────────────────────────────────────────
FROM node:20-alpine AS runner

WORKDIR /app

# Remove package managers to reduce attack surface and CVEs
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack && \
  rm -f /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack

# Patch OpenSSL CVE-2026-45447 and install DejaVu fonts for PDF ₹ rendering (before app copy for layer caching)
RUN for i in 1 2 3; do \
      apk upgrade --no-cache libcrypto3 libssl3 && apk add --no-cache ttf-dejavu && break || \
      (echo "apk attempt $i failed, retrying..." && sleep 3); \
    done

# Copy everything from builder
COPY --from=builder /app ./

EXPOSE 4003

CMD ["node", "server.js"]
