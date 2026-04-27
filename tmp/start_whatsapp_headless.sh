#!/bin/bash
PORT=9224
PROFILE_DIR="$HOME/.config/whatsapp-accounting-profile"

echo "🛑 Matando instancias previas de Chrome en el perfil de contabilidad..."
pkill -f "whatsapp-accounting-profile" || true
sleep 2

echo "🔄 Iniciando Chrome CDP en modo HEADLESS (--headless=new) en el puerto $PORT..."
CHROME_BIN="google-chrome"
if ! command -v $CHROME_BIN &> /dev/null; then
  CHROME_BIN="chromium-browser"
fi

nohup $CHROME_BIN \
  --headless=new \
  --new-window \
  --no-first-run \
  --no-default-browser-check \
  --remote-debugging-port=$PORT \
  --user-data-dir="$PROFILE_DIR" \
  https://web.whatsapp.com > /dev/null 2>&1 &

echo "⏳ Esperando 5 segundos para que cargue..."
sleep 5

echo "✅ Chrome Headless en ejecución. Puerto: $PORT"
echo "Prueba tomar una captura ejecutando: node tmp/snap.js"
