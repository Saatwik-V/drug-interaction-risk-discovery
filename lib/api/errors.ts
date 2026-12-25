/** An error whose message is safe to show to the client, with the HTTP status to use. */
export class ApiError extends Error {
  constructor(message: string, public readonly status = 400) {
    super(message);
    this.name = 'ApiError';
  }
}
