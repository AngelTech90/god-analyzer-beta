const fs = require('fs');
const expDir = './data/expedientes/T_';
const file = fs.readdirSync(expDir).find(f => f.endsWith('.json'));
const exp = JSON.parse(fs.readFileSync(expDir + '/' + file, 'utf8'));

const buys = exp.orders.filter(o => o.order_type === 'Comprar');
console.log("Total compras:", buys.length);

let total = 0;
let valid = 0;
for (const b of buys) {
    if (b.usdt_amount > 0) {
        total += b.usdt_amount;
        valid++;
    }
}
console.log(`Valid compras con monto: ${valid}`);
console.log(`Total USDT en compras: ${total}`);

