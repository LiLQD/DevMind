#!/usr/bin/env bash
# Run through Azure Run Command or manually on the host. No source build occurs.
set -euo pipefail
umask 077
root=/srv/devmind
prefix=ghcr.io/lilqd
export COMPOSE_FILE=${COMPOSE_FILE:-$root/compose.yaml}

release=$root/release.env
previous=$root/previous.env
[[ -d $root ]] || { echo 'Bootstrap the host first.' >&2; exit 1; }
# Never start a new release under host memory pressure. DevMind is expendable;
# the existing Yume containers and their limits are never modified here.
if [[ ${1:-} != --rollback ]]; then
  available=$(awk '/^MemAvailable:/ { print $2 }' /proc/meminfo)
  (( available >= 307200 )) || { echo 'Insufficient available RAM; preserving Yume.' >&2; exit 1; }
fi
/srv/devmind/bin/ingress-guard
exec 9>"$root/deploy.lock"
flock -n 9 || { echo 'Another deployment is running.' >&2; exit 1; }

read_ref() { sed -n "s/^$2=//p" "$1"; }
valid_ref() {
  [[ $1 == "$prefix/devmind-$2@sha256:"* && ${1#"$prefix/devmind-$2@sha256:"} =~ ^[0-9a-f]{64}$ ]]
}
write_release() {
  local target=$1 api=$2 web=$3 temporary
  temporary=$(mktemp "$root/.release.XXXXXX")
  printf 'API_IMAGE=%s\nWEB_IMAGE=%s\n' "$api" "$web" > "$temporary"
  mv -- "$temporary" "$target"
}
compose() {
  docker compose --project-name devmind --project-directory "$root" --env-file "$release" "$@"
}
ready() {
  local attempt
  for (( attempt=0; attempt<30; attempt++ )); do
    if compose exec -T nginx wget -q -T 3 -O /dev/null http://127.0.0.1:8080/api/ready &&
       compose exec -T nginx wget -q -T 3 -O /dev/null http://127.0.0.1:8080/; then
      return 0
    fi
    sleep 2
  done
  return 1
}

rollback=false
old_api='' old_web='' retired_api='' retired_web=''
if [[ -f $release ]]; then
  old_api=$(read_ref "$release" API_IMAGE)
  old_web=$(read_ref "$release" WEB_IMAGE)
  if ! valid_ref "$old_api" api || ! valid_ref "$old_web" web; then
    echo 'Invalid current release file.' >&2
    exit 1
  fi
fi
if [[ -f $previous ]]; then
  retired_api=$(read_ref "$previous" API_IMAGE)
  retired_web=$(read_ref "$previous" WEB_IMAGE)
fi
if [[ ${1:-} == --rollback && $# == 1 ]]; then
  rollback=true
  if [[ ! -f $previous ]]; then
    # Public acceptance can fail on the very first release. With no previous
    # pair to restore, close origin traffic and retain every uploaded file.
    if [[ -n $old_api ]]; then
      compose stop nginx api
      rm -f -- "$release"
      echo 'No previous pair exists; stopped the first release.'
      exit 0
    fi
    echo 'No release exists to roll back.' >&2
    exit 1
  fi
  api=$retired_api web=$retired_web
elif [[ $# == 2 ]]; then
  api=$1 web=$2
else
  echo 'Usage: deploy API_DIGEST WEB_DIGEST | deploy --rollback' >&2
  exit 1
fi
if ! valid_ref "$api" api || ! valid_ref "$web" web; then
  echo 'Use approved full image digests.' >&2
  exit 1
fi

# Normal releases must pull before changing state. Recovery can use exact local
# digest references when GHCR or Internet egress is unavailable.
for image in "$api" "$web"; do
  if [[ $rollback == true ]] && docker image inspect "$image" >/dev/null 2>&1; then
    continue
  fi
  docker pull --quiet "$image"
done
write_release "$release" "$api" "$web"
protected_host_ready() {
  local available
  available=$(awk '/^MemAvailable:/ { print $2 }' /proc/meminfo)
  (( available >= 131072 )) &&
    curl -fsS --max-time 15 https://yume.quangdung.dev/api/health >/dev/null &&
    cmp -s /srv/devmind/yume-before.txt <(docker inspect --format '{{.Id}} {{.State.StartedAt}}' yume-api-1 yume-nginx-1 yume-cloudflared-1)
}
if compose up -d --wait --wait-timeout 120 && ready && protected_host_ready; then
  if [[ -n $old_api && ( $old_api != "$api" || $old_web != "$web" ) ]]; then
    write_release "$previous" "$old_api" "$old_web"
  fi
  # Only retire this app's older digest references. Never run a global prune.
  for candidate in "$retired_api" "$retired_web"; do
    if [[ -n $candidate && $candidate != "$api" && $candidate != "$web" &&
          $candidate != "$old_api" && $candidate != "$old_web" &&
          ( $old_api != "$api" || $old_web != "$web" ) ]] &&
       { valid_ref "$candidate" api || valid_ref "$candidate" web; }; then
      docker image rm "$candidate" >/dev/null 2>&1 || true
    fi
  done
  echo 'Release passed internal frontend and database-readiness probes.'
  exit 0
fi

echo 'Deployment failed; restoring the previous image references.' >&2
if [[ -n $old_api ]]; then
  write_release "$release" "$old_api" "$old_web"
  if ! compose up -d --wait --wait-timeout 120 || ! ready; then
    echo 'Rollback also failed. Use the recovery runbook.' >&2
  fi
else
  # No previous release exists. Stop application traffic, preserve uploads.
  compose stop nginx api || true
  rm -f -- "$release"
fi
exit 1
