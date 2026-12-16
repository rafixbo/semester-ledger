# SemesterLedger — zero runtime dependencies, so the image is just Node + source.
FROM node:22-alpine

ENV NODE_ENV=production \
    PORT=4321 \
    DB_PATH=/data/semester-ledger.db

WORKDIR /app

# Copy only what the server needs at runtime.
COPY package.json ./
COPY src ./src
COPY public ./public
COPY examples ./examples

# Persistent data lives on a volume; run as the unprivileged node user.
RUN mkdir -p /data && chown -R node:node /data /app
VOLUME ["/data"]
USER node

EXPOSE 4321

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -q -O /dev/null http://127.0.0.1:4321/api/health || exit 1

CMD ["node", "src/cli.js", "serve"]
