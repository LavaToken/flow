// @vitest-environment node
import { describe, expect, it } from "vitest";
import { describeNotificationStatus } from "./status";

describe("describeNotificationStatus", () => {
  it("is on with banners", () => {
    expect(describeNotificationStatus({ permission: "granted", style: "banner" })).toMatchObject({
      label: "On",
      action: null,
      canTest: true,
    });
  });

  it("offers System Settings for alerts, no banners, or denied", () => {
    expect(describeNotificationStatus({ permission: "granted", style: "alert" }).action).toBe(
      "open-settings",
    );
    expect(describeNotificationStatus({ permission: "granted", style: "none" }).action).toBe(
      "open-settings",
    );
    expect(describeNotificationStatus({ permission: "denied", style: "none" })).toMatchObject({
      label: "Off",
      action: "open-settings",
      canTest: false,
    });
  });

  it("asks when not set up, and needs nothing when unsupported", () => {
    expect(
      describeNotificationStatus({ permission: "not_determined", style: "unknown" }).action,
    ).toBe("request");
    expect(
      describeNotificationStatus({ permission: "unsupported", style: "unknown" }),
    ).toMatchObject({ action: null, canTest: true });
  });
});
