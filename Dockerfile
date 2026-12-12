# Maia Food — standalone production image
FROM oven/bun:1.3

WORKDIR /app

# Dependencies first (cache-friendly layer).
COPY package.json bun.lock* bunfig.toml ./
COPY vendor ./vendor
RUN bun install --frozen-lockfile || bun install

# App source (no database, no blobs — those live on the volume).
COPY tsconfig.base.json space.json ./
COPY client ./client
COPY server ./server
COPY drizzle ./drizzle
COPY scripts ./scripts

RUN bun run build

# DATA_DIR is the Railway volume mount point. The server migrates
# ./drizzle onto $DATA_DIR/app.db on every boot.
ENV DATA_DIR=/data
ENV PORT=3000
EXPOSE 3000

CMD ["bun", "run", "start"]
