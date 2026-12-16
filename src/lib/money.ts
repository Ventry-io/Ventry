/** Money is stored and computed in integer cents. Euros appear only in form input and on screen. */
export const eurosToCents = (euros: number) => Math.round(euros * 100);

export const centsToEuros = (cents: number) => cents / 100;

/** Stripe's limit for one charge. It also keeps cent amounts inside the 32-bit integer columns. */
export const MAX_PRICE_CENTS = 99_999_999;
export const MAX_PRICE_EUROS = MAX_PRICE_CENTS / 100;
