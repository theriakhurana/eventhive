export default class ApiError extends Error {
  /**
   * @param {number} statusCode HTTP status
   * @param {string} message    human-readable reason
   * @param {object} [extra]    extra JSON fields merged into the error response (e.g. { code })
   */
  constructor(statusCode, message, extra = {}) {
    super(message);
    this.statusCode = statusCode;
    this.extra = extra;
  }
}
