# Build from repository root: docker build -f apps/__SERVICE_NAME__/Dockerfile .
# Dockerfile.dockerignore provides the build allowlist, including workspace manifests.
FROM node:22-bookworm-slim@sha256:c88745c2d38bc82ba20d2bdfdb18423b1d2b8968dbcfc6dbae140044ed14b31e AS source
WORKDIR /app
RUN npm install --global npm@11.6.0 --ignore-scripts --no-audit --no-fund
COPY . .

FROM source AS build
RUN --mount=type=cache,target=/root/.npm \
    npm ci --ignore-scripts --no-audit --no-fund --include-workspace-root \
    --workspace=@anico/shared-schemas --workspace=@anico/auth --workspace=@anico/__SERVICE_NAME__
RUN npm run build --workspace=@anico/shared-schemas \
    && npm run build --workspace=@anico/auth \
    && npm run build --workspace=@anico/__SERVICE_NAME__

FROM source AS production-dependencies
# Keep only the workspaces this image runs: with unrelated manifests present,
# `npm ci --omit=dev` can keep hoisted packages they share (e.g. TypeScript).
RUN rm -rf infrastructure && find apps packages -mindepth 1 -maxdepth 1 -type d \
    ! -path apps/__SERVICE_NAME__ ! -path packages/shared-schemas ! -path packages/auth \
    -exec rm -rf {} +
RUN --mount=type=cache,target=/root/.npm \
    npm ci --omit=dev --ignore-scripts --no-audit --no-fund \
    --workspace=@anico/shared-schemas --workspace=@anico/auth --workspace=@anico/__SERVICE_NAME__
RUN rm -rf apps/__SERVICE_NAME__/src packages/shared-schemas/src packages/auth/src

FROM node:22-bookworm-slim@sha256:c88745c2d38bc82ba20d2bdfdb18423b1d2b8968dbcfc6dbae140044ed14b31e AS runtime
# The service runs plain node; the bundled package managers only add vulnerable code.
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack \
    /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack \
    /opt/yarn-* /usr/local/bin/yarn /usr/local/bin/yarnpkg
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3000
WORKDIR /app
COPY --from=production-dependencies /app/node_modules ./node_modules
COPY --from=production-dependencies /app/apps/__SERVICE_NAME__ ./apps/__SERVICE_NAME__
COPY --from=production-dependencies /app/packages/shared-schemas ./packages/shared-schemas
COPY --from=production-dependencies /app/packages/auth ./packages/auth
COPY --from=build /app/apps/__SERVICE_NAME__/dist ./apps/__SERVICE_NAME__/dist
COPY --from=build /app/packages/shared-schemas/dist ./packages/shared-schemas/dist
COPY --from=build /app/packages/auth/dist ./packages/auth/dist
USER node
EXPOSE 3000
HEALTHCHECK --interval=10s --timeout=3s --start-period=15s --retries=3 \
    CMD node --input-type=module -e "const response = await fetch('http://127.0.0.1:' + process.env.PORT + '/ready', { signal: AbortSignal.timeout(2000) }); process.exit(response.ok ? 0 : 1);"
STOPSIGNAL SIGTERM
CMD ["node", "apps/__SERVICE_NAME__/dist/server.js"]
