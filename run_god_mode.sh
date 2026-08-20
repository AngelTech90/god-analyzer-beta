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

# Abrir Chrome CDP con perfil WhatsApp en puerto 9222 (launcher endurecido:
# valida display, limpia locks, --disable-gpu, verifica puerto ya activo)
echo "🔄 Abriendo Chrome CDP en puerto 9222 con sesión WhatsApp..."
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROFILE_DIR="$HOME/.config/whatsapp-bot-profile" "$SCRIPT_DIR/scripts/start_chrome_cdp.sh" 9222 &

# Esperar a que CDP responda de verdad (máx 30s, sin ciegas)
CDP_READY=0
for i in $(seq 1 30); do
  if curl -s --max-time 2 http://127.0.0.1:9222/json/version >/dev/null 2>&1; then
    CDP_READY=1
    break
  fi
  sleep 1
done
if [ "$CDP_READY" -ne 1 ]; then
  echo "❌ Chrome CDP no respondió en el puerto 9222 tras 30s. Revisa logs."
  exit 1
fi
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
