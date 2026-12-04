export class HttpError extends Error {
  /** `extra` is merged into the problem body (for example `retryAfter`). */
  constructor(public status: number, public code: string, title?: string, public extra: Record<string, unknown> = {}) {
    super(title ?? code);
  }
}
