/**
 * Normalizer — converts any parser output to unified transaction schema.
 * 
 * Unified schema:
 * {
 *   source: "banesco_csv" | "binance_csv" | "mercantil_xlsx" | ...,
 *   bank: "banesco" | "binance" | "mercantil" | ...,
 *   date: "YYYY-MM-DD",
 *   reference: "...",
 *   description: "...",
 *   direction: "debit" | "credit",
 *   amount_ves: 1234.56,
 *   // Optional fields (present depending on source)
 *   order_number: "...",      // Binance only
 *   order_type: "buy" | "sell", // Binance only
 *   usdt_amount: 23.16,      // Binance only
 *   unit_price: 630.21,      // Binance only
 *   commission_usdt: 0.05,   // Binance only
 *   commission_ves: 2.00,    // Banesco only
 *   counterparty: "...",     // Binance only
 *   created_at: "...",       // Binance only (ISO 8601)
 *   tx_type: "...",          // Bank parsers
 * }
 */

function normalize(records) {
  return records.map(r => {
    // Base fields every record has
    const normalized = {
      source: r.source,
      bank: r.bank || null,
      date: r.date || null,
      reference: r.reference || r.order_number || null,
      description: r.description || null,
      direction: r.direction || null,
      amount_ves: r.amount_ves || r.fiat_amount || null,
    };

    // Binance-specific
    if (r.source && r.source.startsWith('binance')) {
      normalized.order_number = r.order_number;
      normalized.order_type = r.order_type;
      normalized.usdt_amount = r.usdt_amount;
      normalized.unit_price = r.unit_price;
      normalized.commission_usdt = r.commission_usdt;
      normalized.counterparty = r.counterparty;
      normalized.created_at = r.created_at;
      normalized.status = r.status;
    }

    // Bank-specific
    if (r.tx_type) normalized.tx_type = r.tx_type;
    if (r.commission_ves) normalized.commission_ves = r.commission_ves;
    if (r.total_debit_ves) normalized.total_debit_ves = r.total_debit_ves;
    if (r.tipo) normalized.tipo = r.tipo;

    return normalized;
  });
}

module.exports = { normalize };
