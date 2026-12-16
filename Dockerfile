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

# --- Stage 2: Tally Bridge for Windows (TallyWhatsAppBridge.exe, served at /download/bridge) ---
# Windows node.exe of the same Node version, checked against nodejs.org's published SHA-256, with bridge/bridge.js
# put inside (scripts/build-bridge.js). Client PCs need no Node.js.
FROM node:22-alpine AS bridge
WORKDIR /b
RUN wget -q -O node.exe "https://nodejs.org/dist/v${NODE_VERSION}/win-x64/node.exe" &&     wget -q -O SHASUMS256.txt "https://nodejs.org/dist/v${NODE_VERSION}/SHASUMS256.txt" &&     grep " win-x64/node.exe$" SHASUMS256.txt | awk '{print $1 "  node.exe"}' | sha256sum -c - &&     npm install --no-save --prefix /b/tools postject@1.0.0-alpha.6
COPY bridge ./bridge
COPY scripts/build-bridge.js ./scripts/build-bridge.js
# clears node.exe's leftover nodejs.org signature after building, so the Bridge can be code-signed
COPY src/exetag.js ./src/exetag.js
RUN NODE_PATH=/b/tools/node_modules node scripts/build-bridge.js --node node.exe --out /b/dist/TallyWhatsAppBridge.exe

# --- Stage 3: Production Runtime ---
FROM node:22-alpine AS runner

RUN apk add --no-cache tini

WORKDIR /app

# TZ: automation times (reminders at 10:00, daily send at 17:00...) and "today" are in this zone (Node has the zone data)
ENV NODE_ENV=production \
    PORT=3500 \
    TZ=Asia/Kolkata

COPY --from=deps /app/node_modules ./node_modules
COPY package.json ./
COPY src ./src
COPY public ./public
COPY tdl ./tdl
COPY --from=bridge /b/dist ./bridge-dist
# dashboard password reset: docker exec -it tally-whatsapp-connector node scripts/reset-password.js [email]
COPY scripts ./scripts

# Persistent storage for SQLite (connector.db), Baileys auth (wa-auth/), docs/, and tally-pdf/
RUN mkdir -p /app/data/docs /app/data/tally-pdf /app/data/wa-auth && \
    chown -R node:node /app

USER node

EXPOSE 3500

VOLUME ["/app/data"]

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3500/healthz').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

ENTRYPOINT ["/sbin/tini", "--"]
CMD ["node", "src/server.js"]

