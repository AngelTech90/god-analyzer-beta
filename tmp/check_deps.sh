#!/bin/bash
node -e "require('exceljs')" 2>/dev/null || echo "exceljs missing"
python3 -c "import cv2, pytesseract, PIL" 2>/dev/null || echo "python deps missing"
