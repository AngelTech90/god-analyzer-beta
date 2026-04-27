const path = require('path');
const fs = require('fs');
const { execSync } = require('child_process');
const { extractVideoFrames } = require('../src/skills/videoFrameExtractor/index');

const videoPath = process.argv[2] || 'data/testing_ocr_images/screen-20260419-144917.mp4';
const outputDir = path.join(__dirname, 'video_test_frames');

if (!fs.existsSync(outputDir)) fs.mkdirSync(outputDir, { recursive: true });

console.log(`\n📹 Paso 1: Extrayendo frames mediante Muestreo Constante (3 FPS) con Filtro Laplaciano (borrosidad) y Hash Perceptual (duplicados) [${videoPath}].`);
console.time('Extracción de frames');
const result = extractVideoFrames(videoPath, outputDir);
console.timeEnd('Extracción de frames');

if (!result.written || result.written.length === 0) {
  console.log('❌ No se extrajeron frames estáticos. Revisa si el video es válido o si hubo error.');
  process.exit(1);
}

console.log(`✅ ${result.written_count} frames nítidos extraídos (de ${result.total_sampled} evaluados). Descartados: ${result.skipped_blurry} borrosos, ${result.skipped_duplicate} duplicados exactos, ${result.skipped_pattern || 0} por patrón repetido.`);
console.log(`⏱️  Tiempo de extracción de frames (Python): ${result.extraction_time_s}s`);
console.log(`\n🔍 Paso 2: Iniciando OCR sobre los ${result.written_count} frames perfectos...`);

const extractedData = [];
const pythonScript = path.resolve(__dirname, '../src/python/extractor.py');

for (let i = 0; i < result.written.length; i++) {
  const frame = result.written[i];
  console.log(`[${i+1}/${result.written.length}] Escaneando frame: ${path.basename(frame.path)} (Timestamp: ${frame.timestamp_s}s)`);
  try {
    const ocrOut = execSync(`python3 "${pythonScript}" --image "${frame.path}"`, { 
      encoding: 'utf8', 
      timeout: 30000, 
      stdio: ['pipe', 'pipe', 'ignore'] 
    });
    
    const matchJson = ocrOut.match(/\{.*\}/s);
    if (matchJson) {
       const parsed = JSON.parse(matchJson[0]);
       // Solo guardamos si el OCR realmente extrajo órdenes (ignoramos frames vacíos)
       if (parsed.orders && parsed.orders.length > 0 && Object.keys(parsed.orders[0]).length > 0) {
         extractedData.push({ 
           frame_timestamp_s: frame.timestamp_s, 
           frame_file: path.basename(frame.path),
           extracted: parsed 
         });
       }
    }
  } catch (e) {
    console.log(`  ❌ Error OCR en este frame: ${e.message}`);
  }
}

const outputFile = path.join(__dirname, 'video_test_output.json');
fs.writeFileSync(outputFile, JSON.stringify(extractedData, null, 2));

console.log(`\n🎉 Test completo!`);
console.log(`Resultados OCR útiles encontrados en ${extractedData.length} de los ${result.written.length} frames.`);
console.log(`Toda la data estructurada se guardó en: ${outputFile}`);
console.log(`\nAvisame y chequeamos el output!`);
