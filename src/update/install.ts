export interface AvailableUpdate {
  downloadAndInstall: () => Promise<void>;
}

/**
 * Downloads a published update when one exists. The new version starts the next
 * time the app launches; this does not restart a running app.
 * Returns true when an update was installed.
 */
export async function installAvailableUpdate(
  check: () => Promise<AvailableUpdate | null>,
): Promise<boolean> {
  const update = await check();
  if (!update) return false;
  await update.downloadAndInstall();
  return true;
}

/** Checks once, in the background. A failure is logged and never thrown. */
export function watchForUpdates(
  check: () => Promise<AvailableUpdate | null>,
  log: (message: string) => void = (message) => console.warn(`flow update: ${message}`),
): void {
  void installAvailableUpdate(check).catch((err: unknown) => {
    log(err instanceof Error ? err.message : String(err));
  });
}
