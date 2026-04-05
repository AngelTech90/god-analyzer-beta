const WhatsappSkill = require('../src/skills/whatsapp');

// Nombres y Emojis literales y exactos que acaba de pasar el usuario
const groups = [
  "Operativa P2P Banesco 👑",
  "Actividad bloques BDV 🟨💎",
  "Actividad bloques Banesco 🟨💎",
  "Operativa P2P Provincial 🔵",
  "Operativa P2P Mercantil 🟠",
  "Operativa P2P Bancamiga 🟢"
];

(async () => {
  console.log("Iniciando mapeo crítico de los 6 grupos en WhatsApp Web (CDP)...");
  const connected = await WhatsappSkill.connect();
  if (!connected) {
    console.log("❌ No se pudo conectar a Chrome.");
    process.exit(1);
  }

  console.log("✅ Chrome conectado. Inyectando mensajes en secuencia...\n");

  for (const group of groups) {
    console.log(`Buscando: "${group}"...`);
    const success = await WhatsappSkill.sendMessage(`🤖 *GOD VISUALIZER* - Enlace establecido con éxito. A la espera de data del orquestador...`, group);
    if (success) {
      console.log(`  ✅ Terminal "${group}" enlazada.`);
    } else {
      console.log(`  ❌ Falló el enlace para "${group}".`);
    }
    // Pausa técnica de 2.5 segundos para no saturar las animaciones de WhatsApp
    await new Promise(r => setTimeout(r, 2500));
  }

  console.log("\n🏁 Secuencia de mapeo terminada.");
  await WhatsappSkill.disconnect();
})();
