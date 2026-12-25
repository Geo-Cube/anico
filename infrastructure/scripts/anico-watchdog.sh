#!/usr/bin/env bash
# Dead-man switch pro VPS (dev i prod): kontroluje zdraví kontejnerů, disk a paměť
# a výsledek hlásí na Healthchecks.io. Spouští ho anico-watchdog.timer.
# Do hlášení jdou jen názvy kontejnerů, stavy a procenta, nikdy tajné hodnoty.
set -euo pipefail

readonly DISK_LIMIT_PERCENT=85
readonly MEMORY_MIN_KIB=$((200 * 1024))
CORE_CONTAINERS=(coolify coolify-db coolify-proxy)
# Přepis cesty slouží jen testům s fixture daty.
readonly MEMINFO=${ANICO_WATCHDOG_MEMINFO:-/proc/meminfo}
# Seznam povinných produkčních kontejnerů; vzniká až prvním ověřeným startem produkce.
readonly PROD_REQUIRED=${ANICO_WATCHDOG_PROD_REQUIRED:-/srv/anico/prod/applications/required-containers}
readonly INSPECT_FORMAT='{{.Name}}{{"\t"}}{{.State.Status}}{{"\t"}}{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}'

# Vstup: řádky "název<TAB>stav<TAB>health<TAB>povinný(0|1)".
# Běžící kontejner s healthcheckem musí být healthy (starting je omezený
# start_period a retries, pak Docker sám přejde na unhealthy). Zastavený
# dev nebo monitoring kontejner je záměr operátora; jádro Coolify a nasazený prod běžet musí.
container_failures() {
  local name state health required
  while IFS=$'\t' read -r name state health required; do
    [[ -n "$name" ]] || continue
    name=${name#/}
    if [[ "$state" == running ]]; then
      case "$health" in
        healthy | none | starting) ;;
        *) printf '%s %s\n' "$name" "$health" ;;
      esac
    elif [[ "$required" == 1 || "$state" == restarting || "$state" == dead ]]; then
      printf '%s %s\n' "$name" "$state"
    fi
  done
}

# Vstup: obsazenost kořenového FS v procentech.
disk_failure() {
  if [[ ! "$1" =~ ^[0-9]+$ ]]; then
    echo 'disk usage unknown'
  elif (($1 >= DISK_LIMIT_PERCENT)); then
    printf 'disk / %s%% used (limit %s%%)\n' "$1" "$DISK_LIMIT_PERCENT"
  fi
}

# Vstup: MemAvailable v KiB.
memory_failure() {
  if [[ ! "$1" =~ ^[0-9]+$ ]]; then
    echo 'memory availability unknown'
  elif (($1 <= MEMORY_MIN_KIB)); then
    printf 'memory available %s MiB (minimum %s MiB)\n' "$(($1 / 1024))" "$((MEMORY_MIN_KIB / 1024))"
  fi
}

collect_containers() {
  local name ids prod_ids
  local -a required=("${CORE_CONTAINERS[@]}")
  docker version --format '{{.Server.Version}}' >/dev/null || return 1
  if [[ -e "$PROD_REQUIRED" ]]; then
    while read -r name; do
      if [[ -n "$name" ]]; then required+=("$name"); fi
    done <"$PROD_REQUIRED" || return 1
  fi
  for name in "${required[@]}"; do
    if ! docker inspect --format "$INSPECT_FORMAT{{\"\t\"}}1" "$name" 2>/dev/null; then
      printf '%s\tmissing\tnone\t1\n' "$name"
    fi
  done
  # Filtry `label` v jednom `docker ps` platí současně, proto dva dotazy.
  ids=$(
    docker ps --all --quiet --no-trunc --filter label=com.anico.environment=dev
    docker ps --all --quiet --no-trunc --filter label=com.anico.role=monitoring
  ) || return 1
  ids=$(sort -u <<<"$ids")
  # Existující produkční kontejner je povinný i bez seznamu (zastavený = chyba).
  prod_ids=$(docker ps --all --quiet --no-trunc --filter label=com.anico.environment=prod) || return 1
  if [[ -n "$ids" ]]; then
    # Kontejner smazaný mezi `ps` a `inspect` není chyba; ID neobsahují mezery.
    # shellcheck disable=SC2086
    docker inspect --format "$INSPECT_FORMAT{{\"\t\"}}0" $ids 2>/dev/null || true
  fi
  if [[ -n "$prod_ids" ]]; then
    # shellcheck disable=SC2086
    docker inspect --format "$INSPECT_FORMAT{{\"\t\"}}1" $prod_ids 2>/dev/null || true
  fi
}

# Zdravý kontejner nedokládá, že se mažou data zavřených účtů. Služby proto nevyřízené
# mazání opakovaně hlásí do logu (nejdéle po 30 minutách) a tady se hledá jen text hlášení.
readonly DELETION_PATTERN='User deletion (stalled|subscription cannot read messages)|Invalid user deletion event|Account deletion (overdue|state unavailable)'
deletion_failures() {
  local environment name names messages message
  for environment in dev prod; do
    names=$(docker ps --format '{{.Names}}' --filter "label=com.anico.environment=$environment") || return 1
    for name in $names; do
      # Do proměnné, ne rourou do `grep -q`: ten by s pipefail ukončil `docker logs` chybou.
      messages=$(docker logs --since 35m "$name" 2>&1 | grep -oE "$DELETION_PATTERN" | sort -u) || continue
      while read -r message; do printf '%s: %s\n' "$name" "$message"; done <<<"$messages"
    done
  done
}

report() {
  curl --fail --silent --show-error --max-time 10 --retry 3 --output /dev/null "$@"
}

main() {
  local url=${ANICO_WATCHDOG_PING_URL:-}
  if [[ ! "$url" =~ ^https://hc-ping\.com/[A-Za-z0-9_-]+(/[a-z0-9_-]+)?$ ]]; then
    echo 'ANICO_WATCHDOG_PING_URL is missing or invalid' >&2
    return 1
  fi
  local containers percent available failures=''
  # Docker nedostupný je selhání sám o sobě; ping proto odejde i tak.
  if containers=$(collect_containers); then
    failures+=$(container_failures <<<"$containers")$'\n'
    failures+=$(deletion_failures || echo 'deletion logs unavailable')$'\n'
  else
    failures+=$'docker unavailable\n'
  fi
  # Chyba měření se nahlásí jako "unknown", nesmí ukončit skript bez pingu.
  percent=$(df --output=pcent / | awk 'NR == 2 { gsub(/[^0-9]/, ""); print }') || percent=''
  available=$(awk '/^MemAvailable:/ { print $2 }' "$MEMINFO") || available=''
  failures+=$(disk_failure "$percent")$'\n'
  failures+=$(memory_failure "$available")
  failures=$(printf '%s\n' "$failures" | awk 'NF && !seen[$0]++')
  if [[ -n "$failures" ]]; then
    printf '%s\n' "$failures"
    report --data-binary "$failures" "$url/fail"
    return 1
  fi
  report "$url"
  echo 'All checks passed'
}

if [[ "${BASH_SOURCE[0]}" == "$0" ]]; then
  main
fi
