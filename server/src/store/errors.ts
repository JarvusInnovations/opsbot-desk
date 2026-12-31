/** A refusal the caller can act on. The routes turn it into an HTTP answer with the same code. */
export class StoreError extends Error {
  constructor(
    readonly code:
      | "not_found"
      | "invalid"
      | "answers_required"
      | "stopped"
      | "replaced"
      | "already_replaced"
      | "not_stopped",
    message: string,
    /** For `replaced`: the message to answer now. */
    readonly newest?: string,
  ) {
    super(message);
  }
}
