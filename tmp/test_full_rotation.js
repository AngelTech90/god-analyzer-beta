const WhatsappSkill = require('../src/skills/whatsapp');

const groups = [
  "Operativa P2P Banesco 👑",
  "Actividad bloques BDV 🟨💎",
  "Actividad bloques Banesco 🟨💎",
  "Operativa P2P Provincial 🔵",
  "Operativa P2P Mercantil 🟠",
  "Operativa P2P Bancamiga 🟢"
];

(async () => {
  console.log("⏱️ [BENCHMARK] Iniciando rotación agresiva en los 6 grupos...\n");
  
  const connected = await WhatsappSkill.connect();
  if (!connected) process.exit(1);

  const totalStart = Date.now();
  const times = {};

  for (const [index, group] of groups.entries()) {
    const groupStart = Date.now();
    console.log(`[${index + 1}/6] Saltando a: "${group}"...`);
    
    const msg = `⏱️ *TEST DE VELOCIDAD (HFT)*\nMidiendo latencia de rotación del DOM para el grupo ${index + 1}/6...`;
    const success = await WhatsappSkill.sendMessage(msg, group);
    
    const groupTime = ((Date.now() - groupStart) / 1000).toFixed(2);
    times[group] = groupTime;

    if (success) {
      console.log(`  ✅ Enviado en ${groupTime}s`);
    } else {
      console.log(`  ❌ Falló en ${groupTime}s`);
    }
  }

  const totalTime = ((Date.now() - totalStart) / 1000).toFixed(2);
  
  console.log("\n📊 === RESULTADOS DEL BENCHMARK DE LATENCIA ===");
  console.table(times);
  console.log(`\n⏳ Tiempo Total de Rotación (6 Grupos): ${totalTime} segundos.`);
  console.log(`⚡ Promedio de inyección por grupo: ${(totalTime / groups.length).toFixed(2)} segundos.`);
  
  await WhatsappSkill.disconnect();
})();
