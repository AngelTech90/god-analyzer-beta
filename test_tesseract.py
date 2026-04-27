import sys
import pytesseract
from PIL import Image

text = pytesseract.image_to_string(Image.open('data/receipts/T__6517af4c.png'), lang='spa', config='--psm 6')
print(text)
