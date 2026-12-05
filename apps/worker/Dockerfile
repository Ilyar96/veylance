FROM node:24-bookworm-slim AS build
WORKDIR /workspace
RUN corepack enable
COPY . .
RUN pnpm install --frozen-lockfile
RUN pnpm exec turbo run build --filter=@veylance/worker
RUN pnpm --config.inject-workspace-packages=true --filter @veylance/worker --prod deploy --legacy /deploy

FROM node:24-bookworm-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build --chown=node:node /deploy .
USER node
HEALTHCHECK --interval=10s --timeout=5s --start-period=30s --retries=6 \
  CMD node -e "require('node:http').get('http://127.0.0.1:' + (process.env.WORKER_PORT || 3001) + '/health', r => { r.resume(); process.exitCode = r.statusCode === 200 ? 0 : 1; }).on('error', () => { process.exitCode = 1; })"
CMD ["node", "dist/main.js"]
