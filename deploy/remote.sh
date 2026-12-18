#!/usr/bin/env bash
# Run the bot in Docker on another machine over SSH.
#   RAIDBOT_SSH=root@my-server deploy/remote.sh deploy     tests here -> copy code -> build (tests again) -> restart
#   RAIDBOT_SSH=root@my-server deploy/remote.sh token      store the Discord bot token (typed hidden, never in git/chat)
#   RAIDBOT_SSH=root@my-server deploy/remote.sh tz America/Chicago    time zone the Create raid form reads times in
#   RAIDBOT_SSH=root@my-server deploy/remote.sh status|logs|invite
# Optional: RAIDBOT_DIR (default /opt/raidbot; on Unraid use /mnt/user/appdata/raidbot), RAIDBOT_USER (uid:gid, default 1000:1000; Unraid 99:100)
set -euo pipefail
: "${RAIDBOT_SSH:?set RAIDBOT_SSH=user@host}"
DIR=${RAIDBOT_DIR:-/opt/raidbot}
U=${RAIDBOT_USER:-1000:1000}
cd "$(dirname "$0")/.."

case "${1:-}" in
  deploy)
    py=python3; [ -x .venv/bin/python ] && py=.venv/bin/python
    $py -m unittest discover -s tests -q 2>&1 | tail -1 | grep -q '^OK' || { echo "tests fail - not deploying"; exit 1; }
    ssh "$RAIDBOT_SSH" "rm -rf $DIR/src && mkdir -p $DIR/src $DIR/data $DIR/config && chown $U $DIR/data"
    git ls-files -z --cached --others --exclude-standard | rsync -a --from0 --files-from=- ./ "$RAIDBOT_SSH:$DIR/src/"
    ssh "$RAIDBOT_SSH" bash -s <<REMOTE
set -euo pipefail
old=\$(docker image inspect -f '{{.Id}}' raidbot:latest 2>/dev/null || true)
docker build -q -t raidbot:latest $DIR/src >/dev/null
new=\$(docker image inspect -f '{{.Id}}' raidbot:latest)
docker rm -f raidbot >/dev/null 2>&1 || true
[ -n "\$old" ] && [ "\$old" != "\$new" ] && docker rmi "\$old" >/dev/null 2>&1 || true
[ -f $DIR/config/token ] || { echo "image built; not started - no token yet: run deploy/remote.sh token, then deploy again"; exit 0; }
docker run -d --name raidbot --restart always --init --user $U -v $DIR/data:/data -v $DIR/config:/config:ro raidbot:latest >/dev/null
REMOTE
    echo "deployed $(git rev-parse --short HEAD 2>/dev/null || echo '?')" ;;
  token)
    read -rsp "Discord bot token (Developer Portal > your app > Bot > Reset Token; input hidden): " t; echo
    [[ "$t" =~ ^[A-Za-z0-9_.-]{50,}$ ]] || { echo "that doesn't look like a bot token"; exit 1; }
    printf '%s' "$t" | ssh "$RAIDBOT_SSH" "mkdir -p $DIR/config && umask 077 && cat > $DIR/config/token && chown $U $DIR/config/token && (docker restart raidbot >/dev/null 2>&1 || true)"
    unset t; echo "saved" ;;
  tz)
    tz=${2:?usage: deploy/remote.sh tz America/Chicago}
    [[ -f /usr/share/zoneinfo/$tz ]] || { echo "unknown time zone $tz"; exit 1; }
    ssh "$RAIDBOT_SSH" "mkdir -p $DIR/config && docker run --rm -i --user 0 -v $DIR/config:/config raidbot:latest python - /config/settings.json '$tz'" <<'PY'
import json, os, sys
p, tz = sys.argv[1], sys.argv[2]
cfg = json.load(open(p)) if os.path.exists(p) else {}
cfg["tz"] = tz
json.dump(cfg, open(p, "w"), indent=1)
os.chmod(p, 0o644)
print("settings:", cfg)
PY
    ssh "$RAIDBOT_SSH" "docker restart raidbot >/dev/null 2>&1 || true" ;;
  status) ssh "$RAIDBOT_SSH" "docker ps -a --filter name=raidbot --format '{{.Names}}\t{{.Status}}'; docker logs --tail 15 raidbot 2>&1" ;;
  logs) ssh -t "$RAIDBOT_SSH" docker logs -f --tail 50 raidbot ;;
  invite) ssh "$RAIDBOT_SSH" "docker logs raidbot 2>&1 | grep -o 'https://discord.com/oauth2[^ ]*' | tail -1" ;;
  *) sed -n '2,8p' "$0"; exit 2 ;;
esac
