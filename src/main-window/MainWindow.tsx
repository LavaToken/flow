const isMac = navigator.userAgent.includes("Mac");

/** Placeholder until Milestone 2 adds the expanded notes view. */
export function MainWindow() {
  const shortcut = isMac ? "⌘ ⇧ Space" : "Ctrl+Shift+Space";
  return (
    <main style={{ fontFamily: "system-ui, sans-serif", padding: 32 }}>
      <h1>flow</h1>
      <p>
        Press <kbd>{shortcut}</kbd> anywhere to capture a note.
      </p>
    </main>
  );
}
