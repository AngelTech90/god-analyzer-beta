#!/usr/bin/env bash
# =============================================================================
# god-analyzer-beta — Base Environment Setup
# Target: Debian 13 (trixie) / Ubuntu 22.04+, x86_64
#
# Installs:
#   1. System base tools (curl, git, build-essential, python3, ffmpeg,
#      tesseract-ocr + Spanish, openvpn, iproute2, iptables, xvfb)
#   2. Node.js 20 LTS (NodeSource)
#   3. Google Chrome Stable (Google apt repo) — for CDP attach on :9222
#   4. PM2 (global)
#   5. microsocks (built from source -> /usr/local/bin) — SOCKS5 proxy backend
#   6. Project npm dependencies + Playwright bundled Chromium (headless scans)
#   7. Python OCR stack: pytesseract, Pillow, opencv-python
#   8. Helper: scripts/start_chrome_cdp.sh
#
# Usage:  bash setup.sh          # safe to re-run, idempotent
# Run as your normal user; sudo is requested only where needed.
# =============================================================================
set -euo pipefail

PROJECT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
RED='\033[0;31m'; GREEN='\033[0;32m'; YELLOW='\033[1;33m'; BLUE='\033[0;34m'; NC='\033[0m'

step() { echo -e "\n${BLUE}==>${NC} $1"; }
ok()   { echo -e "${GREEN}  ✔${NC} $1"; }
warn() { echo -e "${YELLOW}  ⚠${NC} $1"; }
fail() { echo -e "${RED}  ✘ $1${NC}"; exit 1; }

SUDO=""
if [ "$(id -u)" -ne 0 ]; then
  SUDO="sudo"
fi

APT_UPDATED=0
apt_install() {
  if [ "$APT_UPDATED" -eq 0 ]; then
    step "Updating apt package index"
    $SUDO apt-get update -y
    APT_UPDATED=1
  fi
  $SUDO env DEBIAN_FRONTEND=noninteractive apt-get install -y "$@"
}

have() { command -v "$1" >/dev/null 2>&1; }

# -----------------------------------------------------------------------------
step "1/8 System base packages"
# -----------------------------------------------------------------------------
BASE_PKGS=(curl ca-certificates gnupg git build-essential make python3 python3-pip python3-venv ffmpeg tesseract-ocr tesseract-ocr-spa openvpn iproute2 iptables xvfb unzip)
MISSING=()
for p in "${BASE_PKGS[@]}"; do
  # tesseract-ocr-spa has no binary; check dpkg instead
  if ! dpkg -s "$p" >/dev/null 2>&1 && ! have "$p"; then
    MISSING+=("$p")
  fi
done
if [ "${#MISSING[@]}" -gt 0 ]; then
  echo "  Installing: ${MISSING[*]}"
  apt_install "${MISSING[@]}"
fi
ok "System base ready"

# -----------------------------------------------------------------------------
step "2/8 Node.js 20 LTS"
# -----------------------------------------------------------------------------
NODE_OK=0
if have node; then
  NODE_MAJOR="$(node -v | sed 's/^v//' | cut -d. -f1)"
  if [ "$NODE_MAJOR" -ge 20 ]; then
    ok "Node $(node -v) already installed"
    NODE_OK=1
  else
    warn "Node $(node -v) is too old (need >= 20). Upgrading..."
  fi
fi
if [ "$NODE_OK" -eq 0 ]; then
  curl -fsSL https://deb.nodesource.com/setup_20.x | $SUDO bash -
  apt_install nodejs
  ok "Node $(node -v) / npm $(npm -v) installed"
fi

# -----------------------------------------------------------------------------
step "3/8 Google Chrome Stable (CDP host)"
# -----------------------------------------------------------------------------
if have google-chrome || have google-chrome-stable; then
  ok "Google Chrome already installed ($(google-chrome --version 2>/dev/null || google-chrome-stable --version))"
else
  curl -fsSL https://dl.google.com/linux/linux_signing_key.pub | $SUDO gpg --dearmor --yes -o /usr/share/keyrings/google-chrome.gpg
  echo "deb [arch=amd64 signed-by=/usr/share/keyrings/google-chrome.gpg] https://dl.google.com/linux/chrome/deb/ stable main" \
    | $SUDO tee /etc/apt/sources.list.d/google-chrome.list >/dev/null
  APT_UPDATED=0
  apt_install google-chrome-stable
  ok "Google Chrome $(google-chrome --version) installed"
fi

# -----------------------------------------------------------------------------
step "4/8 PM2 process manager"
# -----------------------------------------------------------------------------
if have pm2; then
  ok "PM2 $(pm2 -v) already installed"
else
  $SUDO npm install -g pm2
  ok "PM2 $(pm2 -v) installed"
fi

# -----------------------------------------------------------------------------
step "5/8 microsocks (SOCKS5 proxy backend, ports 1080-1091)"
# -----------------------------------------------------------------------------
if have microsocks; then
  ok "microsocks already installed at $(command -v microsocks)"
else
  BUILD_DIR="$(mktemp -d)"
  git clone --depth 1 https://github.com/rofl0r/microsocks "$BUILD_DIR/microsocks"
  make -C "$BUILD_DIR/microsocks"
  $SUDO cp "$BUILD_DIR/microsocks/microsocks" /usr/local/bin/
  rm -rf "$BUILD_DIR"
  ok "microsocks installed at /usr/local/bin/microsocks"
fi

# -----------------------------------------------------------------------------
step "6/8 Project npm dependencies + Playwright Chromium"
# -----------------------------------------------------------------------------
cd "$PROJECT_DIR"
if [ ! -d node_modules ] || [ ! -x node_modules/.bin/playwright ]; then
  npm install
  ok "npm dependencies installed (lockfile generated)"
else
  ok "node_modules already present (run 'npm install' manually to refresh)"
fi

PW_BROWSER_DIR="${HOME}/.cache/ms-playwright"
if [ ! -d "$PW_BROWSER_DIR" ] || ! ls "$PW_BROWSER_DIR" 2>/dev/null | grep -qi chromium; then
  npx playwright install chromium
  ok "Playwright Chromium downloaded to $PW_BROWSER_DIR"
else
  ok "Playwright Chromium already downloaded"
fi
# System libraries required by bundled Chromium (needs root)
$SUDO npx playwright install-deps chromium
ok "Playwright Chromium system libraries verified"

# -----------------------------------------------------------------------------
step "7/8 Python OCR stack (pytesseract, Pillow, opencv-python)"
# -----------------------------------------------------------------------------
PIP_FLAGS=()
if pip3 install --dry-run --quiet pytesseract >/dev/null 2>&1; then
  :
else
  # PEP 668 externally-managed environment (Debian 12+/Ubuntu 23+) workaround
  PIP_FLAGS=(--break-system-packages)
  warn "PEP 668 detected: using --break-system-packages (system-wide install)"
fi
pip3 install "${PIP_FLAGS[@]}" pytesseract Pillow opencv-python
python3 -c "import pytesseract, PIL, cv2" 2>/dev/null && ok "Python OCR imports verified" || fail "Python OCR verification failed"

# -----------------------------------------------------------------------------
step "8/8 Chrome CDP launcher helper"
# -----------------------------------------------------------------------------
chmod +x "$PROJECT_DIR/scripts/start_chrome_cdp.sh" 2>/dev/null || true
ok "Launcher ready: scripts/start_chrome_cdp.sh"

# -----------------------------------------------------------------------------
echo -e "\n${BLUE}============================== VERIFICATION ==============================${NC}"
verify() {
  local name="$1"; shift
  if "$@" >/dev/null 2>&1; then
    echo -e "  ${GREEN}✔${NC} $name: $("$@" 2>/dev/null | head -1)"
  else
    echo -e "  ${RED}✘${NC} $name: NOT FOUND"
  fi
}
verify "Node.js"        node -v
verify "npm"            npm -v
verify "PM2"            pm2 -v
verify "Google Chrome"  google-chrome --version
verify "Tesseract"      tesseract --version
verify "FFmpeg"         ffmpeg -version
verify "Python"         python3 --version
have microsocks && echo -e "  ${GREEN}✔${NC} microsocks: $(command -v microsocks)" || echo -e "  ${RED}✘${NC} microsocks: NOT FOUND"
tesseract --list-langs 2>/dev/null | grep -q spa && echo -e "  ${GREEN}✔${NC} Tesseract Spanish language pack" || warn "Tesseract 'spa' language missing"

echo -e "\n${BLUE}============================== NEXT STEPS ===============================${NC}"
cat <<EOF
  1. Start Chrome with CDP (WhatsApp session lives in its own profile):
       ./scripts/start_chrome_cdp.sh            # port 9222 (production skills)
       ./scripts/start_chrome_cdp.sh 9223       # port 9223 (root-level test scripts)
     Log into WhatsApp Web once in that window; the profile persists.

  2. VPN proxy farm (optional, for IP rotation):
       sudo ./multi-vpn-proxy.sh start

  3. Run the bot:
       ./run_god_mode.sh                        # god-mode HFT scanner via PM2
       # or
       npx pm2 start ecosystem.config.js        # main orchestrator

  Note: Python scripts invoked directly (python3 ...) use the system Python
  where the OCR stack was just installed — no venv activation needed.
EOF
