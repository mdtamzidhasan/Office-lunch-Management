import { ApiError } from './api';

/** A message safe to show a person for any failure. */
export function describeError(e: unknown): string {
  if (e instanceof ApiError) {
    if (e.code === 'too_many_requests') {
      const wait = e.retryAfter ? ` Please wait about ${e.retryAfter} seconds and try again.` : ' Please wait a moment and try again.';
      return `Too many attempts.${wait}`;
    }
    if (e.code === 'forbidden') return 'You are not allowed to do that.';
    if (e.status >= 500) return 'The server had a problem. Please try again in a moment.';
    return e.message;
  }
  return 'Something went wrong. Please try again.';
}
