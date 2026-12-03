// Route all /api/* requests through the shared API handler.
// The handler runs as a Pages Function and receives D1/Secrets from Pages bindings.
import apiHandler from "../../worker/index.js";

export async function onRequest(context) {
  return apiHandler.fetch(context.request, context.env);
}
