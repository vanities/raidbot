// Discord signs every interaction it sends us; anything without a valid Ed25519 signature is rejected.
const hex = (s: string) => {
  if (!/^[0-9a-f]*$/i.test(s) || s.length % 2) return null;
  const out = new Uint8Array(s.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(s.slice(i * 2, i * 2 + 2), 16);
  return out;
};

const keys = new Map<string, Promise<CryptoKey>>();

export async function verifyDiscord(publicKey: string, signature: string | null, timestamp: string | null, body: string) {
  if (!signature || !timestamp) return false;
  const sig = hex(signature);
  const pub = hex(publicKey);
  if (!sig || sig.length !== 64 || !pub || pub.length !== 32) return false;
  let key = keys.get(publicKey);
  if (!key) {
    key = crypto.subtle.importKey("raw", pub, { name: "Ed25519" }, false, ["verify"]);
    keys.set(publicKey, key);
  }
  try {
    return await crypto.subtle.verify("Ed25519", await key, sig, new TextEncoder().encode(timestamp + body));
  } catch {
    return false;
  }
}
