// Serve the protected temporary collector through the Pages Functions runtime.
import apiHandler from "../../worker/index.js";

export async function onRequest(context) {
  return apiHandler.fetch(context.request, context.env);
}
