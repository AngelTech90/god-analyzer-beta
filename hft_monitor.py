#!/usr/bin/env python3
"""
HFT Bot 24/7 Monitor
- Bot self-restarts every 60s via process.exit(0) + PM2 auto-restart
- Monitor watches for catastrophic failure (PM2 crash loop exhaustion)
- Full restart + proxy refresh only when bot stays dead
"""

import subprocess
import time
import signal
import sys
import os

BOT_SCRIPT = "/root/Desktop/god-analyzer-beta/run_god_mode.sh"
BOT_NAME = "god-visualizer"
PROXY_RESTART_CMD = "sudo /usr/local/bin/multi-vpn-proxy.sh restart"
CHECK_INTERVAL = 15  # check every 15 seconds
MAX_DEAD_TIME = 180  # 3 min dead before full restart


def log(msg):
    print(f"[HFT-MONITOR] {msg}", flush=True)


def stop_bot():
    log("Stopping bot...")
    subprocess.run(["npx", "pm2", "delete", BOT_NAME], capture_output=True)
    subprocess.run(["pkill", "-f", "godMode.js"], capture_output=True)
    time.sleep(2)


def restart_proxy():
    log("🔄 Restarting proxy system...")
    subprocess.Popen(
        PROXY_RESTART_CMD,
        shell=True,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL
    )
    time.sleep(10)
    log("✅ Proxy restart initiated")


def start_bot():
    log("Starting bot...")
    subprocess.Popen(
        ["bash", BOT_SCRIPT],
        cwd="/root/Desktop/god-analyzer-beta",
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL
    )
    time.sleep(5)


def bot_is_alive():
    """Check if PM2 considers the bot online"""
    result = subprocess.run(
        ["npx", "pm2", "status", BOT_NAME],
        capture_output=True, text=True
    )
    out = result.stdout.lower()
    return "online" in out


def full_restart(reason=""):
    log(f"🔥 FULL RESTART: {reason}")
    stop_bot()
    restart_proxy()
    start_bot()
    log("✅ Full restart complete")


def signal_handler(sig, frame):
    log("Shutdown signal received. Stopping bot...")
    stop_bot()
    sys.exit(0)


def main():
    log("🚀 HFT MONITOR STARTED")
    log(f"Bot self-restarts every 60s via PM2")
    log(f"Monitor intervention: only if bot dead >{MAX_DEAD_TIME}s")
    log("-" * 50)

    signal.signal(signal.SIGINT, signal_handler)
    signal.signal(signal.SIGTERM, signal_handler)

    start_bot()

    dead_since = None

    while True:
        time.sleep(CHECK_INTERVAL)

        if bot_is_alive():
            dead_since = None
            continue

        # Bot is not alive
        if dead_since is None:
            dead_since = time.time()
            log(f"⚠️ Bot not alive. Waiting {MAX_DEAD_TIME}s before intervention...")
        elif time.time() - dead_since > MAX_DEAD_TIME:
            full_restart(f"Bot dead >{MAX_DEAD_TIME}s (PM2 crash loop exhausted)")
            dead_since = None


if __name__ == "__main__":
    main()
