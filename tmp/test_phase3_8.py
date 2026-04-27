#!/usr/bin/env python3
"""
Phase 3.8 Test: Test dark-text OCR on known Cancelado images
"""

import sys
import os

# Add src/python to path
sys.path.insert(0, 'src/python')
from extractors.router import extract_data

# Test images with known Cancelado status
TEST_IMAGES = [
    "tmp/video_test_frames/screen-20260420-183238_0364_8.45s.png",
    "tmp/video_test_frames/screen-20260420-183238_1624_35.68s.png"
]

# Frame 0364 has a 922.36 USDT Vender that is Cancelado
# Frame 1624 has 3 Comprar orders: 99.7, 31.6, 28.43 - ALL Cancelado!
# Testing the 99.7 USDT one
EXPECTED = [
    {"usdt": 922.36, "order_type": "Vender", "expected_status": "Cancelado"},
    {"usdt": 99.7, "order_type": "Comprar", "expected_status": "Cancelado"},
]

PROJECT_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

print("=== Phase 3.8 Test: Dark-Text OCR ===\n")

results = []

for i, img_path in enumerate(TEST_IMAGES):
    full_path = os.path.join(PROJECT_ROOT, img_path)
    print(f"Image: {os.path.basename(img_path)}")
    print(f"  Expected: {EXPECTED[i]['usdt']} USDT ({EXPECTED[i]['order_type']}) = {EXPECTED[i]['expected_status']}")
    
    if not os.path.exists(full_path):
        print(f"  ERROR: Image not found!\n")
        results.append(False)
        continue
    
    try:
        result = extract_data(full_path)
        orders = result.get('orders', [])
        
        print(f"  Found {len(orders)} order(s):")
        
        found_status = None
        for o in orders:
            usdt = o.get('usdt_amount', 0)
            order_type = o.get('order_type', '')
            status = o.get('status', '')
            print(f"    - {usdt} USDT ({order_type}): status={status}")
            
            # Check for matching order
            if abs(usdt - EXPECTED[i]['usdt']) < 1 and order_type == EXPECTED[i]['order_type']:
                found_status = status
        
        # Check if Cancelado detected
        if found_status and 'cancelad' in found_status.lower():
            print(f"  Result: Cancelado detected ✅")
            results.append(True)
        else:
            print(f"  Result: Cancelado NOT detected (got: {found_status}) ❌")
            results.append(False)
            
    except Exception as e:
        print(f"  ERROR: {e}")
        results.append(False)
    
    print()

print("=== Results ===")
passed = sum(results)
total = len(results)
print(f"Tests passed: {passed}/{total}")
print(f"Status: {'PASS ✅' if passed == total else 'FAIL ❌'}")

sys.exit(0 if passed == total else 1)