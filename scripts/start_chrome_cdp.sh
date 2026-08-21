#!/usr/bin/env bash
# =============================================================================
# start_chrome_cdp.sh — Launch Google Chrome with CDP remote debugging
#
# Usage:
#   ./scripts/start_chrome_cdp.sh [PORT]
#     PORT defaults to 9222 (production skills).
#     Root-level test/debug scripts expect 9223.
#
# - Dedicated persistent profile (~/.chrome-cdp-<PORT>) so the WhatsApp Web
#   session survives restarts and never touches your personal Chrome profile.
# - Opens web.whatsapp.com by default (override with START_URL=...).
# - Validates the X display; falls back to Xvfb on :99 if unusable.
# - Safe to re-run: if CDP is already up on the port, reports and exits.
# =============================================================================
set -euo pipefail

PORT="${1:-9222}"
PROFILE_DIR="${PROFILE_DIR:-$HOME/.chrome-cdp-${PORT}}"
START_URL="${START_URL:-https://web.whatsapp.com}"

CHROME_BIN="$(command -v google-chrome || command -v google-chrome-stable || true)"
[ -n "$CHROME_BIN" ] || { echo "ERROR: google-chrome not installed. Run ./setup.sh first."; exit 1; }

# --- Already running? --------------------------------------------------------
if curl -s --max-time 2 "http://127.0.0.1:${PORT}/json/version" >/dev/null 2>&1; then
  echo "Chrome CDP is ALREADY running on port ${PORT} — nothing to do."
  echo "Endpoint: http://127.0.0.1:${PORT}/json/version"
  exit 0
fi

# --- Display handling --------------------------------------------------------
display_ok() {
  [ -n "${DISPLAY:-}" ] && command -v xset >/dev/null 2>&1 && xset -display "$DISPLAY" q >/dev/null 2>&1
}

if ! display_ok; then
  if command -v Xvfb >/dev/null 2>&1; then
    REASON="${DISPLAY:-unset DISPLAY}"
    echo "Display '${REASON}' unavailable. Starting Xvfb on :99 ..."
    Xvfb :99 -screen 0 1920x1080x24 >/dev/null 2>&1 &
    sleep 1
    export DISPLAY=:99
    echo "Using virtual display $DISPLAY"
  else
    echo "ERROR: No usable display and Xvfb not installed. Run ./setup.sh first."
    exit 1
  fi
fi

# --- Cross-user display fix ---------------------------------------------------
# Chrome MUST run as the owner of the X session: painting across UIDs breaks
# MIT-SHM and produces a fully blank window while CDP still reports content.
if [ "$(id -u)" = "0" ] && [ -n "${DISPLAY:-}" ]; then
  DISP_NUM="${DISPLAY#:}"; DISP_NUM="${DISP_NUM%%.*}"
  X_USER="$(stat -c '%U' "/tmp/.X11-unix/X${DISP_NUM}" 2>/dev/null || true)"
  if [ -n "$X_USER" ] && [ "$X_USER" != "root" ]; then
    X_HOME="$(getent passwd "$X_USER" | cut -d: -f6)"
    X_AUTH="$X_HOME/.Xauthority"

    # Migrate profile out of /root if it lives there (keeps WhatsApp session)
    case "$PROFILE_DIR" in
      /root/*)
        NEW_PROFILE="$X_HOME/.config/$(basename "$PROFILE_DIR")"
        if [ -d "$PROFILE_DIR" ] && [ ! -d "$NEW_PROFILE" ]; then
          mkdir -p "$(dirname "$NEW_PROFILE")"
          cp -a "$PROFILE_DIR" "$NEW_PROFILE"
          chown -R "$X_USER:$X_USER" "$(dirname "$NEW_PROFILE")"
          echo "Profile migrated: $PROFILE_DIR -> $NEW_PROFILE"
        fi
        PROFILE_DIR="$NEW_PROFILE"
        ;;
    esac

    echo "Display :${DISP_NUM} belongs to '${X_USER}' — re-executing Chrome as that user..."
    AUTH_ARGS=()
    [ -f "$X_AUTH" ] && AUTH_ARGS=("XAUTHORITY=$X_AUTH")
    RUNUSER_BIN="$(command -v runuser || echo /usr/sbin/runuser)"
    exec "$RUNUSER_BIN" -u "$X_USER" -- env \
      DISPLAY="$DISPLAY" \
      "${AUTH_ARGS[@]}" \
      HOME="$X_HOME" \
      USER="$X_USER" \
      PORT="$PORT" PROFILE_DIR="$PROFILE_DIR" START_URL="$START_URL" \
      bash "$(readlink -f "$0")" "$PORT"
  fi
fi

# --- Stale profile locks (from unclean shutdowns) ----------------------------
rm -f "$PROFILE_DIR/SingletonLock" "$PROFILE_DIR/SingletonSocket" "$PROFILE_DIR/SingletonCookie" 2>/dev/null || true
mkdir -p "$PROFILE_DIR"

# --- Silence non-fatal session-bus noise on servers --------------------------
export DBUS_SESSION_BUS_ADDRESS="${DBUS_SESSION_BUS_ADDRESS:-/dev/null}"

echo "Launching Chrome CDP on port ${PORT} (profile: ${PROFILE_DIR})"
exec "$CHROME_BIN" \
  --remote-debugging-port="$PORT" \
  --user-data-dir="$PROFILE_DIR" \
  --no-first-run \
  --no-default-browser-check \
  --no-sandbox \
  --disable-gpu \
  --disable-dev-shm-usage \
  --disable-session-crashed-bubble \
  --start-maximized \
  "$START_URL"
