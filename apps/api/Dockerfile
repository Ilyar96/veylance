FROM node:24-bookworm-slim AS build
WORKDIR /workspace
RUN apt-get update && apt-get install -y --no-install-recommends openssl \
  && rm -rf /var/lib/apt/lists/*
RUN corepack enable
COPY . .
RUN pnpm install --frozen-lockfile
RUN pnpm exec turbo run build --filter=@veylance/api
RUN pnpm --config.inject-workspace-packages=true --filter @veylance/api --prod deploy --legacy /deploy

FROM build AS migrate-build
RUN pnpm --filter @veylance/db db:generate

FROM migrate-build AS migrate
ENV NODE_ENV=production
WORKDIR /workspace/packages/db
USER node
CMD ["node", "node_modules/prisma/build/index.js", "migrate", "deploy"]

FROM node:24-bookworm-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build --chown=node:node /deploy .
USER node
HEALTHCHECK --interval=10s --timeout=5s --start-period=30s --retries=6 \
  CMD node -e "require('node:http').get('http://127.0.0.1:' + (process.env.API_PORT || 3000) + '/health', r => { r.resume(); process.exitCode = r.statusCode === 200 ? 0 : 1; }).on('error', () => { process.exitCode = 1; })"
CMD ["node", "dist/main.js"]
