/** Random IDs and hashes. All randomness comes from the Web Crypto API. */

/** `bytes` random bytes, base64url without padding. 16 bytes gives 22 characters. */
export function randomToken(bytes = 16): string {
  return Buffer.from(crypto.getRandomValues(new Uint8Array(bytes))).toString("base64url");
}

/** Hex SHA-256 of a string. Sessions store only this, never the token. */
export function sha256Hex(value: string): string {
  return new Bun.CryptoHasher("sha256").update(value).digest("hex");
}

/** Group IDs and Lecturer Link tokens: 16 random bytes, base64url (22 characters). */
export const GROUP_ID_PATTERN = /^[A-Za-z0-9_-]{22}$/;
