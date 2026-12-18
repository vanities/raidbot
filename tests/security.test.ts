import { describe, expect, it } from "vitest";
import { sign, unsign, type Session } from "@/lib/auth";
import { verifyDiscord } from "@/lib/verify";

const toHex = (b: ArrayBuffer | Uint8Array) => Buffer.from(b instanceof Uint8Array ? b : new Uint8Array(b)).toString("hex");

describe("Discord signatures", () => {
  it("accepts Discord's signature and nothing else", async () => {
    const kp = (await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"])) as CryptoKeyPair;
    const pub = toHex(await crypto.subtle.exportKey("raw", kp.publicKey));
    const body = '{"type":1}';
    const sig = toHex(await crypto.subtle.sign("Ed25519", kp.privateKey, new TextEncoder().encode("123" + body)));
    expect(await verifyDiscord(pub, sig, "123", body)).toBe(true);
    expect(await verifyDiscord(pub, sig, "124", body)).toBe(false);          // replayed with another timestamp
    expect(await verifyDiscord(pub, sig, "123", body + " ")).toBe(false);    // body changed
    expect(await verifyDiscord(pub, null, "123", body)).toBe(false);
    expect(await verifyDiscord(pub, "zz", "123", body)).toBe(false);
    expect(await verifyDiscord("", sig, "123", body)).toBe(false);           // key not set up yet
  });
});

describe("login cookie", () => {
  const s: Session = { uid: "1", name: "a", avatar: null, guilds: [{ id: "9", name: "g", icon: null }], exp: 2000 };
  it("round-trips, and rejects tampering, another secret and expiry", async () => {
    const c = await sign(s, "secret");
    expect(await unsign(c, "secret", 1000)).toEqual(s);
    expect(await unsign(c, "other", 1000)).toBeNull();
    expect(await unsign(c, "secret", 2000)).toBeNull();
    const [body, mac] = c.split(".");
    const forged = Buffer.from(JSON.stringify({ ...s, guilds: [{ id: "666", name: "x", icon: null }] })).toString("base64url");
    expect(await unsign(`${forged}.${mac}`, "secret", 1000)).toBeNull();
    expect(await unsign(`${body}.`, "secret", 1000)).toBeNull();
    expect(await unsign(undefined, "secret", 1000)).toBeNull();
    expect(await unsign(c, "", 1000)).toBeNull();
  });
});
