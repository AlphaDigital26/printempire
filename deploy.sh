#!/usr/bin/env bash
# =============================================================================
#  The Print Empire - one-command deploy
#
#  Run on the Hostinger server, inside the project folder:
#      bash deploy.sh            # deploy the latest code from GitHub (master)
#      bash deploy.sh --force    # discard any manual edits made on the server first
#
#  What it does:
#    1. Checks Node/npm/git and the .env file (email settings)
#    2. Pulls the latest code from GitHub
#    3. Installs dependencies (npm ci)
#    4. Restarts the app (PM2, or Passenger for hPanel Node.js apps)
#    5. Checks the site responds; if not, rolls back to the previous version
#
#  Optional settings (put before the command, e.g. BRANCH=website-rebrand bash deploy.sh):
#    BRANCH        git branch to deploy                  (default: master)
#    APP_NAME      PM2 process name                      (default: theprintempire, the live app's name)
#    RESTART_MODE  auto | pm2 | passenger | none         (default: auto)
#    HEALTH_URL    URL to check after deploy             (default: http://127.0.0.1:<PORT>/)
#    APP_DIR       project folder                        (default: the folder this script is in)
# =============================================================================
set -Eeuo pipefail

BRANCH="${BRANCH:-master}"
APP_NAME="${APP_NAME:-theprintempire}"
RESTART_MODE="${RESTART_MODE:-auto}"
FORCE=0

for arg in "$@"; do
    case "$arg" in
        --force) FORCE=1 ;;
        -h|--help) sed -n '2,24p' "$0"; exit 0 ;;
        *) echo "Unknown option: $arg (use --help)"; exit 1 ;;
    esac
done

# ---------- output helpers ----------
if [ -t 1 ]; then B=$'\e[1m'; G=$'\e[32m'; Y=$'\e[33m'; R=$'\e[31m'; C=$'\e[36m'; N=$'\e[0m'; else B=; G=; Y=; R=; C=; N=; fi
step() { echo; echo "${B}${C}==> $*${N}"; }
ok()   { echo "${G}  ✔ $*${N}"; }
warn() { echo "${Y}  ! $*${N}"; }
fail() { echo "${R}  ✘ $*${N}" >&2; exit 1; }
trap 'echo "${R}  ✘ Deploy stopped: command failed on line $LINENO${N}" >&2' ERR

APP_DIR="${APP_DIR:-$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)}"
cd "$APP_DIR"

echo "${B}The Print Empire - deploy${N}  ($(date '+%Y-%m-%d %H:%M:%S'))"
echo "Folder: $APP_DIR   Branch: $BRANCH"

# ---------- 1. pre-flight checks ----------
step "Checking the server"
for cmd in git node npm; do
    command -v "$cmd" >/dev/null 2>&1 || fail "'$cmd' is not installed on this server."
done
NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
[ "$NODE_MAJOR" -ge 18 ] || fail "Node.js 18 or newer is required (found $(node -v))."
ok "git, Node $(node -v), npm $(npm -v)"

[ -d .git ] || fail "This folder is not a git clone. Clone the repo first (see the first-time setup)."

[ -f .env ] || fail ".env is missing. Create it:  cp .env.example .env  then fill in the values."
env_value() {   # prints the value of KEY from .env (empty if missing), without quotes or \r
    local line
    line="$(grep -E "^$1=" .env 2>/dev/null | tail -n1 || true)"
    line="${line#*=}"; line="${line%$'\r'}"
    line="${line#\"}"; line="${line%\"}"; line="${line#\'}"; line="${line%\'}"
    printf '%s' "$line"
}
for key in SMTP_HOST SMTP_PORT SMTP_USER SMTP_PASS; do
    [ -n "$(env_value "$key")" ] || fail ".env: $key is empty. The contact form needs it to send emails."
done
PORT="$(env_value PORT)"; PORT="${PORT:-3000}"
ok ".env found (email: $(env_value SMTP_USER) via $(env_value SMTP_HOST), port $PORT)"

# ---------- 2. get the latest code ----------
step "Getting the latest code from GitHub ($BRANCH)"
# node_modules is ignored here: old versions of the repo tracked it, and npm ci rewrites it
DIRTY="$(git status --porcelain --untracked-files=no -- . ':(exclude)node_modules')"
if [ -n "$DIRTY" ]; then
    if [ "$FORCE" -eq 1 ]; then
        warn "Discarding manual changes made on the server (--force):"
        echo "$DIRTY" | sed 's/^/      /'
    else
        echo "$DIRTY" | sed 's/^/      /'
        fail "Files were edited directly on the server (listed above). Commit them on your computer instead,
     or run:  bash deploy.sh --force   to throw these server-side edits away."
    fi
fi

PREV_COMMIT="$(git rev-parse HEAD)"
git fetch --prune origin "$BRANCH"
# Safe: the check above stopped the deploy if anything besides node_modules was edited (unless --force)
git reset -q --hard HEAD
# Point the local branch exactly at GitHub's version (.env and other untracked files are kept)
git checkout -q -B "$BRANCH" "origin/$BRANCH"
NEW_COMMIT="$(git rev-parse HEAD)"

if [ "$PREV_COMMIT" = "$NEW_COMMIT" ]; then
    ok "Already up to date ($(git log -1 --format='%h %s'))"
else
    ok "Updated $(git rev-parse --short "$PREV_COMMIT") -> $(git rev-parse --short "$NEW_COMMIT")"
    git log -n 20 --format='      %h %s' "$PREV_COMMIT..$NEW_COMMIT"
fi

# ---------- 3. dependencies ----------
install_deps() {
    if [ -f package-lock.json ]; then
        npm ci --omit=dev --no-audit --no-fund --loglevel=error
    else
        npm install --omit=dev --no-audit --no-fund --loglevel=error
    fi
}
step "Installing dependencies"
install_deps
ok "Dependencies installed"

# ---------- 4. restart the app ----------
if [ "$RESTART_MODE" = "auto" ]; then
    if command -v pm2 >/dev/null 2>&1; then
        RESTART_MODE=pm2
    elif [ -d tmp ] || [ -f .htaccess ]; then
        RESTART_MODE=passenger   # hPanel "Node.js" apps run under Passenger
    else
        warn "PM2 is not installed; installing it (keeps the site running and restarts it after reboots)"
        npm install -g pm2 --no-audit --no-fund --loglevel=error || fail "Could not install PM2. Run:  npm install -g pm2   (may need sudo), then deploy again."
        RESTART_MODE=pm2
    fi
fi

port_in_use() { node -e "const s=require('net').createServer().once('error',()=>process.exit(0)).once('listening',()=>s.close(()=>process.exit(1))).listen($PORT)"; }

restart_app() {
    case "$RESTART_MODE" in
        pm2)
            if pm2 describe "$APP_NAME" >/dev/null 2>&1; then
                pm2 restart "$APP_NAME" --update-env >/dev/null
            else
                if port_in_use; then
                    fail "Port $PORT is already used by another process.
     - If the site already runs in PM2 under another name, see:  pm2 list
       then deploy with that name:  APP_NAME=<name> bash deploy.sh
     - If it was started by hand ('node server.js'), stop it first
       (find it with:  ps aux | grep node ), then deploy again."
                fi
                pm2 start server.js --name "$APP_NAME" --time >/dev/null
                pm2 save >/dev/null
                warn "First start under PM2. To auto-start after a server reboot, run once:  pm2 startup  (and the command it prints)"
            fi
            ;;
        passenger)
            mkdir -p tmp && touch tmp/restart.txt
            ;;
        none) ;;
        *) fail "Unknown RESTART_MODE '$RESTART_MODE' (use auto, pm2, passenger or none)" ;;
    esac
}
step "Restarting the app ($RESTART_MODE)"
restart_app
ok "Restart requested"

# ---------- 5. health check (with automatic rollback) ----------
if [ -z "${HEALTH_URL:-}" ] && [ "$RESTART_MODE" = "pm2" ]; then HEALTH_URL="http://127.0.0.1:$PORT/"; fi

check_site() {   # homepage must return 200, and server.js must NOT be downloadable
    node -e "
        const base = new URL(process.argv[1]);
        const lib = require(base.protocol === 'https:' ? 'https' : 'http');
        const status = (url) => new Promise((resolve, reject) => {
            const req = lib.get(url, { agent: false, timeout: 5000 }, res => { res.resume(); resolve(res.statusCode); });
            req.on('timeout', () => req.destroy(new Error('timed out')));
            req.on('error', reject);
        });
        (async () => {
            const home = await status(base);
            if (home !== 200) throw new Error('homepage returned ' + home);
            if (await status(new URL('/server.js', base)) === 200) throw new Error('server.js is publicly visible (old folder layout?)');
        })().then(() => { process.exitCode = 0; }, e => { console.error('   ' + e.message); process.exitCode = 1; });
    " "$HEALTH_URL"
}

if [ -n "${HEALTH_URL:-}" ]; then
    step "Checking the site: $HEALTH_URL"
    healthy=0
    for _ in $(seq 1 20); do
        if check_site 2>/dev/null; then healthy=1; break; fi
        sleep 1
    done
    if [ "$healthy" -ne 1 ]; then
        check_site || true
        if [ "$PREV_COMMIT" != "$NEW_COMMIT" ]; then
            warn "Site is not responding correctly. Rolling back to $(git rev-parse --short "$PREV_COMMIT")..."
            git reset -q --hard "$PREV_COMMIT"
            install_deps
            restart_app
            [ "$RESTART_MODE" = "pm2" ] && pm2 logs "$APP_NAME" --lines 30 --nostream || true
            fail "Deploy failed and was rolled back. See the log lines above for the reason."
        fi
        [ "$RESTART_MODE" = "pm2" ] && pm2 logs "$APP_NAME" --lines 30 --nostream || true
        fail "Site is not responding correctly. See the log lines above."
    fi
    ok "Site is up"
else
    warn "Skipping the site check (no local port to test in $RESTART_MODE mode). Set HEALTH_URL=https://www.theprintempire.in/ to enable it."
fi

# ---------- email status ----------
if [ "$RESTART_MODE" = "pm2" ]; then
    sleep 3
    SMTP_LINE="$(pm2 logs "$APP_NAME" --lines 50 --nostream 2>/dev/null | grep -E 'Email \(SMTP\)' | tail -n1 || true)"
    if echo "$SMTP_LINE" | grep -q 'ready'; then
        ok "Email: ready (contact form can send)"
    elif [ -n "$SMTP_LINE" ]; then
        warn "Email problem: ${SMTP_LINE#*: }"
    else
        warn "Email status not logged yet. Check with:  pm2 logs $APP_NAME"
    fi
fi

trap - ERR
echo
echo "${G}${B}Deploy complete:${N} $(git log -1 --format='%h %s')"
