/** A refusal the caller can act on. The routes turn it into an HTTP answer with the same code. */
export class StoreError extends Error {
  constructor(
    readonly code:
      | "not_found"
      | "invalid"
      | "stopped"
      | "replaced"
      | "already_replaced"
      | "not_stopped",
    message: string,
  ) {
    super(message);
  }
}
