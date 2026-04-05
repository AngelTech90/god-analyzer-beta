const fs = require('fs');
const { JSDOM } = require('jsdom');
const html = fs.readFileSync('tmp/mercantil_dump.html', 'utf8');
const dom = new JSDOM(html);
const tr = dom.window.document.querySelector('tbody tr');
if (tr) {
  console.log(tr.outerHTML.substring(0, 1500));
} else {
  console.log("No tbody tr found");
}
