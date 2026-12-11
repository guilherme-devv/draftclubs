#!/usr/bin/env bash
# Deploy por "pull": roda via cron no servidor, baixa a imagem :latest do GHCR
# e recria o container só quando houver versão nova. Os dados ficam no volume (não são afetados).
#
#   */2 * * * * /home/prodater/proclubs-hub/deploy/auto-deploy.sh >> /var/tmp/proclubs-hub-deploy.log 2>&1
set -euo pipefail
cd "$(dirname "$0")/.."
exec 9>/tmp/proclubs-hub-deploy.lock
flock -n 9 || exit 0

docker compose pull -q proclubs-hub
image=$(docker compose config --images proclubs-hub)
running=$(docker inspect -f '{{.Image}}' "$(docker compose ps -q proclubs-hub)" 2>/dev/null || echo none)
latest=$(docker image inspect -f '{{.Id}}' "$image")

if [ "$running" != "$latest" ]; then
  echo "[$(date -Is)] nova imagem ${latest:7:12} (era ${running:7:12}) — recriando"
  docker compose up -d --remove-orphans proclubs-hub
  docker image prune -f >/dev/null
fi
