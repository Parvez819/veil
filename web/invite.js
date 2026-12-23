// Invite codes: 9 characters from an alphabet without look-alikes (no 0, 1, I or O), about 3 x 10^13
// combinations, so they can't be guessed one by one.
const ABC = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ"; // exactly 32, so a random byte maps evenly
export const newInvite = () => Array.from(crypto.getRandomValues(new Uint8Array(9)), b => ABC[b & 31]).join("");
export function readInvite(text) {
  const c = String(text ?? "").toUpperCase().replace(/[\s-]/g, "");
  return /^[2-9A-HJ-NP-Z]{9}$/.test(c) ? c : null;
}
export const showInvite = c => c.replace(/(...)(?=.)/g, "$1 ");
