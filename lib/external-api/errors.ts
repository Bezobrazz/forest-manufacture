export class ExternalApiRequestError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ExternalApiRequestError";
  }
}
