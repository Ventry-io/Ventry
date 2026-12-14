/** Money is stored and computed in integer cents. Euros appear only in form input and on screen. */
export const eurosToCents = (euros: number) => Math.round(euros * 100);

export const centsToEuros = (cents: number) => cents / 100;
