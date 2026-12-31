/**
 * Whether a key press belongs to an input method (Japanese, Chinese, …) that is
 * still composing. WebKit sends the Enter that accepts a word after composition
 * ended, marked only by keyCode 229.
 */
export function isComposing(event: { nativeEvent: KeyboardEvent }): boolean {
  // eslint-disable-next-line @typescript-eslint/no-deprecated -- nothing else tells them apart
  return event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229;
}
