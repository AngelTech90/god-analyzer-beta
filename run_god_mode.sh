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
  pkill -f "remote-debugging-port=9222" 2>/dev/null || true

  echo "✅ Sistema purgado y detenido por completo."
  exit 0
fi

echo "=========================================="
echo "⚡ INICIANDO PROTOCOLO GOD VISUALIZER ⚡"
echo "=========================================="

# Detectar display activo (xrdp / Xorg)
for d in /tmp/.X11-unix/X*; do
  if [ -e "$d" ]; then
    DISPLAY=":${d##/tmp/.X11-unix/X}"
    export DISPLAY
    echo "🖥️  Display detectado: $DISPLAY"
    break
  fi
done

if [ -z "$DISPLAY" ]; then
  echo "❌ No se encontró ningún servidor X activo. Chrome no puede abrirse."
  exit 1
fi

# Limpiar cualquier Chrome previo en 9222
pkill -f "remote-debugging-port=9222" 2>/dev/null || true
sleep 1

# Abrir Chrome CDP con perfil WhatsApp en puerto 9222
echo "🔄 Abriendo Chrome CDP en puerto 9222 con sesión WhatsApp..."
CHROME_BIN="google-chrome"
if ! command -v $CHROME_BIN &> /dev/null; then
  CHROME_BIN="chromium-browser"
fi

nohup $CHROME_BIN \
  --no-sandbox \
  --remote-debugging-port=9222 \
  --user-data-dir="$HOME/.config/whatsapp-bot-profile" \
  https://web.whatsapp.com > /dev/null 2>&1 &

sleep 4
echo "✅ Chrome CDP listo en puerto 9222."

# Arrancar PM2
echo "🚀 Levantando la Ametralladora HFT en segundo plano..."
npx pm2 delete all > /dev/null 2>&1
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
