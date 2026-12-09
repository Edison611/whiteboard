// Random element ids. crypto.randomUUID() only exists in secure contexts, and
// codeshare links may be plain http on a LAN, so use getRandomValues instead.

const ALPHABET = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";

/** 16 base-62 characters (~95 bits). */
export function newId(): string {
  const bytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(bytes);
  let id = "";
  for (let i = 0; i < bytes.length; i++) id += ALPHABET[bytes[i] % 62];
  return id;
}
