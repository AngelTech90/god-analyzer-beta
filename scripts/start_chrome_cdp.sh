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
# - Opens web.whatsapp.com by default.
# - If no X display is available, auto-starts Xvfb on :99.
# =============================================================================
set -euo pipefail

PORT="${1:-9222}"
PROFILE_DIR="$HOME/.chrome-cdp-${PORT}"
START_URL="${START_URL:-https://web.whatsapp.com}"

CHROME_BIN="$(command -v google-chrome || command -v google-chrome-stable || true)"
[ -n "$CHROME_BIN" ] || { echo "ERROR: google-chrome not installed. Run ./setup.sh first."; exit 1; }

# --- Display handling -------------------------------------------------------
if [ -z "${DISPLAY:-}" ] && [ -z "${WAYLAND_DISPLAY:-}" ]; then
  if command -v Xvfb >/dev/null 2>&1; then
    echo "No display detected. Starting Xvfb on :99 ..."
    Xvfb :99 -screen 0 1920x1080x24 >/dev/null 2>&1 &
    sleep 1
    export DISPLAY=:99
    echo "Using virtual display $DISPLAY"
  else
    echo "ERROR: No display and Xvfb not installed. Run ./setup.sh first."
    exit 1
  fi
fi

mkdir -p "$PROFILE_DIR"

echo "Launching Chrome CDP on port ${PORT} (profile: ${PROFILE_DIR})"
exec "$CHROME_BIN" \
  --remote-debugging-port="$PORT" \
  --user-data-dir="$PROFILE_DIR" \
  --no-first-run \
  --no-default-browser-check \
  --no-sandbox \
  --disable-session-crashed-bubble \
  --start-maximized \
  "$START_URL"
