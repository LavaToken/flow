import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { NotificationStatus } from "../notifications/status";
import { NotificationSettings } from "./NotificationSettings";

function setup(initial: NotificationStatus, after: NotificationStatus = initial) {
  let current = initial;
  const props = {
    status: vi.fn(async () => current),
    request: vi.fn(async () => {
      current = after;
      return current;
    }),
    openSettings: vi.fn(async () => {}),
    sendTest: vi.fn(async () => {}),
  };
  render(<NotificationSettings {...props} />);
  return { props, set: (s: NotificationStatus) => (current = s) };
}

describe("NotificationSettings", () => {
  it("asks for permission when not set up, then shows banners on", async () => {
    const user = userEvent.setup();
    const { props } = setup(
      { permission: "not_determined", style: "unknown" },
      { permission: "granted", style: "banner" },
    );
    await user.click(await screen.findByRole("button", { name: "Turn on" }));
    expect(props.request).toHaveBeenCalledOnce();
    expect(await screen.findByText("On")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Turn on" })).toBeNull();
  });

  it("opens System Settings when off, and rereads when the window gets focus back", async () => {
    const user = userEvent.setup();
    const { props, set } = setup({ permission: "denied", style: "none" });
    expect(await screen.findByText("Off")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Open System Settings" }));
    expect(props.openSettings).toHaveBeenCalledOnce();
    set({ permission: "granted", style: "alert" });
    act(() => {
      window.dispatchEvent(new Event("focus"));
    });
    expect(await screen.findByText("On, as alerts")).toBeInTheDocument();
  });

  it("sends a test when notifications can show", async () => {
    const user = userEvent.setup();
    const { props } = setup({ permission: "granted", style: "banner" });
    await user.click(await screen.findByRole("button", { name: "Send a test" }));
    expect(props.sendTest).toHaveBeenCalledOnce();
    await waitFor(() => expect(screen.getByRole("button", { name: "Sent" })).toBeInTheDocument());
  });
});
