#!/usr/bin/env bash
# Runs ON THE SERVER. Activates a release that CI has uploaded to /srv/dualvel/releases/<id>.
#   release.sh <release-id>
# Layout:
#   /srv/dualvel/releases/<id>/{backend,frontend/dist}   one folder per deploy
#   /srv/dualvel/current -> releases/<id>                what is live
#   /srv/dualvel/shared/{backend.env,uploads}            survives every deploy
#   /srv/dualvel/venv                                    Python environment
set -euo pipefail

APP=/srv/dualvel
RELEASE="${1:?release id required}"
DIR="$APP/releases/$RELEASE"

[ -d "$DIR/backend" ] || { echo "missing $DIR/backend"; exit 1; }
[ -f "$DIR/frontend/dist/index.html" ] || { echo "missing frontend build"; exit 1; }

echo "==> python dependencies"
[ -d "$APP/venv" ] || python3 -m venv "$APP/venv"
"$APP/venv/bin/pip" install --quiet --upgrade pip
"$APP/venv/bin/pip" install --quiet -r "$DIR/backend/requirements.txt"

echo "==> switch"
PREVIOUS="$(readlink -f "$APP/current" || true)"
ln -sfn "$DIR" "$APP/current.new"
mv -Tf "$APP/current.new" "$APP/current"
sudo systemctl restart dualvel-api

echo "==> health check"
for i in $(seq 1 20); do
  if curl -fsS http://127.0.0.1:8000/api/health >/dev/null; then
    echo "healthy"
    sudo systemctl reload nginx
    # keep the five newest releases
    ls -1dt "$APP"/releases/*/ | tail -n +6 | xargs -r rm -rf
    exit 0
  fi
  sleep 2
done

echo "!! health check failed, rolling back"
if [ -n "$PREVIOUS" ] && [ -d "$PREVIOUS" ]; then
  ln -sfn "$PREVIOUS" "$APP/current"
  sudo systemctl restart dualvel-api
fi
exit 1
