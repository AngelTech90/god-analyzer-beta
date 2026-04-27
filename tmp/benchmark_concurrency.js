const fs = require('fs');
const path = require('path');
const { exec } = require('child_process');
const os = require('os');
const { promisify } = require('util');

const execAsync = promisify(exec);
const FRAMES_DIR = path.join(__dirname, 'test_frames');
const PYTHON_SCRIPT = path.join(__dirname, '../src/python/extractor.py');

// Mide CPU y RAM actual
function getSystemStats() {
    const freememGB = (os.freemem() / 1024 / 1024 / 1024).toFixed(2);
    const totalmemGB = (os.totalmem() / 1024 / 1024 / 1024).toFixed(2);
    const loadAvg = os.loadavg()[0].toFixed(2); // 1-minute load average
    const cpus = os.cpus().length;
    return `RAM Free: ${freememGB}GB / ${totalmemGB}GB | CPU Load: ${loadAvg} (Cores: ${cpus})`;
}

// Ejecuta OCR en una sola imagen
async function processImage(imagePath) {
    const start = Date.now();
    try {
        await execAsync(`python3 "${PYTHON_SCRIPT}" --image "${imagePath}"`, { timeout: 30000 });
        return { path: imagePath, success: true, time: Date.now() - start };
    } catch (e) {
        return { path: imagePath, success: false, time: Date.now() - start, error: e.message };
    }
}

// Procesa una cola de imágenes con un límite de concurrencia
async function runWithConcurrency(images, concurrencyLimit) {
    console.log(`\n🚀 Iniciando prueba con CONCURRENCIA: ${concurrencyLimit}`);
    console.log(`📊 Stats Iniciales: ${getSystemStats()}`);
    
    const startTotal = Date.now();
    let activeWorkers = 0;
    let currentIndex = 0;
    const results = [];

    return new Promise((resolve) => {
        function next() {
            // Si terminamos de encolar y no hay workers activos, resolvemos
            if (currentIndex >= images.length && activeWorkers === 0) {
                const totalTime = ((Date.now() - startTotal) / 1000).toFixed(2);
                console.log(`🏁 FIN (Concurrencia ${concurrencyLimit}). Tiempo total: ${totalTime}s`);
                console.log(`📊 Stats Finales: ${getSystemStats()}`);
                resolve(totalTime);
                return;
            }

            // Mientras haya lugar en el pool y queden imágenes, despachamos
            while (activeWorkers < concurrencyLimit && currentIndex < images.length) {
                const img = images[currentIndex++];
                activeWorkers++;
                
                processImage(img).then(res => {
                    activeWorkers--;
                    results.push(res);
                    next();
                });
            }
        }
        next();
    });
}

async function runBenchmark() {
    if (!fs.existsSync(FRAMES_DIR)) {
        console.error(`❌ No existe el directorio ${FRAMES_DIR}`);
        return;
    }

    const allFiles = fs.readdirSync(FRAMES_DIR)
                       .filter(f => f.endsWith('.png'))
                       .map(f => path.join(FRAMES_DIR, f));
    
    // Tomamos 8 frames para que la prueba sea pareja
    const framesToTest = allFiles.slice(0, 8);
    
    if (framesToTest.length === 0) {
        console.error("❌ No hay frames .png en tmp/test_frames");
        return;
    }

    console.log(`\n=================================================`);
    console.log(`🏭 INICIANDO BENCHMARK DE CONCURRENCIA DE OCR`);
    console.log(`📸 Imágenes a procesar: ${framesToTest.length}`);
    console.log(`💻 Hardware detectado: ${os.cpus().length} Cores`);
    console.log(`=================================================`);

    // Prueba 1: Secuencial (Baseline)
    const timeSeq = await runWithConcurrency(framesToTest, 1);
    
    // Prueba 2: Concurrencia moderada (2 workers)
    const time2 = await runWithConcurrency(framesToTest, 2);
    
    // Prueba 3: Concurrencia alta (4 workers)
    const time4 = await runWithConcurrency(framesToTest, 4);

    console.log(`\n================= RESUMEN =================`);
    console.log(`Secuencial (1 worker) : ${timeSeq}s`);
    console.log(`Paralelo   (2 workers): ${time2}s`);
    console.log(`Paralelo   (4 workers): ${time4}s`);
    console.log(`===========================================`);
}

runBenchmark();
