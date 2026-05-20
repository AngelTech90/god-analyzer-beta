#!/bin/bash
# Simple restart: stop + start using run_god_mode.sh
npx pm2 delete god-visualizer 2>/dev/null || true
sleep 2
bash /root/Desktop/god-analyzer-beta/run_god_mode.sh