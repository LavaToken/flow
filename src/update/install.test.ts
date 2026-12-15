import { describe, expect, it, vi } from "vitest";
import { installAvailableUpdate, watchForUpdates } from "./install";

describe("installAvailableUpdate", () => {
  it("does nothing when the app is current", async () => {
    const check = vi.fn<() => Promise<null>>(async () => null);
    expect(await installAvailableUpdate(check)).toBe(false);
    expect(check).toHaveBeenCalledOnce();
  });

  it("downloads an update and leaves the running app in place", async () => {
    const downloadAndInstall = vi.fn(async () => {});
    expect(await installAvailableUpdate(async () => ({ downloadAndInstall }))).toBe(true);
    expect(downloadAndInstall).toHaveBeenCalledOnce();
  });
});

describe("watchForUpdates", () => {
  it("logs a failed check and does not throw", async () => {
    const log = vi.fn();
    watchForUpdates(async () => {
      throw new Error("offline");
    }, log);
    await vi.waitFor(() => expect(log).toHaveBeenCalledWith("offline"));
  });
});
