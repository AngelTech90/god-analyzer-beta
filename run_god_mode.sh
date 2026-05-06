#!/bin/bash

# ==========================================
# GOD VISUALIZER - SISTEMA DE ALERTA P2P HFT
# ==========================================

# Comando de limpieza total (Kill Switch)
if [ "$1" == "stop" ]; then
  echo "🛑 INICIANDO PROTOCOLO DE LIMPIEZA (KILL SWITCH) 🛑"
  echo "1. Deteniendo Orquestadores HFT en PM2..."
  npx pm2 delete all > /dev/null 2>&1
  
  echo "2. Cerrando instancias de Chrome CDP del bot..."
  pkill -f "whatsapp-bot-profile" || true
  
  echo "✅ Sistema purgado y detenido por completo."
  exit 0
fi

echo "=========================================="
echo "⚡ INICIANDO PROTOCOLO GOD VISUALIZER ⚡"
echo "=========================================="
echo "Chrome CDP lifecycle is now managed directly by Node.js."

# Limpiamos procesos viejos
npx pm2 delete all > /dev/null 2>&1
pkill -f "whatsapp-bot-profile" > /dev/null 2>&1 || true

# Arrancamos el script
echo "🚀 Levantando la Ametralladora HFT en segundo plano..."
npx pm2 start src/orchestrators/godMode.js --name "god-visualizer" \
  --max-memory-restart 800M \
  --restart-delay 3000 \
  --node-args="--max-old-space-size=1024"

echo "=========================================="
echo "✅ SISTEMA EN PRODUCCIÓN 24/7."
echo "Para monitorear el pulso o ver las señales en vivo, ejecuta:"
echo "npx pm2 logs god-visualizer"
echo "=========================================="
