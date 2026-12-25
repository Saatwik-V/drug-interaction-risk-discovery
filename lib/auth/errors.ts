/** Error thrown when a request is not authenticated (401) or not allowed (403). Messages are safe to show. */
export class AuthError extends Error {
  statusCode: number;
  constructor(message: string, statusCode = 401) {
    super(message);
    this.name = 'AuthError';
    this.statusCode = statusCode;
  }
}
