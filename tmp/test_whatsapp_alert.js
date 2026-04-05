const WhatsappSkill = require('../src/skills/whatsapp');

(async () => {
  const connected = await WhatsappSkill.connect();
  if (!connected) process.exit(1);

  // Test message
  const alertMsg = `🚀 *PRUEBA CON DOM DESPEJADO*\n\nSi estás leyendo esto, aislar el limpiador de DOM funcionó perfecto.`;
  
  // Notice we send the message WITHOUT trying to switch chats to test if normal injection works first.
  // We already know we are in "Tú".
  console.log("Enviando mensaje de prueba al chat actual...");
  const sent = await WhatsappSkill.sendMessage(alertMsg);
  
  if (sent) {
    console.log("✅ ¡Prueba enviada con éxito!");
  } else {
    console.log("❌ Falló el envío.");
  }
  
  await WhatsappSkill.disconnect();
})();
