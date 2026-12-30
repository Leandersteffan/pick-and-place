/** True while a key belongs to a text field, so it must not act on the drawing. A file button has no text. */
export function typing(target: EventTarget | null): boolean {
  const el = target as HTMLInputElement | null
  return !!el && ((el.tagName === 'INPUT' && el.type !== 'file') || el.tagName === 'TEXTAREA' || el.isContentEditable)
}
