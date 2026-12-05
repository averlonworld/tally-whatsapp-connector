# ==============================================================================
# Tally WhatsApp Connector - Multi-Stage Production Dockerfile
# Targets Node.js 22 LTS Alpine (Express + Socket.io + Baileys + SQLite)
# ==============================================================================

# --- Stage 1: Install Production Dependencies & Compile Native Addons ---
FROM node:22-alpine AS deps

WORKDIR /app

# git is needed for Baileys' libsignal git+ssh dependency; python3/make/g++ for better-sqlite3
RUN apk add --no-cache git python3 make g++ && \
    git config --global url."https://github.com/".insteadOf "ssh://git@github.com/" && \
    git config --global url."https://github.com/".insteadOf "git@github.com:"

COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

# --- Stage 2: Production Runtime ---
FROM node:22-alpine AS runner

RUN apk add --no-cache tini

WORKDIR /app

ENV NODE_ENV=production \
    PORT=3500

COPY --from=deps /app/node_modules ./node_modules
COPY package.json ./
COPY src ./src
COPY public ./public
COPY tdl ./tdl
# dashboard password reset: docker exec -it tally-whatsapp-connector node scripts/reset-password.js [email]
COPY scripts ./scripts

# Persistent storage for SQLite (connector.db), Baileys auth (wa-auth/), docs/, and tally-pdf/
RUN mkdir -p /app/data/docs /app/data/tally-pdf /app/data/wa-auth && \
    chown -R node:node /app

USER node

EXPOSE 3500

VOLUME ["/app/data"]

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3500/').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

ENTRYPOINT ["/sbin/tini", "--"]
CMD ["node", "src/server.js"]

