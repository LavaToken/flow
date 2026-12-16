import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { DataSettings, type DataSettingsProps } from "./DataSettings";

function setup(overrides: Partial<DataSettingsProps> = {}) {
  const props: DataSettingsProps = {
    exportNotes: vi.fn(
      async (format: "json" | "csv") => `/Users/me/Downloads/flow-notes.${format}`,
    ),
    backupNow: vi.fn(async () => "/data/backups/flow-2026-12-16-113005.json"),
    backupInfo: vi.fn(async () => ({ count: 2, latest: "flow-2026-12-16.json" })),
    openBackups: vi.fn(async () => {}),
    importText: vi.fn(async () => ({ added: 3, skipped: 1 })),
    reveal: vi.fn(async () => {}),
    ...overrides,
  };
  render(<DataSettings {...props} />);
  return props;
}

describe("DataSettings", () => {
  it("exports to Downloads and shows the file", async () => {
    const user = userEvent.setup();
    const props = setup();
    await user.click(screen.getByRole("button", { name: "CSV" }));
    expect(props.exportNotes).toHaveBeenCalledWith("csv");
    expect(await screen.findByRole("status")).toHaveTextContent(
      "Saved flow-notes.csv to Downloads.",
    );
    await user.click(screen.getByRole("button", { name: "Show in Finder" }));
    expect(props.reveal).toHaveBeenCalledWith("/Users/me/Downloads/flow-notes.csv");
  });

  it("backs up now and counts the backups", async () => {
    const user = userEvent.setup();
    const props = setup();
    expect(await screen.findByText(/2 backups/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Back up now" }));
    expect(props.backupNow).toHaveBeenCalled();
    expect(await screen.findByRole("status")).toHaveTextContent("Backed up.");
    await user.click(screen.getByRole("button", { name: "Show" }));
    expect(props.openBackups).toHaveBeenCalled();
  });

  it("imports a chosen file and says what it added", async () => {
    const user = userEvent.setup();
    const props = setup();
    const file = new File(['{"app":"flow"}'], "backup.json", { type: "application/json" });
    await user.upload(screen.getByLabelText("Import file"), file);
    expect(props.importText).toHaveBeenCalledWith('{"app":"flow"}');
    expect(await screen.findByRole("status")).toHaveTextContent(
      "Added 3 notes. Skipped 1 note you already have.",
    );
  });

  it("shows why an import failed", async () => {
    const user = userEvent.setup();
    setup({ importText: vi.fn(() => Promise.reject(new Error("That file isn't a flow export."))) });
    await user.upload(
      screen.getByLabelText("Import file"),
      new File(["x"], "x.json", { type: "application/json" }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent("That file isn't a flow export.");
  });
});
