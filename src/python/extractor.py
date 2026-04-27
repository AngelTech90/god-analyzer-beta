"""
P2P Trade Accountability - OCR Extractor (CLI entry point).

Thin router — all logic lives in extractors/ package.
Node.js calls: python3 src/python/extractor.py --image "<path>"
Output: JSON to stdout.
"""

import argparse
import json
import os
import sys
import time

# Ensure src/python is in path for imports
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from extractors.router import extract_data


if __name__ == "__main__":
    parser = argparse.ArgumentParser(
        description="P2P Trade Accountability - Extract OCR"
    )
    parser.add_argument("--image", required=True, help="Path to the screenshot image")
    parser.add_argument("--known-orders", required=False, default="", help="Comma-separated list of known order numbers to skip via Fast-Pass")
    args = parser.parse_args()

    start_time = time.time()
    
    if not os.path.exists(args.image):
        print(json.dumps({"error": "Image file not found"}))
        sys.exit(1)

    result = extract_data(args.image, args.known_orders)
    
    end_time = time.time()
    result["extraction_time_s"] = round(end_time - start_time, 2)
    
    print(json.dumps(result))
