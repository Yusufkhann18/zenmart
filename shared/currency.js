export const CATALOG_CURRENCY = 'KRW';
export const USD_TO_KRW = 1318;

const won = new Intl.NumberFormat('en-US', { style: 'currency', currency: CATALOG_CURRENCY });
const dollars = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });

export function money(amount, currency = CATALOG_CURRENCY) {
  return (currency === 'USD' ? dollars : won).format(amount);
}

export function usdCentsToWon(cents) {
  return Math.round(cents * USD_TO_KRW / 100);
}

export const FREE_SHIPPING_THRESHOLD = usdCentsToWon(10_000);
const SHIPPING_FEE = usdCentsToWon(500);

export function shippingFor(subtotal) {
  return subtotal < FREE_SHIPPING_THRESHOLD ? SHIPPING_FEE : 0;
}
