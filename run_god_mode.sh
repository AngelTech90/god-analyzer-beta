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

# 1. Verificar si Chrome CDP (puerto 9222) está activo
if ! nc -z localhost 9222; then
  echo "🔄 Iniciando Chrome CDP en el puerto 9222 en segundo plano..."
  
  # Determinamos el binario correcto para Linux
  CHROME_BIN="google-chrome"
  if ! command -v $CHROME_BIN &> /dev/null; then
    CHROME_BIN="chromium-browser"
  fi
  
  # Ejecutamos Chrome y lo mandamos al fondo
  nohup $CHROME_BIN --new-window --no-first-run --no-default-browser-check --no-sandbox --remote-debugging-port=9222 --user-data-dir="$HOME/.config/whatsapp-bot-profile" https://web.whatsapp.com > /dev/null 2>&1 &
  sleep 4
else
  echo "✅ Enlace de Comunicaciones (WhatsApp CDP) detectado en puerto 9222."
fi

# 2. Verificar que WhatsApp Web cargó correctamente y el DOM está listo
echo "⏳ Validando autenticación y carga del DOM de WhatsApp..."
MAX_RETRIES=5
RETRY_COUNT=0
while [ $RETRY_COUNT -lt $MAX_RETRIES ]; do
  node tmp/verify_whatsapp_ready.js
  if [ $? -eq 0 ]; then
    echo "✅ WhatsApp verificado."
    break
  fi
  RETRY_COUNT=$((RETRY_COUNT+1))
  if [ $RETRY_COUNT -lt $MAX_RETRIES ]; then
    echo "⚠️ Intento $RETRY_COUNT/$MAX_RETRIES falló. Reintentando en 5s..."
    sleep 5
  else
    echo "❌ ERROR: WhatsApp Web no verificado después de $MAX_RETRIES intentos."
    exit 1
  fi
done

# 3. Configurar PM2 para correr el GodModeOrchestrator
echo "🚀 Levantando la Ametralladora HFT en segundo plano..."

# Limpiamos procesos viejos
npx pm2 delete all > /dev/null 2>&1

# Arrancamos el script específico de God Mode con memory protection
# - max memory 800MB threshold auto-restart  
# - restart delay 3s
# - max 15 restarts before stop (more tolerance)
npx pm2 start src/orchestrators/godMode.js --name "god-visualizer" \
  --max-memory-restart 800M \
  --restart-delay 3000 \
  --max-restarts 15 \
  --exp-backoff-restart-delay 100 \
  --node-args="--max-old-space-size=1024"

echo "=========================================="
echo "✅ SISTEMA EN PRODUCCIÓN 24/7."
echo "La máquina HFT está escaneando los mercados y disparando alertas a tus grupos."
echo "Para monitorear el pulso o ver las señales en vivo, ejecuta:"
echo "npx pm2 logs god-visualizer"
echo "=========================================="
