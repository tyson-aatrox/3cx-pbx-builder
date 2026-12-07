export function randomBytes(length, cryptoSource = globalThis.crypto) {
  const bytes = new Uint8Array(length);
  if (cryptoSource?.getRandomValues) return cryptoSource.getRandomValues(bytes);
  for (let i = 0; i < length; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  return bytes;
}

export function makeId(cryptoSource = globalThis.crypto) {
  if (cryptoSource?.randomUUID) return cryptoSource.randomUUID();
  const suffix = Array.from(randomBytes(12, cryptoSource), byte => byte.toString(16).padStart(2, "0")).join("");
  return `local-${Date.now().toString(36)}-${suffix}`;
}

export function makeCredential(cryptoSource = globalThis.crypto) {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";
  return Array.from(randomBytes(18, cryptoSource), byte => chars[byte % chars.length]).join("");
}
