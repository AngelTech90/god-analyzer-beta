const html = `
<tr aria-rowindex="2" role="row" data-row-key="13842184696290312192" class="bn-web-table-row bn-web-table-row-level-0">
  <td aria-colindex="1" role="cell" class="bn-web-table-cell">...</td>
  <td aria-colindex="2" role="cell" class="bn-web-table-cell"><div class="css-1kj0ifu"><div data-bn-type="text" class="css-1wlon5v">645.900</div><div data-bn-type="text" class="css-1cjl26j">VES</div></div></td>
  <td aria-colindex="3" role="cell" class="bn-web-table-cell"><div class="bn-flex flex-col"><div data-bn-type="text" class="css-1f978ju">4,265.00 USDT</div></div></td>
  <td aria-colindex="4" role="cell" class="bn-web-table-cell">...Mercantil...</td>
  <td aria-colindex="5" role="cell" class="bn-web-table-cell" style="text-align: right;"><button data-bn-type="button" id="C2CofferBuy__btn" type="button" class=" css-b0oiay">Buy USDT</button></td>
</tr>`;

const adIdMatch = html.match(/data-row-key="(\d+)"/);
const priceMatch = html.match(/class="css-1wlon5v">([\d.,]+)<\/div>/);
const usdtMatch = html.match(/class="css-1f978ju">([\d.,]+)\s*USDT<\/div>/);

console.log("=== EXTRACCIÓN DIRECTA (SIN HACER CLICK) ===");
console.log("Ad ID (El eslabón perdido):", adIdMatch ? adIdMatch[1] : "No encontrado");
console.log("Precio del Anuncio:", priceMatch ? priceMatch[1] : "No encontrado", "VES");
console.log("Liquidez Disponible:", usdtMatch ? usdtMatch[1] : "No encontrado", "USDT");
