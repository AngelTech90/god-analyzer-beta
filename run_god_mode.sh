#!/bin/bash

# ==========================================
# GOD VISUALIZER - SISTEMA DE ALERTA P2P HFT
# ==========================================

PORT=9222
PROFILE_DIR="$HOME/.config/whatsapp-bot-profile"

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

# 1. Verificar si Chrome CDP está activo
if ! nc -z localhost $PORT; then
  echo "🔄 Iniciando Chrome CDP en el puerto $PORT en segundo plano..."
  
  CHROME_BIN="google-chrome"
  if ! command -v $CHROME_BIN &> /dev/null; then
    CHROME_BIN="chromium-browser"
  fi
  
  # Ejecutamos Chrome con --no-sandbox y lo mandamos al fondo
  nohup $CHROME_BIN --no-sandbox --remote-debugging-port=$PORT --user-data-dir="$PROFILE_DIR" https://web.whatsapp.com > /dev/null 2>&1 &
  sleep 4
else
  echo "✅ Enlace de Comunicaciones (WhatsApp CDP) detectado en puerto $PORT."
fi

# Limpiamos procesos viejos de PM2
npx pm2 delete god-visualizer > /dev/null 2>&1

echo "🚀 Levantando la Ametralladora HFT en segundo plano..."
npx pm2 start src/orchestrators/godMode.js --name "god-visualizer" \
  --max-memory-restart 800M \
  --restart-delay 3000 \
  --max-restarts 15 \
  --exp-backoff-restart-delay 100 \
  --node-args="--max-old-space-size=1024"

echo "=========================================="
echo "✅ SISTEMA EN PRODUCCIÓN 24/7."
echo "Para monitorear el pulso o ver las señales en vivo, ejecuta:"
echo "npx pm2 logs god-visualizer"
echo "=========================================="
