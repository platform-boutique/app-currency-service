/**
 * The stack trace of an error as a string for the log line. No imports: fatal.ts must work when other modules fail
 * to load.
 */

/** One line has to stay below the 16 KiB at which container runtimes split it. */
export const MAX_STACK_CHARS = 8000;

/** The stack trace of an error as one string (the beginning is kept), or undefined. */
export function stackOf(error: unknown): string | undefined {
  if (!(error instanceof Error) || !error.stack) return undefined;
  return error.stack.slice(0, MAX_STACK_CHARS);
}
