#!/usr/bin/env bash
# Disposable GitHub-hosted runner only. No VM or real tunnel.
set -euo pipefail
[[ ${GITHUB_ACTIONS:-} == true && ${RUNNER_ENVIRONMENT:-} == github-hosted ]]
cd "$(dirname "$0")"
export DEVMIND_EDGE_NETWORK=devmind-test-edge
export DEVMIND_API_IMAGE=devmind-api:test DEVMIND_WEB_IMAGE=devmind-web:test
export DEVMIND_ENV_FILE="$RUNNER_TEMP/devmind.env"
docker network create --subnet 172.30.10.0/28 --ip-range 172.30.10.8/29 "$DEVMIND_EDGE_NETWORK"
cat > "$DEVMIND_ENV_FILE" <<EOF
MONGODB_URI=mongodb://mongo:27017/devmind_test
REDIS_URL=redis://redis:6379
COOKIE_AUTH_ORIGINS=https://devmind.quangdung.dev
COOKIE_AUTH_JWT_SECRET=$(openssl rand -hex 32)
COOKIE_AUTH_CSRF_SECRET=$(openssl rand -hex 32)
GEMINI_API_KEY=unused-in-smoke
EOF
docker compose create
docker run -d --network devmind_app --name mongo mongo:8
docker run -d --network devmind_app --name redis redis:7
trap 'docker compose logs --tail 40' ERR
docker compose up -d --wait --wait-timeout 100
probe() {
  docker run --rm --network "$DEVMIND_EDGE_NETWORK" --ip 172.30.10.2 \
    curlimages/curl:8.12.1 -sS --max-time 10 -H 'Host: devmind.quangdung.dev' "$@"
}
https() { probe -H 'X-Forwarded-Proto: https' "$@"; }
https -f http://devmind-web:8080/notes | grep -q 'id="root"'
https -f http://devmind-web:8080/api/ready | grep -q '"READY"'
[[ $(https -o /dev/null -w '%{http_code}' http://devmind-web:8080/api/notes) == 401 ]]
[[ $(probe -o /dev/null -w '%{redirect_url}' 'http://devmind-web:8080/path?q=1') == 'https://devmind.quangdung.dev/path?q=1' ]]
