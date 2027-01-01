import { describe, expect, it } from "vitest";
import { OrganizerStorage } from "./storage";

describe("Organizer IndexedDB durability", () => {
  it("persists large notes across reopening without consuming localStorage backup quota", async () => {
    const name = `organizer-large-${crypto.randomUUID()}`, key = "segodnya_organizer_v1:guest";
    let storage = await OrganizerStorage.open(name);
    const value = JSON.stringify({ text: "Большая заметка\n".repeat(100000) });
    storage.setItem(key, value); await storage.flush(); await storage.close();
    storage = await OrganizerStorage.open(name); expect(storage.getItem(key)).toBe(value); await storage.close();
  });
  it("migrates original records once and does not replace newer IndexedDB data with stale localStorage", async () => {
    const name = `organizer-migrate-${crypto.randomUUID()}`, key = "segodnya_organizer_v1:account:test";
    localStorage.setItem(key, "original");
    let storage = await OrganizerStorage.open(name); expect(storage.getItem(key)).toBe("original");
    storage.setItem(key, "newer"); await storage.close();
    storage = await OrganizerStorage.open(name); expect(storage.getItem(key)).toBe("newer"); expect(localStorage.getItem(key)).toBe("original"); await storage.close(); localStorage.removeItem(key);
  });
});
