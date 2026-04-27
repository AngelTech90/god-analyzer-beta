import sys
import os
import json
import cv2
import argparse
from PIL import Image
import imagehash
import time
import pytesseract
import re

def get_frame_signature(frame):
    """
    Extract a text signature from the top 35% and bottom 35% of the frame.
    Fast OCR pass to skip frames where the orders haven't changed.
    """
    height, width = frame.shape[:2]
    
    # Binance header/top order typically in 10-45% height
    top_crop = frame[int(height * 0.10):int(height * 0.45), :]
    # Bottom order typically in 60-95% height
    bottom_crop = frame[int(height * 0.60):int(height * 0.95), :]
    
    # Downscale the crops by 50% to dramatically speed up Tesseract on high-res videos
    # Since we only need to read massive 17-20 digit numbers, 50% scale is more than enough
    top_crop = cv2.resize(top_crop, (0, 0), fx=0.5, fy=0.5, interpolation=cv2.INTER_AREA)
    bottom_crop = cv2.resize(bottom_crop, (0, 0), fx=0.5, fy=0.5, interpolation=cv2.INTER_AREA)
    
    config = '--psm 6'
    top_text = pytesseract.image_to_string(top_crop, config=config)
    bottom_text = pytesseract.image_to_string(bottom_crop, config=config)
    
    combined_text = top_text + "\n" + bottom_text
    
    # Extract order numbers (15-20 digits)
    orders = re.findall(r'\d{15,20}', combined_text)
    if orders:
        return ",".join(sorted(orders))
    
    # Fallback to pure alphanumeric if no clear order number
    alphanumeric = re.sub(r'[^a-zA-Z0-9]', '', combined_text)
    return alphanumeric

def extract_frames(video_path, output_dir, start_time_sec=0.0, end_time_sec=99999.0):
    start_time = time.time()
    if not os.path.exists(video_path):
        print(json.dumps({"error": f"Video not found: {video_path}"}))
        sys.exit(1)

    os.makedirs(output_dir, exist_ok=True)

    cap = cv2.VideoCapture(video_path)
    if not cap.isOpened():
        print(json.dumps({"error": f"Could not open video: {video_path}"}))
        sys.exit(1)

    fps = cap.get(cv2.CAP_PROP_FPS)
    if fps <= 0:
        fps = 30.0

    cap.set(cv2.CAP_PROP_POS_MSEC, start_time_sec * 1000)

    # 3 FPS continuous sampling to guarantee zero data loss
    stride = max(1, int(fps / 3.0))

    MAX_FRAMES = 500
    BLUR_THRESHOLD = 15.0
    PHASH_THRESHOLD = 3
    
    # NEW: Flag to extract ALL frames (no filtering) for maximum data capture
    EXTRACT_ALL_FRAMES = True  # Set to True to disable all filters

    frame_count = int(start_time_sec * fps)
    total_sampled = 0
    skipped_blurry = 0
    skipped_duplicate = 0
    skipped_pattern = 0
    written_count = 0
    written_list = []

    last_hash = None
    last_signature = None
    base_name = os.path.splitext(os.path.basename(video_path))[0]

    while True:
        ret, frame = cap.read()
        if not ret:
            break

        current_msec = cap.get(cv2.CAP_PROP_POS_MSEC)
        if current_msec > end_time_sec * 1000:
            break

        # Only process frames according to our stride
        if frame_count % stride != 0:
            frame_count += 1
            continue

        total_sampled += 1

        # NEW: If EXTRACT_ALL_FRAMES, skip all filters and extract everything
        if EXTRACT_ALL_FRAMES:
            # Just check blur to avoid completely unreadable frames
            gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
            variance = cv2.Laplacian(gray, cv2.CV_64F).var()
            if variance < BLUR_THRESHOLD:
                skipped_blurry += 1
                frame_count += 1
                continue
        else:
            # 1. Blur detection
            gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
            variance = cv2.Laplacian(gray, cv2.CV_64F).var()
            if variance < BLUR_THRESHOLD:
                skipped_blurry += 1
                frame_count += 1
                continue

            # 2. Duplicate detection (pHash)
            rgb_frame = cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)
            pil_image = Image.fromarray(rgb_frame)
            current_hash = imagehash.phash(pil_image)

            if last_hash is not None:
                distance = current_hash - last_hash
                if distance < PHASH_THRESHOLD:
                    skipped_duplicate += 1
                    frame_count += 1
                    continue

            # 3. Top/Bottom Fast OCR Pattern Skip
            current_signature = get_frame_signature(gray) # Use grayscale for faster/cleaner OCR
            
            if not current_signature:
                skipped_pattern += 1
                frame_count += 1
                continue
                
            if last_signature is not None and current_signature == last_signature:
                skipped_pattern += 1
                frame_count += 1
                continue

            # Frame passed all filters!
            last_hash = current_hash
            last_signature = current_signature

        timestamp_s = current_msec / 1000.0 if current_msec > 0 else frame_count / fps
        out_filename = f"{base_name}_{frame_count:04d}_{timestamp_s:.2f}s.png"
        out_filepath = os.path.join(output_dir, out_filename)

        cv2.imwrite(out_filepath, frame)

        written_count += 1
        written_list.append({
            "path": os.path.abspath(out_filepath),
            "frame": frame_count,
            "timestamp_s": round(timestamp_s, 2)
        })

        if written_count >= MAX_FRAMES:
            break

        frame_count += 1

    cap.release()

    end_time = time.time()
    extraction_time_s = round(end_time - start_time, 2)

    result = {
        "video": os.path.basename(video_path),
        "total_sampled": total_sampled,
        "skipped_blurry": skipped_blurry,
        "skipped_duplicate": skipped_duplicate,
        "skipped_pattern": skipped_pattern,
        "written_count": written_count,
        "written": written_list,
        "extraction_time_s": extraction_time_s
    }

    print(json.dumps(result, indent=2))

if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Extract frames from video.")
    parser.add_argument("--video", required=True, help="Path to video file")
    parser.add_argument("--outdir", required=True, help="Output directory for frames")
    parser.add_argument("--start", type=float, default=0.0, help="Start time in seconds")
    parser.add_argument("--end", type=float, default=99999.0, help="End time in seconds")
    
    args = parser.parse_args()
    
    extract_frames(args.video, args.outdir, args.start, args.end)
