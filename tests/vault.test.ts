import { describe, expect, it } from "vitest";
import { Vault, VaultError } from "../core/security/vault";

const SECRET = "correct horse battery staple 7";

async function freshVault(): Promise<Vault> {
  const v = new Vault();
  await v.wipe();
  return v;
}

describe("vault lifecycle", () => {
  it("create → encrypt/decrypt roundtrip", async () => {
    const v = await freshVault();
    await v.create(SECRET);
    expect(v.isUnlocked).toBe(true);

    await v.setRecord("calendar", "{\"day\":\"mon\"}");
    expect(await v.getRecord("calendar")).toBe("{\"day\":\"mon\"}");
  });

  it("locks and rejects reads while locked", async () => {
    const v = await freshVault();
    await v.create(SECRET);
    await v.setRecord("k", "v");
    await v.lock();
    expect(v.isUnlocked).toBe(false);
    await expect(v.getRecord("k")).rejects.toBeInstanceOf(VaultError);
  });

  it("can be unlocked again with the recovery secret (wrap-IV regression)", async () => {
    const v = await freshVault();
    await v.create(SECRET);
    await v.setRecord("note", "secret note");
    await v.lock();

    // simulate a page reload: a brand-new instance reads the wrapped key
    const v2 = new Vault();
    await v2.unlockWithSecret(SECRET);
    expect(v2.isUnlocked).toBe(true);
    expect(await v2.getRecord("note")).toBe("secret note");
  });

  it("rejects a wrong recovery secret", async () => {
    const v = await freshVault();
    await v.create(SECRET);
    await v.lock();
    const v2 = new Vault();
    await expect(v2.unlockWithSecret("wrong secret 123")).rejects.toMatchObject({
      code: "bad_secret",
    });
  });

  it("refuses to re-initialize an existing vault (data-loss guard)", async () => {
    const v = await freshVault();
    await v.create(SECRET);
    await expect(v.create(SECRET)).rejects.toMatchObject({
      code: "already_initialized",
    });
  });

  it("binds records to their key via AAD (swap-attack guard)", async () => {
    const v = await freshVault();
    await v.create(SECRET);
    await v.setRecord("a", "secret-a");
    await v.setRecord("b", "secret-b");

    // an attacker who can write IndexedDB swaps record A's ciphertext under key B
    const blobA = (await v.store.get("data", "a")) as { blob: { iv: Uint8Array; ciphertext: Uint8Array } };
    await v.store.put("data", "b", { blob: blobA.blob });

    await expect(v.getRecord("b")).rejects.toMatchObject({ code: "bad_secret" });
  });

  it("wipe clears all records", async () => {
    const v = await freshVault();
    await v.create(SECRET);
    await v.setRecord("a", "1");
    await v.wipe();
    expect(v.isUnlocked).toBe(false);
    expect(await v.isInitialized).toBe(false);
  });
});