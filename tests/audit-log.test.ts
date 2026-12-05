import { beforeAll, describe, expect, it } from "vitest";
import { audit, auditSettled, flushPendingAudit, readAuditLog } from "../core/security/audit-log";
import { vault } from "../core/security/vault";

const SECRET = "correct horse battery staple 7";

beforeAll(async () => {
  await vault.wipe();
  await vault.create(SECRET);
  await vault.lock();
});

describe("audit log", () => {
  it("pre-unlock events are flushed into the vault log on unlock (flush regression)", async () => {
    audit("boot", "pre-unlock-event", { ok: true });
    audit("boot", "another-boot-event", { severity: "warn", ok: false });

    await vault.unlockWithSecret(SECRET);
    await flushPendingAudit();

    const entries = await readAuditLog();
    expect(entries.some((e) => e.action === "pre-unlock-event")).toBe(true);
    expect(entries.some((e) => e.action === "another-boot-event")).toBe(true);
  });

  it("events after unlock are persisted and readable", async () => {
    audit("gesture", "fist", { ok: true });
    await auditSettled();
    const entries = await readAuditLog();
    expect(entries.at(-1)?.action).toBe("fist");
  });
});