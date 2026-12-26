# Build from the repository root: docker build -f apps/frontend/Dockerfile .
FROM node:22-bookworm-slim@sha256:c88745c2d38bc82ba20d2bdfdb18423b1d2b8968dbcfc6dbae140044ed14b31e AS build
WORKDIR /app
RUN npm install --global npm@11.6.0 --ignore-scripts --no-audit --no-fund
COPY package.json package-lock.json tsconfig.base.json ./
COPY apps/frontend/package.json ./apps/frontend/
COPY packages/shared-schemas/package.json ./packages/shared-schemas/
COPY packages/auth/package.json ./packages/auth/
COPY infrastructure/package.json ./infrastructure/
RUN --mount=type=cache,target=/root/.npm \
    npm ci --ignore-scripts --no-audit --no-fund --include-workspace-root \
    --workspace=@anico/frontend
COPY apps/frontend/tsconfig.json apps/frontend/tsconfig.node.json apps/frontend/vite.config.ts apps/frontend/index.html ./apps/frontend/
COPY apps/frontend/vite-proxy.mjs apps/frontend/vite-proxy.d.mts ./apps/frontend/
COPY apps/frontend/dev-access.mjs apps/frontend/dev-access.d.mts ./apps/frontend/
COPY apps/frontend/dev-app-auth.mjs apps/frontend/dev-app-auth.d.mts ./apps/frontend/
COPY apps/frontend/dev-api-proxy.mjs apps/frontend/dev-api-proxy.d.mts ./apps/frontend/
COPY apps/frontend/src ./apps/frontend/src
COPY packages/shared-schemas/tsconfig.json ./packages/shared-schemas/
COPY packages/shared-schemas/src ./packages/shared-schemas/src
COPY packages/shared-schemas/catalogs ./packages/shared-schemas/catalogs
RUN npm run build --workspace=@anico/shared-schemas \
    && npm run build --workspace=@anico/frontend

FROM nginx:stable-alpine@sha256:83cc137be6094da4a311e2882a048eb15d463ff06250f4c05dd611d27468bdce AS runtime
# Security fixes released after the pinned base image.
RUN apk upgrade --no-cache
COPY apps/frontend/nginx.conf /etc/nginx/nginx.conf
COPY --from=build /app/apps/frontend/dist /usr/share/nginx/html
USER nginx
EXPOSE 8080
HEALTHCHECK --interval=10s --timeout=3s --start-period=5s --retries=3 \
    CMD wget -q --spider http://127.0.0.1:8080/health || exit 1
STOPSIGNAL SIGQUIT
ENTRYPOINT ["nginx"]
CMD ["-g", "daemon off;"]
