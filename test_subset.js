const fs = require('fs');
const path = require('path');
const receiptsDir = path.join(__dirname, 'data', 'receipts');
const files = fs.readdirSync(receiptsDir).filter(f => f.endsWith('.png')).slice(0, 5);
console.log(files);
