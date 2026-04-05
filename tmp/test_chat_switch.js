const WhatsappSkill = require('../src/skills/whatsapp');

(async () => {
  const targetChat = "Operativa P2P Bancamiga 🟢";
  
  console.log(`[PRUEBA] Conectando a CDP para buscar y saltar al chat: ${targetChat}`);
  const connected = await WhatsappSkill.connect();
  if (!connected) process.exit(1);

  console.log(`[PRUEBA] Ejecutando rotación (switchChat)...`);
  const success = await WhatsappSkill.switchChat(targetChat);
  
  if (success) {
    console.log(`[PRUEBA] ¡Salto exitoso! Enviando mensaje de confirmación...`);
    await WhatsappSkill.sendMessage("🔄 *PRUEBA DE ROTACIÓN DE CHAT EXITOSA*\nEl bot te buscó usando la lupa, abrió este grupo y disparó el mensaje de prueba. ✅");
  } else {
    console.log(`[PRUEBA] ❌ Falló la rotación al chat.`);
  }

  await WhatsappSkill.disconnect();
})();
