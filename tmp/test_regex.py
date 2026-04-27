import re
import json

with open('tmp/video_test_output.json', 'r') as f:
    data = json.load(f)

# I can't test regex on raw text because video_test_output.json doesn't contain raw text.
# Let's extract raw text from 10 frames to see how Cancelado appears.
