#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."
command -v docker >/dev/null || { echo 'Docker with Compose is required.' >&2; exit 1; }
docker info >/dev/null
docker compose version >/dev/null

smoke_project="anico-smoke-$(date +%s)-$$"
context_image="anico/context-check:$smoke_project"
context_probe="$(mktemp apps/frontend/src/.env.docker-check.XXXXXX)"
printf '%s\n' 'build-context-sentinel' > "$context_probe"
export ANICO_FRONTEND_PORT=0
ANICO_AUTH_SMOKE_CONFIG="$(mktemp "${TMPDIR:-/tmp}/anico-auth-proxy.XXXXXX")"
export ANICO_AUTH_SMOKE_CONFIG
node scripts/auth-container-smoke.mjs --proxy-config > "$ANICO_AUTH_SMOKE_CONFIG"
chmod 0644 "$ANICO_AUTH_SMOKE_CONFIG"

compose() {
  docker compose --project-name "$smoke_project" -f infrastructure/compose.app.yaml -f infrastructure/compose.auth-smoke.yaml "$@"
}

cleanup() {
  smoke_status=$?
  trap - EXIT
  if [ "$smoke_status" -ne 0 ]; then
    compose logs --tail=80 || true
  fi
  compose down --volumes --remove-orphans >/dev/null 2>&1 || true
  docker image rm "$context_image" >/dev/null 2>&1 || true
  rm -f "$context_probe" "$ANICO_AUTH_SMOKE_CONFIG"
  exit "$smoke_status"
}
trap cleanup EXIT

# Prove that Docker's actual context excludes local state and credentials.
base_image="$(awk '$1 == "FROM" { print $2; exit }' apps/frontend/Dockerfile)"
docker build --build-arg "BASE_IMAGE=$base_image" --tag "$context_image" --file - . <<'DOCKERFILE'
ARG BASE_IMAGE
FROM ${BASE_IMAGE}
WORKDIR /context
COPY . .
RUN test ! -e .git && test ! -e .pulumi && test ! -e node_modules \
    && test ! -e docs && test ! -e infrastructure/ansible \
    && test "$(ls apps)" = frontend \
    && test ! -e apps/frontend/.env \
    && test ! -e apps/frontend/tests \
    && test ! -e apps/frontend/dist \
    && test -e apps/frontend/src/main.tsx \
    && test "$(find infrastructure -type f | wc -l)" -eq 1 \
    && test -z "$(find apps/frontend/src -name '.env*' -print)"
DOCKERFILE

compose up --build --detach --wait --wait-timeout 120
frontend="$(compose ps --quiet frontend)"
database="$(compose ps --quiet mongodb)"
auth="$(compose ps --quiet auth)"
frontend_url="http://$(compose port frontend 8080)"

for container in "$frontend" "$auth"; do
  test "$(docker exec "$container" id -u)" -ne 0
  test "$(docker inspect --format '{{.HostConfig.ReadonlyRootfs}}' "$container")" = true
done
test -z "$(docker port "$database")"
test -z "$(docker port "$auth")"
docker exec "$database" mongosh --quiet --eval \
  'if (db.serverStatus().tcmalloc.usingPerCPUCaches !== false) quit(1)'
docker exec "$auth" sh -c '
  test ! -e /app/.env && test ! -e /app/.git && test ! -e /app/infrastructure \
    && test ! -e /app/apps/frontend \
    && test ! -e /app/apps/auth-service/src \
    && test ! -e /app/apps/auth-service/tests \
    && test ! -e /app/node_modules/typescript \
    && test ! -e /app/node_modules/vitest \
    && test ! -e /app/node_modules/tsx \
    && test ! -e /app/node_modules/msw \
    && test ! -e /app/node_modules/@pulumi \
    && test -z "$(find /app -name node_modules -prune -o \( -name ".env" -o -name ".env.*" \) -print)"
'
docker exec "$frontend" sh -c 'test ! -e /app && test ! -e /usr/share/nginx/html/.env'
docker exec "$auth" node apps/auth-service/dist/database/cli.js status \
  | node --input-type=module -e '
    let text = "";
    for await (const chunk of process.stdin) text += chunk;
    const status = JSON.parse(text);
    if (!status.migrations.length || status.migrations.some(item => item.state !== "applied") || status.lock) process.exit(1);
  '
if docker exec "$auth" node apps/auth-service/dist/database/cli.js reset --confirm anico_auth_local >/dev/null 2>&1; then
  echo 'Reset guard unexpectedly allowed a non-personal database.' >&2
  exit 1
fi

html="$(curl --fail --silent --show-error "$frontend_url/")"
test "$html" = "$(curl --fail --silent --show-error "$frontend_url/nested/client-route")"
test "$(curl --silent --output /dev/null --write-out '%{http_code}' "$frontend_url/assets/missing.js")" = 404
curl --fail --silent --show-error --head "$frontend_url/index.html" | tr -d '\r' | grep -qi '^Cache-Control: no-cache$'
asset_path="$(printf '%s' "$html" | node --input-type=module -e '
  let html = "";
  for await (const chunk of process.stdin) html += chunk;
  const path = html.match(/src="(\/assets\/[^" ]+\.js)"/)?.[1];
  if (!path) process.exit(1);
  console.log(path);
')"
curl --fail --silent --show-error --head "$frontend_url$asset_path" | tr -d '\r' | grep -qi '^Cache-Control: public, max-age=31536000, immutable$'
curl --fail --silent --show-error --head "$frontend_url/" | tr -d '\r' | grep -qi '^X-Content-Type-Options: nosniff$'

# The auth image must start with mounted test-only keys and a separate DB.
docker exec "$auth" node --input-type=module -e '
  const base="http://127.0.0.1:3000";
  for(const [path,status] of [["/ready",200],["/session",401],["/internal/verify",401],["/login/google",503]]) {
    const response=await fetch(base+path,{redirect:"manual"});
    if(response.status!==status)throw new Error("Auth HTTP smoke failed: "+path);
  }
  const jwks=await(await fetch(base+"/.well-known/jwks.json")).json();
  if(jwks.keys.length!==1||jwks.keys[0].d)throw new Error("Invalid public JWKS");
'

# Exercise the pinned Traefik ForwardAuth implementation, not just a mock.
# The deliberately public test-only key exists solely in this isolated stack.
docker exec "$auth" node --input-type=module -e '
  const response=await fetch("http://auth-proxy:8080/protected",{headers:{"X-Anico-Identity":"forged","X-Anico-Gateway-Key":"forged"}});
  const body=await response.json();
  if(response.status!==401 || body.error!=="AUTHENTICATION_REQUIRED")throw new Error("ForwardAuth did not authenticate the gateway or did not reject missing session");
'

# The backend port is not published; probe it from inside the container.
backend_status() {
  docker exec "$auth" node --input-type=module -e '
    try {
      const response = await fetch("http://127.0.0.1:3000" + process.argv[1], { signal: AbortSignal.timeout(2000) });
      console.log(response.status);
    } catch {
      console.log(0);
    }
  ' "$1" 2>/dev/null || echo 0
}

# Node is PID 1 and must handle SIGTERM without being force-killed.
docker stop --time 15 "$auth" >/dev/null
test "$(docker inspect --format '{{.State.ExitCode}}' "$auth")" = 0
docker start "$auth" >/dev/null

wait_for_status() {
  expected="$1"
  for attempt in $(seq 1 60); do
    actual="$(backend_status /ready)"
    if [ "$actual" = "$expected" ]; then return 0; fi
    sleep 1
  done
  echo "Readiness did not reach HTTP $expected (last response: $actual)." >&2
  return 1
}
wait_for_status 200

# A healthy HTTP process must stop reporting ready when MongoDB disappears.
docker stop --time 15 "$database" >/dev/null
wait_for_status 503
test "$(backend_status /health)" = 200
docker start "$database" >/dev/null
wait_for_status 200

echo 'Container checks passed: private context, production dependencies, non-root/read-only runtime, HTTP, SPA caching, graceful shutdown and DB recovery.'
