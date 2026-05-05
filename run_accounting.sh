#!/bin/bash

# ==========================================
# ACCOUNTING BOT - RECEIPT EXTRACTOR & XLSX
# ==========================================

PORT=9224
PROFILE_DIR="$HOME/.config/whatsapp-accounting-profile"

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

# 1. Verificar si Chrome CDP (puerto 9224) está activo
if ! nc -z localhost $PORT; then
  echo "🔄 Iniciando Chrome CDP en el puerto $PORT en segundo plano..."

  CHROME_BIN="google-chrome"
  if ! command -v $CHROME_BIN &> /dev/null; then
    CHROME_BIN="chromium-browser"
  fi

  nohup $CHROME_BIN --new-window --no-first-run --no-default-browser-check --remote-debugging-port=$PORT --user-data-dir="$PROFILE_DIR" https://web.whatsapp.com > /dev/null 2>&1 &
  sleep 4
else
  echo "✅ Enlace de Comunicaciones (WhatsApp CDP) detectado en puerto $PORT."
fi

# 2. Verificar que WhatsApp Web cargó correctamente y el DOM está listo
echo "⏳ Validando autenticación y carga del DOM de WhatsApp..."
node tmp/verify_accounting_wa.js
if [ $? -ne 0 ]; then
  echo "❌ ERROR: WhatsApp Web no cargó. El bot no puede arrancar a ciegas."
  echo "⚠️ Abre Chrome, ve a localhost:$PORT, escanea tu código QR y vuelve a ejecutar este script."
  exit 1
fi

# 3. Configurar PM2 para correr el AccountingBot
echo "🚀 Levantando Accounting Bot en segundo plano..."

# Limpiamos procesos viejos
npx pm2 delete accounting-bot > /dev/null 2>&1

# Arrancamos el bot con memory protection
npx pm2 start src/orchestrators/accountingBot.js --name "accounting-bot" \
  --max-memory-restart 500M \
  --restart-delay 3000 \
  --max-restarts 10 \
  --exp-backoff-restart-delay 100

echo "=========================================="
echo "✅ BOT DE CONTABILIDAD EN LÍNEA."
echo "Escuchando imágenes de recibos en el grupo configurado."
echo "Para ver los logs: npx pm2 logs accounting-bot"
echo "Para detener: ./run_accounting.sh stop"
echo "=========================================="
