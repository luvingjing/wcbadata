// Route only temporary collector API requests through the shared authenticated handler.
import apiHandler from "../../../../worker/index.js";

export async function onRequest(context) {
  return apiHandler.fetch(context.request, context.env);
}
