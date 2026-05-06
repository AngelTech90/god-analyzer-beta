#!/bin/bash

# ==========================================
# ACCOUNTING BOT - RECEIPT EXTRACTOR & XLSX
# ==========================================

# Kill Switch
if [ "$1" == "stop" ]; then
  echo "🛑 INICIANDO PROTOCOLO DE LIMPIEZA (KILL SWITCH) 🛑"
  echo "1. Deteniendo Accounting Bot en PM2..."
  npx pm2 delete accounting-bot > /dev/null 2>&1

  echo "2. Cerrando instancias de Chrome CDP del bot contable..."
  pkill -f "whatsapp-accounting-profile" || true

  echo "✅ Sistema purgado y detenido por completo."
  exit 0
fi

echo "=========================================="
echo "⚡ INICIANDO BOT DE CONTABILIDAD ⚡"
echo "=========================================="
echo "Chrome CDP lifecycle is now managed directly by Node.js."

# Limpiamos procesos viejos
npx pm2 delete accounting-bot > /dev/null 2>&1
pkill -f "whatsapp-accounting-profile" > /dev/null 2>&1 || true

# Arrancamos el bot
echo "🚀 Levantando Accounting Bot en segundo plano..."
npx pm2 start src/orchestrators/accountingBot.js --name "accounting-bot" \
  --max-memory-restart 500M \
  --restart-delay 3000

echo "=========================================="
echo "✅ BOT DE CONTABILIDAD EN LÍNEA."
echo "Para ver los logs: npx pm2 logs accounting-bot"
echo "Para detener: ./run_accounting.sh stop"
echo "=========================================="
