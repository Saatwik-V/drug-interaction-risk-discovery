/**
 * Safe text for an error caught in the browser.
 *
 * `catch (err)` gives an `unknown` value, so the old `err: any` plus `err.message` was unchecked.
 * This returns the message when there is one and `undefined` otherwise, so callers keep writing
 * `errorMessage(err) || 'a friendly fallback'` exactly as before.
 */
export function errorMessage(err: unknown): string | undefined {
  if (err instanceof Error) return err.message;
  if (typeof err === 'object' && err !== null && 'message' in err) {
    const message = (err as { message: unknown }).message;
    return typeof message === 'string' ? message : undefined;
  }
  return undefined;
}
