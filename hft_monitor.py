#!/usr/bin/env python3
"""
HFT Bot 24/7 Monitor
Monitors and restarts god-visualizer bot every 90 minutes.
Runs completely external to Node.js.
"""

import subprocess
import time
import signal
import sys
import os

SESSION_TIMEOUT_SECONDS = 90 * 60  # 90 minutes
BOT_SCRIPT = "/root/Desktop/god-analyzer-beta/run_god_mode.sh"
BOT_NAME = "god-visualizer"

def log(msg):
    print(f"[HFT-MONITOR] {msg}", flush=True)

def stop_bot():
    """Kill existing bot process"""
    log("Stopping bot...")
    subprocess.run(["npx", "pm2", "delete", BOT_NAME], capture_output=True)
    subprocess.run(["pkill", "-f", "godMode.js"], capture_output=True)
    time.sleep(2)

def start_bot():
    """Start bot via bash script"""
    log("Starting bot...")
    subprocess.Popen(
        ["bash", BOT_SCRIPT],
        cwd="/root/Desktop/god-analyzer-beta",
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL
    )
    time.sleep(5)

def check_bot_running():
    """Check if bot process is alive"""
    result = subprocess.run(
        ["npx", "pm2", "status", BOT_NAME],
        capture_output=True,
        text=True
    )
    return "online" in result.stdout.lower() or "errored" not in result.stdout.lower()

def signal_handler(sig, frame):
    log("Received shutdown signal. Stopping bot...")
    stop_bot()
    sys.exit(0)

def main():
    log(f"🚀 HFT BOT 24/7 MONITOR STARTED")
    log(f"Session timeout: {SESSION_TIMEOUT_SECONDS//60} minutes")
    log(f"Bot script: {BOT_SCRIPT}")
    log("-" * 50)

    # Handle shutdown signals
    signal.signal(signal.SIGINT, signal_handler)
    signal.signal(signal.SIGTERM, signal_handler)

    # Initial start
    start_bot()

    session_count = 0

    while True:
        session_count += 1
        log(f"📊 Session #{session_count} started")

        # Wait for session timeout
        time.sleep(SESSION_TIMEOUT_SECONDS)

        # Session expired - restart
        log("⏰ Session expired. Restarting bot...")

        stop_bot()
        time.sleep(3)
        start_bot()

        log(f"✅ Session #{session_count} complete. Bot restarted.")

if __name__ == "__main__":
    main()