#!/usr/bin/env bash
# Install Enerthya Host on Linux (or WSL2 on Windows), the Coolify way: one
# script, Docker only.
#
#   curl -fsSL https://cdn.enerthya.website/install.sh | sudo bash
#   install.sh --check                  # report the host, install nothing
#   install.sh --version v0.3.0         # pin a release
#   install.sh --bind 0.0.0.0 --port 8420
#   install.sh --restore FILE           # fill a new install from a panel backup
#
# One command installs the panel, the deploy worker and proxy, applies
# migrations and waits for the healthcheck. State lives in /data/enerthya.
# Rerun the same command to upgrade. When run interactively it also asks
# whether to install the enerthya-host CLI in /usr/local/bin.
set -euo pipefail

REPO="Versune/enerthya-host"
CDN="https://cdn.enerthya.website"
DATA_DIR="${ENERTHYA_HOME:-/data/enerthya}"
ENV_FILE="$DATA_DIR/.env"
VERSION=""
CHECK_ONLY=0
BIND="${ENERTHYA_BIND:-}"
PORT="${ENERTHYA_PORT:-}"
PUBLIC_URL="${BETTER_AUTH_URL:-}"
unset ORIGINS_OVERRIDE
if [ "${BETTER_AUTH_TRUSTED_ORIGINS+x}" ]; then
  ORIGINS_OVERRIDE="$BETTER_AUTH_TRUSTED_ORIGINS"
fi
CLI_CHOICE="${ENERTHYA_CLI:-}"
RESTORE=""
DATE="$(date +%Y%m%d-%H%M%S)"
LOG_FILE="$DATA_DIR/install-$DATE.log"
ORIGINAL_ARGS=("$@")

# Colour, gum styling and emoji only on a terminal, so CI transcripts and
# piped logs stay plain text.
PRETTY=0
if [ -t 1 ] && [ -z "${NO_COLOR:-}" ] && [ "${TERM:-dumb}" != "dumb" ]; then
  PRETTY=1
  C_BOLD=$'\033[1m' C_DIM=$'\033[2m' C_RED=$'\033[31m' C_GREEN=$'\033[32m'
  C_YELLOW=$'\033[33m' C_BLUE=$'\033[34m' C_CYAN=$'\033[36m' C_MAGENTA=$'\033[35m'
  C_RESET=$'\033[0m'
else
  C_BOLD="" C_DIM="" C_RED="" C_GREEN="" C_YELLOW="" C_BLUE="" C_CYAN="" C_MAGENTA="" C_RESET=""
fi

# The script is often piped into bash, where $0 is "bash": reading the header
# from the file would print nothing. The usage is carried here instead.
usage() {
  cat <<'USAGE'
Install Enerthya Host (Linux or WSL2), Docker only.

  install.sh                 install or upgrade to the latest release
  install.sh --version vX.Y.Z   pin a release
  install.sh --bind ADDR     host interface for the panel (default 127.0.0.1)
  install.sh --port N        host port for the panel (default 8420)
  install.sh --url URL       the origin users open; must match the browser URL
  install.sh --restore FILE  fill a new install from a panel backup; needs the
                             ENCRYPTION_KEY of the install that made it
  install.sh --check         report the host; install nothing

One command installs the panel, deploy worker and proxy together. When run
interactively it also asks whether to install the enerthya-host CLI in
/usr/local/bin (it needs Node.js 24+ to run). State lives in /data/enerthya.
Rerunning the same command upgrades in place; an upgrade that cannot start the
new version leaves the previous one running.
USAGE
}

die() { printf '%s❌ ERROR:%s %s\n' "$C_RED$C_BOLD" "$C_RESET" "$*" >&2; exit 2; }

need_value() { [ -n "${2:-}" ] || die "$1 needs a value"; }

while [ $# -gt 0 ]; do
  case "$1" in
    --version) need_value "$1" "${2:-}"; VERSION="$2"; shift 2 ;;
    --bind) need_value "$1" "${2:-}"; BIND="$2"; shift 2 ;;
    --port) need_value "$1" "${2:-}"; PORT="$2"; shift 2 ;;
    --url) need_value "$1" "${2:-}"; PUBLIC_URL="$2"; shift 2 ;;
    --check) CHECK_ONLY=1; shift ;;
    --restore) need_value "$1" "${2:-}"; RESTORE="$2"; shift 2 ;;
    -h|--help) usage; exit 0 ;;
    *) die "unknown argument: $1 (try --help)" ;;
  esac
done

if [ -n "$RESTORE" ]; then
  [ -r "$RESTORE" ] || die "Cannot read $RESTORE."
  [ "$(head -c 5 "$RESTORE")" = "PGDMP" ] || die "$RESTORE is not a panel backup."
  RESTORE="$(cd "$(dirname "$RESTORE")" && pwd)/$(basename "$RESTORE")"
fi
# Given on the command line, it wins over the one a previous run generated.
GIVEN_ENCRYPTION_KEY="${ENCRYPTION_KEY:-}"

have() { command -v "$1" >/dev/null 2>&1; }
docker_ready() { have docker && docker info >/dev/null 2>&1 && docker compose version >/dev/null 2>&1; }
node_supported() {
  have node || return 1
  local major
  major="$(node -p 'Number(process.versions.node.split(".")[0])' 2>/dev/null || echo 0)"
  case "$major" in ''|*[!0-9]*) return 1 ;; esac
  [ "$major" -ge 24 ]
}

# gum (Charmbracelet) draws the banner, styles and emoji shortcodes. It is
# fetched once into the data dir, verified by SHA-256, and never required:
# without it the same messages fall back to plain ANSI and literal emoji.
GUM_VERSION="2.0.2"
GUM_BIN=""
plain_emoji() {
  local text="$1"
  text="${text//:globe_with_meridians:/🌐}"
  text="${text//:rocket:/🚀}"
  text="${text//:package:/📦}"
  text="${text//:whale:/🐳}"
  text="${text//:closed_lock_with_key:/🔐}"
  text="${text//:framed_picture:/🖼️}"
  text="${text//:file_cabinet:/🗄️}"
  text="${text//:dna:/🧬}"
  text="${text//:test_tube:/🧪}"
  text="${text//:gear:/⚙️}"
  text="${text//:recycle:/♻️}"
  text="${text//:tada:/🎉}"
  text="${text//:file_folder:/📁}"
  text="${text//:scroll:/📜}"
  text="${text//:floppy_disk:/💾}"
  text="${text//:lock:/🔒}"
  text="${text//:desktop_computer:/🖥️}"
  text="${text//:jigsaw:/🧩}"
  text="${text//:mag:/🔍}"
  text="${text//:mag_right:/🔎}"
  text="${text//:broom:/🧹}"
  text="${text//:wrench:/🔧}"
  text="${text//:shield:/🛡️}"
  text="${text//:sparkles:/✨}"
  text="${text//:white_check_mark:/✅}"
  text="${text//:warning:/⚠️}"
  text="${text//:x:/❌}"
  text="${text//:computer:/💻}"
  text="${text//:label:/🏷️}"
  printf '%s' "$text"
}
format_emoji() {
  local text="$1" rendered=""
  if [ -n "$GUM_BIN" ] && [ "$PRETTY" = "1" ]; then
    rendered="$(printf '%s\n' "$text" | "$GUM_BIN" format -t emoji 2>/dev/null || true)"
    if [ -n "$rendered" ]; then
      printf '%s\n' "$rendered" | sed 's/[[:space:]]*$//'
      return 0
    fi
  fi
  plain_emoji "$text"
  printf '\n'
}
setup_gum() {
  [ "$PRETTY" = "1" ] || return 0
  [ -n "$GUM_BIN" ] && return 0
  have curl || return 0
  have sha256sum || return 0
  local arch="" asset="" sha="" dir tmp url digest found
  case "$(uname -m 2>/dev/null || true)" in
    x86_64|amd64)
      arch=x86_64
      asset="gum_${GUM_VERSION}_Linux_x86_64.tar.gz"
      sha="d842e06d93dbed90af48cb8dd10698db6f22e331fc40346bb37bbc753109edc2"
      ;;
    aarch64|arm64)
      arch=arm64
      asset="gum_${GUM_VERSION}_Linux_arm64.tar.gz"
      sha="8ebf8b54ec1e8c81f2bb58b59ff9b70998186a4d11375f0cf357b80e0ccfa1d5"
      ;;
    armv7l|armv7)
      arch=armv7
      asset="gum_${GUM_VERSION}_Linux_armv7.tar.gz"
      sha="a7ee9b68052e401c47335982fec7fc1d246868abfe6b542654432ee2df7a8141"
      ;;
    armv6l|armv6)
      arch=armv6
      asset="gum_${GUM_VERSION}_Linux_armv6.tar.gz"
      sha="3589848314d33adc47b1852774d10808dd7c0c055f71b09a2cc60b6887429454"
      ;;
    i386|i686)
      arch=i386
      asset="gum_${GUM_VERSION}_Linux_i386.tar.gz"
      sha="43332d42cf809434c884a51ff7f0c624e2c8c5fc2585f5153845ff691b8f45a4"
      ;;
    *) return 0 ;;
  esac
  dir="$DATA_DIR/tools/gum-$GUM_VERSION-$arch"
  if [ -x "$dir/gum" ] && [ -f "$dir/.verified" ]; then
    GUM_BIN="$dir/gum"
    return 0
  fi
  tmp="$(mktemp -d 2>/dev/null || true)"
  [ -n "$tmp" ] || return 0
  url="https://github.com/charmbracelet/gum/releases/download/v${GUM_VERSION}/${asset}"
  if curl -fsSL --connect-timeout 10 --max-time 90 "$url" -o "$tmp/$asset" 2>/dev/null; then
    digest="$(sha256sum "$tmp/$asset" 2>/dev/null | awk '{print $1}' || true)"
    if [ "$digest" = "$sha" ] && tar -xzf "$tmp/$asset" -C "$tmp" 2>/dev/null; then
      found="$(find "$tmp" -maxdepth 2 -type f -name gum | head -n 1 || true)"
      if [ -n "$found" ] && mkdir -p "$dir" && cp "$found" "$dir/gum" && chmod 0755 "$dir/gum"; then
        touch "$dir/.verified"
        GUM_BIN="$dir/gum"
      fi
    fi
  fi
  rm -rf "$tmp"
}
say() {
  local line
  line="$(format_emoji "$*")"
  printf '%s\n' "$line" | tee -a "$LOG_FILE"
}
step() {
  local line
  line="$(format_emoji "$*")"
  if [ -n "$GUM_BIN" ] && [ "$PRETTY" = "1" ]; then
    printf '\n' | tee -a "$LOG_FILE"
    "$GUM_BIN" style --bold --foreground 45 "$line" | tee -a "$LOG_FILE"
  else
    printf '\n%s%s%s\n' "$C_BOLD$C_CYAN" "$line" "$C_RESET" | tee -a "$LOG_FILE"
  fi
}
ok() {
  local line
  line="$(format_emoji ":white_check_mark: $*")"
  if [ -n "$GUM_BIN" ] && [ "$PRETTY" = "1" ]; then
    "$GUM_BIN" style --foreground 42 "  $line" | tee -a "$LOG_FILE"
  else
    printf '  %s%s%s\n' "$C_GREEN" "$line" "$C_RESET" | tee -a "$LOG_FILE"
  fi
}
warn() {
  local line
  line="$(format_emoji ":warning: $*")"
  if [ -n "$GUM_BIN" ] && [ "$PRETTY" = "1" ]; then
    "$GUM_BIN" style --foreground 214 "  $line" | tee -a "$LOG_FILE"
  else
    printf '  %s%s%s\n' "$C_YELLOW" "$line" "$C_RESET" | tee -a "$LOG_FILE"
  fi
}
headline() {
  local line
  line="$(format_emoji "$*")"
  if [ -n "$GUM_BIN" ] && [ "$PRETTY" = "1" ]; then
    "$GUM_BIN" style --bold --foreground 42 "$line" | tee -a "$LOG_FILE"
  else
    printf '%s%s%s\n' "$C_GREEN$C_BOLD" "$line" "$C_RESET" | tee -a "$LOG_FILE"
  fi
}
fail() {
  local line
  line="$(format_emoji ":x: ERROR: $*")"
  if [ -n "$GUM_BIN" ] && [ "$PRETTY" = "1" ]; then
    "$GUM_BIN" style --bold --foreground 196 "$line" | tee -a "$LOG_FILE" >&2
  else
    printf '%s%s%s\n' "$C_RED$C_BOLD" "$line" "$C_RESET" | tee -a "$LOG_FILE" >&2
  fi
  exit 2
}
print_banner() {
  if [ -n "$GUM_BIN" ] && [ "$PRETTY" = "1" ]; then
    "$GUM_BIN" style --border double --border-foreground 212 --foreground 212 \
      --padding "1 3" --align center --width 55 --bold \
      "$(format_emoji ':globe_with_meridians: Enerthya Host Installer')" \
      "$(format_emoji 'Self-hosted PaaS: your servers, your data.')" |
      tee -a "$LOG_FILE"
    printf '\n' | tee -a "$LOG_FILE"
  else
    printf '\n%s%s' "$C_MAGENTA" "$C_BOLD"
    printf '%s\n' "┌─────────────────────────────────────────────────────────┐"
    printf '│            %s Enerthya Host Installer                  │\n' "$(plain_emoji ':globe_with_meridians:')"
    printf '%s\n' "├─────────────────────────────────────────────────────────┤"
    printf '%s\n' "│  Self-hosted PaaS: your servers, your data.            │"
    printf '%s\n' "└─────────────────────────────────────────────────────────┘"
    printf '%s\n' "$C_RESET"
  fi
}

if [ "$CHECK_ONLY" = "1" ]; then
  printf '\n%s%s Enerthya Host host check%s\n\n' "$C_BOLD$C_CYAN" "$(plain_emoji ':mag_right:')" "$C_RESET"
  if [ -r /etc/os-release ]; then
    # shellcheck disable=SC1091
    ( . /etc/os-release; printf '  %s OS:       %s\n' "$(plain_emoji ':desktop_computer:')" "${PRETTY_NAME:-${ID:-unknown}}" )
  fi
  printf '  %s Docker:   %s\n' "$(plain_emoji ':whale:')" "$(docker --version 2>/dev/null || echo 'not installed')"
  printf '  %s Compose:  %s\n' "$(plain_emoji ':jigsaw:')" "$(docker compose version 2>/dev/null || echo 'not installed')"
  printf '  %s Data dir: %s\n' "$(plain_emoji ':file_folder:')" "$DATA_DIR"
  if docker_ready; then
    printf '\n%s%s Docker with Compose is ready.%s\n' "$C_GREEN" "$(plain_emoji ':white_check_mark:')" "$C_RESET"
    exit 0
  fi
  printf '\n%s%s Docker with Compose is unavailable to the current user.%s\n' "$C_YELLOW" "$(plain_emoji ':warning:')" "$C_RESET" >&2
  exit 1
fi

[ "$(id -u)" = "0" ] || {
  have sudo || die "Run as root (sudo) — Docker and /data need it."
  if [ -f "$0" ]; then
    exec sudo -E bash "$0" "${ORIGINAL_ARGS[@]}"
  fi
  die "Run it as root: curl -fsSL .../install.sh | sudo bash"
}

mkdir -p "$DATA_DIR"
have flock || die "flock is required (util-linux)."
exec 9>"$DATA_DIR/.install.lock"
flock -n 9 || die "Another install is already running on this host ($DATA_DIR/.install.lock)."
: >"$LOG_FILE"
exec > >(tee -a "$LOG_FILE") 2>&1

# ---- welcome and CLI choice -------------------------------------------------
setup_gum
print_banner
say ":sparkles: one script, Docker only · $(date -u +%Y-%m-%dT%H:%M:%SZ)"

SAVED_CLI="$(sed -n 's/^ENERTHYA_CLI=//p' "$ENV_FILE" 2>/dev/null | tail -1 || true)"
case "$SAVED_CLI" in yes|no) ;; *) SAVED_CLI="" ;; esac
case "$CLI_CHOICE" in yes|no) ;; *) CLI_CHOICE="$SAVED_CLI" ;; esac
case "$CLI_CHOICE" in yes|no) ;; *) CLI_CHOICE="" ;; esac
choose_cli() {
  local answer=""
  if [ -e /dev/tty ] && (exec </dev/tty) 2>/dev/null; then
    if [ -n "$GUM_BIN" ] && [ "$PRETTY" = "1" ]; then
      if "$GUM_BIN" confirm --default=true --affirmative "Install" --negative "Skip" \
        --prompt.foreground 212 \
        "$(format_emoji ':computer: Install the enerthya-host CLI in /usr/local/bin? (needs Node.js 24+)')" \
        </dev/tty >/dev/tty; then
        CLI_INSTALL=yes
      else
        CLI_INSTALL=no
      fi
      return 0
    fi
    printf '\n  %s %s [Y/n] (needs Node.js 24+) ' "$(plain_emoji ':computer:')" \
      "Install the enerthya-host CLI in /usr/local/bin?" >/dev/tty
    read -r answer </dev/tty || answer=""
    printf '\n' >/dev/tty
  fi
  case "$answer" in
    n|N|no|NO) CLI_INSTALL=no ;;
    *) CLI_INSTALL=yes ;;
  esac
}
if [ -n "$CLI_CHOICE" ]; then CLI_INSTALL="$CLI_CHOICE"
else choose_cli; fi
CLI_NOTE="not installed"
if [ "$CLI_INSTALL" = "yes" ]; then
  say "  :computer: CLI      will be installed in /usr/local/bin (enerthya-host)"
else
  say "  :computer: CLI      will not be installed"
fi

# ---- distribution and packages --------------------------------------------
step ":mag: Detecting the operating system"
[ -r /etc/os-release ] || fail "Unsupported system: /etc/os-release is missing."
# shellcheck disable=SC1091
OS_ID="$(. /etc/os-release && echo "${ID:-unknown}")"
OS_LIKE="$(. /etc/os-release && echo "${ID_LIKE:-}")"
OS_VERSION="$(. /etc/os-release && echo "${VERSION_ID:-rolling}")"
say "  $OS_ID $OS_VERSION"

install_packages() {
  case " $OS_ID $OS_LIKE " in
    *" debian "*|*" ubuntu "*)
      export DEBIAN_FRONTEND=noninteractive
      apt-get update -y
      apt-get install -y curl ca-certificates jq openssl tar gzip
      ;;
    *" fedora "*|*" rhel "*|*" centos "*|*" rocky "*|*" almalinux "*|*" amzn "*)
      (have dnf || yum install -y dnf)
      dnf install -y curl ca-certificates jq openssl tar gzip
      ;;
    *" arch "*|*" manjaro "*)
      pacman -Sy --noconfirm --needed curl ca-certificates jq openssl tar gzip
      ;;
    *" alpine "*)
      apk update && apk add curl ca-certificates jq openssl tar gzip
      ;;
    *" suse "*|*" opensuse "*)
      zypper --non-interactive refresh
      zypper --non-interactive install curl ca-certificates jq openssl tar gzip
      ;;
    *) fail "Unsupported distribution: $OS_ID. Install curl, jq, openssl and Docker manually." ;;
  esac
}

if ! have curl || ! have jq || ! have openssl; then
  step ":package: Installing required packages"
  install_packages
fi
have curl || fail "curl is required."
have jq || fail "jq is required."
setup_gum

# ---- docker -----------------------------------------------------------------
install_docker() {
  step ":whale: Installing Docker"
  curl -fsSL https://get.docker.com | sh
  if have systemctl; then systemctl enable --now docker; fi
  if ! docker compose version >/dev/null 2>&1; then
    case " $OS_ID $OS_LIKE " in
      *" debian "*|*" ubuntu "*) apt-get install -y docker-compose-plugin ;;
      *" fedora "*|*" rhel "*|*" centos "*) dnf install -y docker-compose-plugin ;;
      *" arch "*) pacman -S --noconfirm --needed docker-compose ;;
      *" alpine "*) apk add docker-cli-compose ;;
    esac
  fi
}

if ! docker_ready; then
  install_docker
  have docker || fail "Docker could not be installed."
fi
docker_ready || fail "Docker is installed but the daemon or Compose is not reachable."
say "  $(docker --version)"

# ---- release ----------------------------------------------------------------
step ":globe_with_meridians: Downloading Enerthya Host"
if [ -z "$VERSION" ]; then
  # The CDN only names a release once its package is there. It may be an hour
  # behind GitHub, which answers when the CDN does not.
  VERSION="$(curl -fsSL --connect-timeout 10 --max-time 20 "$CDN/versions.json" 2>/dev/null |
    jq -r '."enerthya-host".version | select(test("^[0-9]+\\.[0-9]+\\.[0-9]+$")) | "v" + .' 2>/dev/null || true)"
  # Never below what is installed: the database may already have newer tables.
  INSTALLED="$(sed -n 's/^ENERTHYA_VERSION=//p' "$ENV_FILE" 2>/dev/null | tail -1 || true)"
  if [ "$(printf '%s\n%s\n' "$VERSION" "$INSTALLED" | sort -V | tail -1)" != "$VERSION" ]; then VERSION=""; fi
  if [ -z "$VERSION" ]; then
    VERSION="$(curl -fsSL "https://api.github.com/repos/$REPO/releases/latest" | jq -r .tag_name || true)"
  fi
  [ -n "$VERSION" ] && [ "$VERSION" != "null" ] || fail "No release found; pass --version."
fi
say "  Version $VERSION"

SOURCE="$DATA_DIR/source/$VERSION"
# A marker, not "does Dockerfile exist": an interrupted extraction left the
# Dockerfile behind and the next run skipped the checksum over a partial tree.
# Without the marker the artifact is downloaded and verified again.
if [ ! -f "$SOURCE/.verified" ]; then
  TMP="$(mktemp -d)"
  trap 'rm -rf "$TMP"' EXIT
  BASE="https://github.com/$REPO/releases/download/$VERSION"
  ASSET="enerthya-host-$VERSION.tar.gz"
  matches_checksum() { ( cd "$TMP" && grep " $ASSET\$" SHA256SUMS | sha256sum --check --status - ) 2>/dev/null; }
  # The checksum comes from GitHub and the package from the CDN, so one of them
  # alone cannot replace what gets installed. The CDN's copy of the checksum is
  # for a host that cannot reach GitHub.
  #
  # A release exists the moment its tag does; the artifact is attached by a
  # later workflow. Running the installer in that window used to fail with a
  # bare 404, so the download retries and explains itself if it still cannot.
  curl -fsSL --connect-timeout 10 --retry 6 --retry-delay 5 --retry-all-errors "$BASE/SHA256SUMS" -o "$TMP/SHA256SUMS" ||
    curl -fsSL --connect-timeout 10 "$CDN/packages/$VERSION/SHA256SUMS" -o "$TMP/SHA256SUMS" ||
    fail "Could not download SHA256SUMS for $VERSION. If this release was just published, its artifact may still be uploading; retry in a minute."
  # Some routes to the CDN crawl. Below 500 KB/s for five seconds, GitHub is used.
  if ! curl -fsSL --connect-timeout 10 --speed-limit 500000 --speed-time 5 \
    "$CDN/packages/$VERSION/$ASSET" -o "$TMP/$ASSET" 2>/dev/null || ! matches_checksum; then
    warn "Not available from the CDN; downloading from GitHub"
    rm -f "$TMP/$ASSET"
    curl -fsSL --retry 6 --retry-delay 5 --retry-all-errors "$BASE/$ASSET" -o "$TMP/$ASSET" ||
      fail "Could not download $ASSET."
    matches_checksum || fail "Checksum verification failed for $ASSET."
  fi
  ok "Checksum verified"
  mkdir -p "$TMP/unpacked"
  tar -xzf "$TMP/$ASSET" -C "$TMP/unpacked" --strip-components=1
  for path in Dockerfile compose.yml drizzle apps/web/server.js apps/worker/dist/index.cjs; do
    [ -e "$TMP/unpacked/$path" ] || fail "$ASSET is missing $path"
  done
  # The image CI built from this same tree and tested, by digest. Optional: a
  # release without it, or a host that cannot pull it, builds the image here.
  curl -fsSL --connect-timeout 10 --max-time 20 "$BASE/IMAGE" -o "$TMP/unpacked/IMAGE" 2>/dev/null ||
    rm -f "$TMP/unpacked/IMAGE"
  rm -rf "$SOURCE"
  mkdir -p "$(dirname "$SOURCE")"
  mv "$TMP/unpacked" "$SOURCE"
  touch "$SOURCE/.verified"
  rm -rf "$TMP"
  trap - EXIT
fi

# ---- secrets ----------------------------------------------------------------
step ":closed_lock_with_key: Writing environment"
gen_secret() { openssl rand -base64 32 | tr -d '\n'; }
# Settings an operator added by hand (S3 credentials today, anything ENERTHYA_*
# later) are not written by this script, so they are carried over explicitly.
# Without this, every upgrade silently dropped ENERTHYA_S3_* and backups went
# back to local-only storage.
PRESERVED_ENV=""
FIRST_INSTALL=1
if [ -f "$ENV_FILE" ]; then
  FIRST_INSTALL=0
  PRESERVED_ENV="$(grep -E '^ENERTHYA_[A-Z0-9_]+=' "$ENV_FILE" 2>/dev/null |
    grep -vE '^ENERTHYA_(VERSION|BIND|PORT|HOME|CLI)=' || true)"
  cp -p "$ENV_FILE" "$ENV_FILE.bak-$DATE"
  # shellcheck disable=SC1090
  . "$ENV_FILE"
fi

# Something else on this host may already use the names and ports this install
# would: the development services of this repository, a Postgres, another
# install. Compose treats an equal project name as the same stack, so starting
# under it would replace those containers and open their database. The first
# install takes what is free and .env keeps the choice for every later run.
port_free() { ! (exec 3<>"/dev/tcp/127.0.0.1/$1") 2>/dev/null; }
first_free_port() {
  local candidate
  for candidate in "$1" $(seq "$2" "$(($2 + 100))"); do
    if port_free "$candidate"; then
      printf '%s' "$candidate"
      return 0
    fi
  done
  return 1
}
# Volumes count too: they hold the data of a stack that is only stopped.
project_in_use() {
  local label="label=com.docker.compose.project=$1" containers volumes
  containers="$(docker ps -aq --filter "$label")" || fail "Docker did not list its containers."
  volumes="$(docker volume ls -q --filter "$label")" || fail "Docker did not list its volumes."
  [ -n "$containers$volumes" ]
}
if [ "$FIRST_INSTALL" = "1" ]; then
  if [ -n "${COMPOSE_PROJECT_NAME:-}" ]; then
    if project_in_use "$COMPOSE_PROJECT_NAME"; then
      fail "The Compose project $COMPOSE_PROJECT_NAME already has containers or volumes on this host. Choose another COMPOSE_PROJECT_NAME; nothing was changed."
    fi
  else
    for COMPOSE_PROJECT_NAME in enerthya-host enerthya-host-{2..20} ""; do
      [ -n "$COMPOSE_PROJECT_NAME" ] || fail "No free Compose project name was found. Set COMPOSE_PROJECT_NAME."
      project_in_use "$COMPOSE_PROJECT_NAME" || break
    done
  fi
  [ -n "${POSTGRES_PORT:-}" ] || POSTGRES_PORT="$(first_free_port 5432 15432)" ||
    fail "No free loopback port was found for Postgres. Set POSTGRES_PORT."
  [ -n "${REDIS_PORT:-}" ] || REDIS_PORT="$(first_free_port 6379 16379)" ||
    fail "No free loopback port was found for Redis. Set REDIS_PORT."
  [ -n "$PORT" ] || PORT="$(first_free_port 8420 8421)" ||
    fail "No free loopback port was found for the panel. Pass --port."
else
  # Installs made before the name was kept in .env use the one in compose.yml.
  COMPOSE_PROJECT_NAME="${COMPOSE_PROJECT_NAME:-enerthya}"
  POSTGRES_PORT="${POSTGRES_PORT:-5432}"
  REDIS_PORT="${REDIS_PORT:-6379}"
fi
say "  :jigsaw: Compose project $COMPOSE_PROJECT_NAME, Postgres on 127.0.0.1:$POSTGRES_PORT, Redis on 127.0.0.1:$REDIS_PORT"

# Flags and process environment were captured before reading the previous
# install. Fill in only the settings the operator did not override.
PREVIOUS_BIND="${ENERTHYA_BIND:-127.0.0.1}"
PREVIOUS_PORT="${ENERTHYA_PORT:-8420}"
PREVIOUS_URL="${BETTER_AUTH_URL:-}"
PREVIOUS_PROFILES="${COMPOSE_PROFILES:-}"
BIND="${BIND:-$PREVIOUS_BIND}"
PORT="${PORT:-$PREVIOUS_PORT}"
[ -n "${POSTGRES_PASSWORD:-}" ] || POSTGRES_PASSWORD="$(openssl rand -hex 24)"
[ -n "${BETTER_AUTH_SECRET:-}" ] || BETTER_AUTH_SECRET="$(gen_secret)"
if [ -n "$RESTORE" ]; then
  [ -z "$GIVEN_ENCRYPTION_KEY" ] || ENCRYPTION_KEY="$GIVEN_ENCRYPTION_KEY"
  [ -n "${ENCRYPTION_KEY:-}" ] ||
    fail "A restore needs the ENCRYPTION_KEY of the install that made the backup: run sudo ENCRYPTION_KEY='...' bash install.sh --restore $RESTORE"
fi
[ -n "${ENCRYPTION_KEY:-}" ] || ENCRYPTION_KEY="$(gen_secret)"

# BusyBox's hostname has no -I, and a failure here must not end the install.
PRIMARY_IP="$(hostname -I 2>/dev/null | awk '{print $1}' || true)"
[ -n "$PRIMARY_IP" ] ||
  PRIMARY_IP="$(ip -4 route get 1.1.1.1 2>/dev/null | sed -n 's/.* src \([0-9.]*\).*/\1/p' || true)"
# The generated local URL follows the panel port. A custom origin for a
# reverse proxy is preserved unless the operator sets a replacement.
previous_default_url="http://${PREVIOUS_BIND/0.0.0.0/$PRIMARY_IP}:$PREVIOUS_PORT"
if [ -z "$PUBLIC_URL" ] && [ "$PREVIOUS_URL" != "$previous_default_url" ]; then
  PUBLIC_URL="$PREVIOUS_URL"
fi
[ -n "$PUBLIC_URL" ] || PUBLIC_URL="http://${BIND/0.0.0.0/$PRIMARY_IP}:$PORT"
TRUSTED="http://127.0.0.1:$PORT,http://localhost:$PORT"
[ -n "$PRIMARY_IP" ] && TRUSTED="$TRUSTED,http://$PRIMARY_IP:$PORT"
IFS=, read -r -a origins <<< "$PUBLIC_URL,${ORIGINS_OVERRIDE-${BETTER_AUTH_TRUSTED_ORIGINS:-}}"
for origin in "${origins[@]}"; do
  origin="${origin#"${origin%%[![:space:]]*}"}"
  origin="${origin%"${origin##*[![:space:]]}"}"
  [ -n "$origin" ] || continue
  if [ -z "${ORIGINS_OVERRIDE+x}" ] && [ "$origin" != "$PUBLIC_URL" ]; then
    # Replace generated origins when their settings change. The operator can
    # explicitly list any old origin they still trust.
    [ "$origin" != "$PREVIOUS_URL" ] || continue
    if [ "$PORT" != "$PREVIOUS_PORT" ]; then
      case "$origin" in
        "http://127.0.0.1:$PREVIOUS_PORT"|"http://localhost:$PREVIOUS_PORT"|"http://$PRIMARY_IP:$PREVIOUS_PORT") continue ;;
      esac
    fi
  fi
  case ",$TRUSTED," in
    *",$origin,"*) ;;
    *) TRUSTED="$TRUSTED,$origin" ;;
  esac
done

# One command installs the complete stack: panel, deploy worker and proxy.
# Turning the worker off stays a deliberate edit of .env, as docs/install.md
# describes.
PROFILES=runtime
RUNTIME_ENABLED=1
# The worker sends the whole route table to the proxy at this address. If it is
# not this install's own, every domain it serves would stop.
if [ "$RUNTIME_ENABLED" = "1" ]; then
  case ",$PREVIOUS_PROFILES," in
    *,runtime,*) ;;
    *)
      port_free 2019 ||
        fail "Another proxy already answers at 127.0.0.1:2019, and this install would replace the domains it serves. Stop that proxy first. Nothing was started."
      ;;
  esac
fi

# Compose gives exported values precedence over --env-file. That would
# bypass explicit flags and could leak the new settings into a rollback.
unset ENERTHYA_VERSION ENERTHYA_BIND ENERTHYA_PORT BETTER_AUTH_URL BETTER_AUTH_TRUSTED_ORIGINS COMPOSE_PROFILES ENERTHYA_CLI

# Written beside the live one and moved into place only after the new image has
# answered; until then the running install keeps its own environment.
NEW_ENV="$ENV_FILE.new-$DATE"
cat >"$NEW_ENV" <<EOF
# Generated by install.sh. Contains secrets; keep this file private.
COMPOSE_PROJECT_NAME=$COMPOSE_PROJECT_NAME
POSTGRES_PORT=$POSTGRES_PORT
REDIS_PORT=$REDIS_PORT
POSTGRES_PASSWORD=$POSTGRES_PASSWORD
BETTER_AUTH_SECRET=$BETTER_AUTH_SECRET
ENCRYPTION_KEY=$ENCRYPTION_KEY
BETTER_AUTH_URL=$PUBLIC_URL
BETTER_AUTH_TRUSTED_ORIGINS=$TRUSTED
ENERTHYA_VERSION=$VERSION
ENERTHYA_BIND=$BIND
ENERTHYA_PORT=$PORT
ENERTHYA_CLI=$CLI_INSTALL
COMPOSE_PROFILES=$PROFILES
EOF
[ -n "$PRESERVED_ENV" ] && printf '%s\n' "$PRESERVED_ENV" >>"$NEW_ENV"
chmod 600 "$NEW_ENV"
# On a first install the database is created with this password before anything
# else can fail. Kept now, or a second run would generate another one and never
# get in.
[ -f "$ENV_FILE" ] || cp -p "$NEW_ENV" "$ENV_FILE"
COMPOSE=(docker compose --env-file "$NEW_ENV" -f "$SOURCE/compose.yml")

# ---- image ------------------------------------------------------------------
step ":framed_picture: Preparing the panel image"
# Only a digest reference is pulled: it names exact content, so a tag moved on
# the registry cannot change what gets installed.
IMAGE_REF="$(head -n 1 "$SOURCE/IMAGE" 2>/dev/null | tr -d '[:space:]' || true)"
if [[ "$IMAGE_REF" =~ ^ghcr\.io/[a-z0-9._/-]+@sha256:[0-9a-f]{64}$ ]] &&
  docker pull "$IMAGE_REF" >/dev/null 2>&1; then
  docker tag "$IMAGE_REF" "enerthya-host:$VERSION"
  ok "Pulled the image CI tested: $IMAGE_REF"
else
  [ -n "$IMAGE_REF" ] && warn "Could not pull $IMAGE_REF; building the image here"
  docker build -t "enerthya-host:$VERSION" -f "$SOURCE/Dockerfile" "$SOURCE" >/dev/null
fi
say "  :label: enerthya-host:$VERSION"

# ---- database and migrations ------------------------------------------------
step ":file_cabinet: Starting Postgres and Redis"
"${COMPOSE[@]}" up -d postgres redis
READY=0
for _ in $(seq 1 60); do
  "${COMPOSE[@]}" exec -T postgres pg_isready -U enerthya -d enerthya </dev/null >/dev/null 2>&1 && { READY=1; break; }
  sleep 2
done
[ "$READY" = "1" ] || fail "Postgres did not become ready. Check: ${COMPOSE[*]} logs postgres"

# ---- restore ----------------------------------------------------------------
panel_sql() { "${COMPOSE[@]}" exec -T postgres psql -U enerthya -d enerthya -v ON_ERROR_STOP=1 -qtAc "$1" </dev/null; }
empty_panel() { panel_sql 'drop schema public cascade; create schema public; drop schema if exists drizzle cascade' 2>/dev/null; }

if [ -n "$RESTORE" ]; then
  step ":recycle: Restoring the panel"
  if [ "$(panel_sql "select to_regclass('public.user') is not null")" = "t" ] &&
    [ "$(panel_sql 'select count(*) from "user"')" != "0" ]; then
    fail "This install already has accounts. A restore only fills a new one; nothing was changed."
  fi
  empty_panel || fail "Could not prepare the database for the restore."
  if ! "${COMPOSE[@]}" exec -T postgres pg_restore -U enerthya -d enerthya \
    --no-owner --no-acl --exit-on-error <"$RESTORE"; then
    empty_panel || true
    fail "The backup could not be restored. The database was left empty."
  fi
  # The same value packages/core/src/panel-backup.ts records with each copy.
  # Checked now: with another key the panel would start and open no secret.
  NEEDED="$(panel_sql 'select key_fingerprint from panel_backup where key_fingerprint is not null order by created_at desc limit 1')"
  GIVEN="$(printf 'enerthya-key:%s' "$ENCRYPTION_KEY" | sha256sum | cut -c1-8)"
  if [ "$NEEDED" != "$GIVEN" ]; then
    empty_panel || true
    fail "This ENCRYPTION_KEY has the fingerprint $GIVEN and the backup needs $NEEDED. The database was left empty; run again with the right key."
  fi
  say "  $(panel_sql 'select count(*) from "user"') accounts, $(panel_sql 'select count(*) from application') applications"
fi

step ":dna: Applying migrations"
"${COMPOSE[@]}" exec -T postgres psql -U enerthya -d enerthya -v ON_ERROR_STOP=1 </dev/null \
  -c "CREATE TABLE IF NOT EXISTS enerthya_migrations (filename text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())" >/dev/null
for file in "$SOURCE"/drizzle/*.sql; do
  [ -f "$file" ] || continue
  base="$(basename "$file")"
  applied="$("${COMPOSE[@]}" exec -T postgres psql -U enerthya -d enerthya -tAc "SELECT 1 FROM enerthya_migrations WHERE filename = '$base'" </dev/null)"
  [ "$applied" = "1" ] && continue
  say "  $base"
  {
    echo "BEGIN;"
    cat "$file"
    echo "INSERT INTO enerthya_migrations (filename) VALUES ('$base');"
    echo "COMMIT;"
  } | "${COMPOSE[@]}" exec -T postgres psql -U enerthya -d enerthya -v ON_ERROR_STOP=1 >/dev/null
done

# Liveness stays available in older artifacts. For those releases, also check
# the migrated Postgres schema and Redis through their Compose services.
panel_ready() {
  local url="$1" code
  code="$(curl -sS --noproxy '*' --max-time 5 -o /dev/null -w '%{http_code}' "$url/api/ready" 2>/dev/null || true)"
  case "$code" in
    200) return 0 ;;
    404)
      curl -fsS --noproxy '*' --max-time 5 -o /dev/null "$url/api/health" 2>/dev/null &&
        "${COMPOSE[@]}" exec -T postgres psql -U enerthya -d enerthya -v ON_ERROR_STOP=1 \
          -tAc 'select 1 from "user" limit 1' </dev/null >/dev/null 2>&1 &&
        [ "$("${COMPOSE[@]}" exec -T redis redis-cli --raw ping </dev/null 2>/dev/null)" = "PONG" ]
      ;;
    *) return 1 ;;
  esac
}

wait_for_panel() {
  local host="$1" port="$2" attempts="$3" attempt
  case "$host" in
    0.0.0.0) host=127.0.0.1 ;;
    ::|'[::]') host='[::1]' ;;
    '['*']') ;;
    *:*) host="[$host]" ;;
  esac
  for attempt in $(seq 1 "$attempts"); do
    panel_ready "http://$host:$port" && return 0
    sleep 2
  done
  return 1
}

# ---- preflight ---------------------------------------------------------------
# Start the new server on a spare port and check that it can use the migrated
# database and the queue before publishing the new panel.
step ":test_tube: Checking the new image before switching"
PROBE_PORT=""
for candidate in $(seq 18420 18520); do
  if port_free "$candidate"; then
    PROBE_PORT="$candidate"
    break
  fi
done
[ -n "$PROBE_PORT" ] || fail "no free loopback port for the pre-flight check"
PROBE_ID="$(docker run -d --rm --name "enerthya-probe-$DATE" --network host \
  --env-file "$NEW_ENV" \
  -e PORT="$PROBE_PORT" -e HOSTNAME=127.0.0.1 \
  -e "DATABASE_URL=postgres://enerthya:$POSTGRES_PASSWORD@127.0.0.1:$POSTGRES_PORT/enerthya" \
  -e "REDIS_URL=redis://127.0.0.1:$REDIS_PORT" \
  "enerthya-host:$VERSION")"
PROBE_OK=0
wait_for_panel 127.0.0.1 "$PROBE_PORT" 30 && PROBE_OK=1
docker rm -f "$PROBE_ID" >/dev/null 2>&1 || true
[ "$PROBE_OK" = "1" ] ||
  fail "the new panel did not become ready (check Postgres and Redis); the running panel was left in place"
ok "$VERSION passed pre-flight"

# ---- switch -----------------------------------------------------------------
step ":rocket: Starting the panel"
LIVE_COMPOSE="$DATA_DIR/compose.yml"
PREVIOUS_COMPOSE="$LIVE_COMPOSE.bak-$DATE"
PREVIOUS=""
if [ -f "$ENV_FILE.bak-$DATE" ] && [ -f "$LIVE_COMPOSE" ]; then
  PREVIOUS="$(grep -E '^ENERTHYA_VERSION=' "$ENV_FILE.bak-$DATE" | cut -d= -f2- || true)"
  cp -p "$LIVE_COMPOSE" "$PREVIOUS_COMPOSE"
fi

start_runtime() {
  step ":gear: Starting the deploy runtime"
  warn "The worker mounts /var/run/docker.sock: anyone who controls it controls this host."
  "${COMPOSE[@]}" up -d worker || return 1
  "${COMPOSE[@]}" up -d proxy ||
    warn "The proxy did not start — is 80 or 443 in use? Domains will not be served until it does."
}

activate_version() {
  mv "$NEW_ENV" "$ENV_FILE" || return 1
  cp "$SOURCE/compose.yml" "$LIVE_COMPOSE" || return 1
  COMPOSE=(docker compose --env-file "$ENV_FILE" -f "$LIVE_COMPOSE")
  "${COMPOSE[@]}" up -d panel || return 1
  wait_for_panel "$BIND" "$PORT" 45 || return 1
  if [ "$RUNTIME_ENABLED" = "1" ]; then
    start_runtime || return 1
  fi
  ln -sfn "$SOURCE" "$DATA_DIR/current"
}

if ! activate_version; then
  [ -n "$PREVIOUS" ] || fail "The panel did not become ready. Check the installer log and Compose logs."
  step ":recycle: Restoring $PREVIOUS"
  case ",$PREVIOUS_PROFILES," in
    *,runtime,*) PREVIOUS_RUNTIME=1 ;;
    *) PREVIOUS_RUNTIME=0 ;;
  esac
  if [ "$RUNTIME_ENABLED" = "1" ] && [ "$PREVIOUS_RUNTIME" = "0" ]; then
    docker compose --env-file "$ENV_FILE" -f "$SOURCE/compose.yml" stop worker proxy \
      >/dev/null 2>&1 || true
  fi
  cp -p "$ENV_FILE.bak-$DATE" "$ENV_FILE" && cp -p "$PREVIOUS_COMPOSE" "$LIVE_COMPOSE" ||
    fail "could not restore the environment and Compose files for $PREVIOUS"
  COMPOSE=(docker compose --env-file "$ENV_FILE" -f "$LIVE_COMPOSE")
  "${COMPOSE[@]}" up -d postgres redis panel &&
    wait_for_panel "$PREVIOUS_BIND" "$PREVIOUS_PORT" 45 ||
    fail "restored the configuration for $PREVIOUS, but its panel did not become ready"
  if [ "$PREVIOUS_RUNTIME" = "1" ]; then
    start_runtime || fail "restored the $PREVIOUS panel, but its worker did not restart"
  fi
  fail "$VERSION did not start; rolled back to $PREVIOUS and verified its panel"
fi
docker tag "enerthya-host:$VERSION" enerthya-host:latest ||
  warn "$VERSION is running. The latest image tag could not be updated."

# The release before this one stays, to step back to by hand. An older one can be
# downloaded again. Docker refuses to remove an image a container still uses,
# such as another install's.
if [ -n "$PREVIOUS" ] && [ "$PREVIOUS" != "$VERSION" ]; then
  for old in "$DATA_DIR"/source/*/; do
    release="$(basename "$old")"
    case "$release" in "$VERSION"|"$PREVIOUS") continue ;; esac
    [ -f "$old/.verified" ] || continue
    docker image rm "enerthya-host:$release" >/dev/null 2>&1 || true
    rm -rf "${old%/}"
    ok "Removed the old release $release"
  done
fi

install_cli() {
  if [ "$CLI_INSTALL" != "yes" ]; then
    return 0
  fi
  if [ ! -f "$SOURCE/enerthya-host.mjs" ]; then
    CLI_NOTE="not installed (this release does not include the CLI bundle)"
    warn "This release does not include enerthya-host.mjs; skipping the CLI."
    return 0
  fi
  if ! node_supported; then
    warn "Node.js 24+ was not found on PATH; enerthya-host needs it to run."
  fi
  step ":computer: Installing the enerthya-host CLI"
  local target="/usr/local/bin/enerthya-host" tmp
  if ! install -d /usr/local/bin || ! tmp="$(mktemp /usr/local/bin/.enerthya-host.XXXXXX)"; then
    CLI_NOTE="not installed (could not prepare /usr/local/bin)"
    warn "Could not prepare /usr/local/bin/enerthya-host; the panel is running without it."
    return 0
  fi
  if cp "$SOURCE/enerthya-host.mjs" "$tmp" && chmod 0755 "$tmp" && mv -f "$tmp" "$target"; then
    CLI_NOTE="$target"
    ok "Installed $target"
    if node_supported; then
      if "$target" help >/dev/null 2>&1; then
        ok "enerthya-host help works"
      else
        warn "$target was installed but did not answer 'help'; check the Node.js version."
      fi
    fi
  else
    rm -f "$tmp"
    CLI_NOTE="not installed (could not write /usr/local/bin/enerthya-host)"
    warn "Could not install the enerthya-host CLI; the panel is running without it."
  fi
}
install_cli

PUBLIC_IP="$(curl -4fsS --max-time 5 https://ifconfig.io 2>/dev/null || true)"

say ""
headline ":tada: Enerthya Host $VERSION is running."
if [ "$BIND" = "0.0.0.0" ] && [ -n "$PUBLIC_IP" ]; then
  say "  :desktop_computer: Panel    http://$PUBLIC_IP:$PORT"
else
  say "  :desktop_computer: Panel    http://127.0.0.1:$PORT"
fi
[ -n "$PRIMARY_IP" ] && say "  :globe_with_meridians: Private  http://$PRIMARY_IP:$PORT"
say "  :file_folder: Data     $DATA_DIR"
say "  :closed_lock_with_key: Env      $ENV_FILE (0600)"
say "  :jigsaw: Compose  $DATA_DIR/compose.yml (project $COMPOSE_PROJECT_NAME)"
say "  :scroll: Log      $LOG_FILE"
say "  :computer: CLI      $CLI_NOTE"
say ""
say "  :rocket: Deploys  enabled (worker has the Docker socket)"
if [ -f "$ENV_FILE.bak-$DATE" ]; then say "  :floppy_disk: Backup   $ENV_FILE.bak-$DATE"; fi
say ""
say ":jigsaw: Services"
"${COMPOSE[@]}" ps --format '  {{.Service}}  {{.Status}}' 2>/dev/null || true
say ""
if [ -n "$RESTORE" ]; then
  say ":recycle: Restored from $(basename "$RESTORE"). Sign in with the same accounts, then deploy each application."
  say ""
fi
say ":sparkles: Upgrade: rerun this script (add --version to pin)."
say ":lock: Expose publicly only behind TLS; BETTER_AUTH_URL was set to $PUBLIC_URL."
