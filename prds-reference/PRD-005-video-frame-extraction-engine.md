# PRD-005 — Video Frame Extraction Engine
**Separated Engine | God Analyzer Beta**

---

## 1. Purpose

Process WhatsApp screen recording videos (MP4) by extracting relevant frames and routing each frame through the **existing, unmodified** OCR pipeline. The video engine is a pre-processing layer — it produces image files that the existing `extractor.py` can process identically to static screenshots.

**Zero modifications to existing OCR pipeline.** The output of this engine is a set of `.png` frame files written to `data/receipts/` and `data/testing_ocr_images/` with proper naming conventions. The bot processes them exactly like any other downloaded image.

---

## 2. Observed Video Types

Three screen recordings were uploaded:
- `screen-20260419-144917.mp4`
- `screen-20260419-145143.mp4`
- `screen-20260419-145245.mp4`

These are mobile screen recordings of the Binance P2P app and/or bank apps, showing order detail screens, order lists, and bank receipt screens. Content is the same type as the static images already in the pipeline.

---

## 3. Architecture

```
src/skills/videoFrameExtractor/
  index.js              ← Entry: extractFrames(videoPath, outputDir, options)
  frameFilter.js        ← Deduplication via perceptual hash
  screenDetector.js     ← Cheap screen-type detection (crop + OCR)
  frameWriter.js        ← Writes qualifying frames to disk with proper naming
```

The video engine is invoked **before** the normal bot processing loop. It runs once per video file, produces PNG frames, then exits. The polling loop picks up the frames as normal images.

---

## 4. Frame Extraction

```python
# src/python/video_extractor.py (called via subprocess from JS)
import cv2

def extract_frames(video_path, output_dir, every_n_frames=15):
    cap = cv2.VideoCapture(video_path)
    fps = cap.get(cv2.CAP_PROP_FPS)
    frames = []
    frame_index = 0
    
    while True:
        ret, frame = cap.read()
        if not ret:
            break
        if frame_index % every_n_frames == 0:
            frames.append((frame_index, frame, frame_index / fps))
        frame_index += 1
    
    cap.release()
    return frames, fps
```

**Sampling rate**: `every_n_frames=15` at 30fps = 2 samples/second. Content in screen recordings stays on screen for 2–10 seconds, so this captures every screen change.

---

## 5. Frame Deduplication

Screen recordings contain long stretches of identical or near-identical frames. Process only unique screens.

```python
import imagehash
from PIL import Image

def frames_are_duplicate(frame1, frame2, threshold=5):
    h1 = imagehash.phash(Image.fromarray(frame1))
    h2 = imagehash.phash(Image.fromarray(frame2))
    return (h1 - h2) < threshold
    # threshold=5: hamming distance, 0=identical, higher=more different
    # 5 allows minor rendering differences while catching static screens
```

Only process a frame if its hash distance from the last processed frame is ≥ 5.

---

## 6. Screen Type Detection (Gate Filter)

Before running full OCR on a frame, apply a cheap crop-based check to confirm the frame contains relevant content. This avoids wasting time on transition frames, loading screens, etc.

```python
def detect_screen_type(frame):
    """Returns: 'binance_list', 'binance_detail', 'bank_receipt', 'unknown'"""
    # Crop top 20% of frame (header area)
    h, w = frame.shape[:2]
    top_strip = frame[0:int(h*0.2), :]
    text = pytesseract.image_to_string(top_strip, lang='spa', config='--psm 7')
    
    if 'Detalles de la Orden' in text:
        return 'binance_detail'
    if 'Historial' in text or 'rdenes' in text:  # "Órdenes"
        return 'binance_list'
    if any(bank in text for bank in ['Bancamiga', 'BNC', 'Operaci', 'Listo']):
        return 'bank_receipt'
    
    # Also check for Banesco dark background (check bottom 20%)
    bottom_strip = frame[int(h*0.8):, :]
    bottom_text = pytesseract.image_to_string(bottom_strip, lang='spa', config='--psm 7')
    if 'COMPARTIR' in bottom_text or 'CERRAR' in bottom_text:
        return 'bank_receipt'
    
    return 'unknown'
```

Only frames returning `binance_detail`, `binance_list`, or `bank_receipt` proceed to frame writing.

---

## 7. Frame Naming Convention

Output frames must follow existing naming convention so `accountingBot.js` processes them correctly:

```
data/receipts/video_{video_basename}_{frame_index:06d}_{timestamp_s:.2f}s.png
```

Example:
```
data/receipts/video_screen-20260419-144917_000045_1.50s.png
data/receipts/video_screen-20260419-144917_000090_3.00s.png
```

The `video_` prefix distinguishes video-sourced frames from directly downloaded images. The bot's hash-based dedup (`processed_hashes.json`) handles the rest.

---

## 8. Full Python Pipeline

```python
# src/python/video_extractor.py
def process_video(video_path, output_dir):
    frames, fps = extract_frames(video_path, every_n_frames=15)
    
    results = {"written": [], "skipped_duplicate": 0, "skipped_unknown": 0}
    last_hash = None
    
    for idx, frame, timestamp_s in frames:
        # Stage 1: dedup
        current_hash = imagehash.phash(Image.fromarray(frame))
        if last_hash and (current_hash - last_hash) < 5:
            results["skipped_duplicate"] += 1
            continue
        last_hash = current_hash
        
        # Stage 2: screen type gate
        screen_type = detect_screen_type(frame)
        if screen_type == 'unknown':
            results["skipped_unknown"] += 1
            continue
        
        # Stage 3: write frame
        basename = os.path.splitext(os.path.basename(video_path))[0]
        filename = f"video_{basename}_{idx:06d}_{timestamp_s:.2f}s.png"
        output_path = os.path.join(output_dir, filename)
        cv2.imwrite(output_path, frame)
        
        results["written"].append({
            "path": output_path,
            "frame": idx,
            "timestamp_s": timestamp_s,
            "screen_type": screen_type
        })
    
    return results
```

---

## 9. JS Entry Point

```javascript
// src/skills/videoFrameExtractor/index.js
const { execFileSync } = require('child_process');
const path = require('path');

function extractVideoFrames(videoPath, outputDir) {
  const scriptPath = path.resolve(__dirname, '../../../src/python/video_extractor.py');
  const result = execFileSync('python3', [scriptPath, videoPath, outputDir], {
    encoding: 'utf8',
    timeout: 120000  // 2 min max per video
  });
  return JSON.parse(result);
}

module.exports = { extractVideoFrames };
```

---

## 10. Integration with Bot

`accountingBot.js` calls `extractVideoFrames()` when it encounters a `.mp4` attachment in the WhatsApp chat. This runs before the normal image processing loop. The extracted frames land in `data/receipts/` and are processed in the next polling cycle.

**No modifications to `processOcrResults()`, `reconcileOrders()`, or any financial logic.**

---

## 11. Performance Constraints

| Metric | Target |
|--------|--------|
| Frame sampling rate | every 15 frames (2/sec at 30fps) |
| Hash comparison | < 1ms per frame |
| Screen detection (crop OCR) | < 200ms per frame |
| Total for 30-second video | < 30 seconds |
| Max frames written per video | 60 (cap to avoid flooding receipts/) |

If frame count would exceed 60: increase sampling stride to `every_n_frames = ceil(total_frames / 60 / fps * fps)`.

---

## 12. Dependencies

| Package | Purpose | Already installed? |
|---------|---------|-------------------|
| `opencv-python` | Frame extraction | Likely yes (used for image processing) |
| `imagehash` | Perceptual hash dedup | Likely no — add to requirements.txt |
| `Pillow` | PIL for imagehash | Likely yes |
| `pytesseract` | Screen type detection | Yes |

---

## 13. Agent Instructions

```
TASK: Build the video frame extraction engine
FILES TO CREATE:
  - src/python/video_extractor.py  (Python CLI: python3 video_extractor.py <video_path> <output_dir>)
  - src/skills/videoFrameExtractor/index.js (JS wrapper)

CONSTRAINTS:
  - Do NOT modify extractor.py, accountingBot.js, or any existing files
  - Output must be PNG files in the specified output directory
  - Print JSON result to stdout (for JS to parse)
  - Install imagehash if not present: pip install imagehash

TESTING:
  - Run against screen-20260419-144917.mp4 (or any of the 3 videos)
  - Print: total_frames, sampled, skipped_duplicate, skipped_unknown, written_count
  - Verify at least 1 frame is written for each video
  - Verify written frames can be opened by cv2.imread()

DO NOT TOUCH: runCycleApproximation(), isSameRealOrder(), any cycle/stats files
```
