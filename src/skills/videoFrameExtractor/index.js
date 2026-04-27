/**
 * Video Frame Extractor — JS wrapper for Python video_extractor.py
 * 
 * Extracts relevant frames from WhatsApp screen recording videos (MP4).
 * Writes qualifying frames to the output directory as PNG files.
 * The bot processes them exactly like any other downloaded image.
 * 
 * Usage:
 *   const { extractVideoFrames } = require('./index');
 *   const result = await extractVideoFrames('/path/to/video.mp4', '/path/to/receipts/');
 */

const { execFileSync } = require('child_process');
const path = require('path');

const SCRIPT_PATH = path.resolve(__dirname, '../../python/video_extractor.py');

function extractVideoFrames(videoPath, outputDir) {
  try {
    const durationStr = execFileSync('ffprobe', [
      '-v', 'error', 
      '-show_entries', 'format=duration', 
      '-of', 'default=noprint_wrappers=1:nokey=1', 
      videoPath
    ], { encoding: 'utf8' }).trim();

    const duration = parseFloat(durationStr);
    if (isNaN(duration)) {
        throw new Error("Could not determine video duration");
    }

    const CHUNK_SIZE = 15;
    let aggregatedResult = {
      video: path.basename(videoPath),
      total_sampled: 0,
      skipped_blurry: 0,
      skipped_duplicate: 0,
      skipped_pattern: 0,
      written_count: 0,
      written: [],
      extraction_time_s: 0
    };

    for (let start = 0; start < duration; start += CHUNK_SIZE) {
      const end = start + CHUNK_SIZE;
      
      const resultStr = execFileSync('python3', [
        SCRIPT_PATH, 
        '--video', videoPath, 
        '--outdir', outputDir,
        '--start', start.toString(),
        '--end', end.toString()
      ], {
        encoding: 'utf8',
        timeout: 300000, // 5 minutes timeout per chunk to handle 4K/1080p high-res videos
        maxBuffer: 1024 * 1024 * 10,
      });

      try {
        const result = JSON.parse(resultStr);
        if (result.error) {
            console.error(`[VIDEO_EXTRACTOR] Chunk error: ${result.error}`);
            continue;
        }
        aggregatedResult.total_sampled += result.total_sampled || 0;
        aggregatedResult.skipped_blurry += result.skipped_blurry || 0;
        aggregatedResult.skipped_duplicate += result.skipped_duplicate || 0;
        aggregatedResult.skipped_pattern += result.skipped_pattern || 0;
        aggregatedResult.written_count += result.written_count || 0;
        aggregatedResult.extraction_time_s += result.extraction_time_s || 0;
        if (Array.isArray(result.written)) {
            aggregatedResult.written = aggregatedResult.written.concat(result.written);
        }
      } catch (parseErr) {
          console.error(`[VIDEO_EXTRACTOR] JSON parse error in chunk ${start}-${end}:`, parseErr.message);
      }
    }

    return aggregatedResult;
  } catch (err) {
    console.error(`[VIDEO_EXTRACTOR] Error processing ${videoPath}:`, err.message);
    return {
      video: path.basename(videoPath),
      error: err.message,
      written: [],
      written_count: 0,
    };
  }
}

module.exports = { extractVideoFrames };

// CLI test
if (require.main === module) {
  const videoPath = process.argv[2];
  const outputDir = process.argv[3] || '/tmp/god-video-test';

  if (!videoPath) {
    console.error('Usage: node index.js <video_path> [output_dir]');
    process.exit(1);
  }

  console.log(`Processing: ${videoPath} → ${outputDir}`);
  const result = extractVideoFrames(videoPath, outputDir);
  console.log(JSON.stringify(result, null, 2));
}
