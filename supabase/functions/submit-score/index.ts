import { handleSubmitRequest } from "../_shared/handlers.mjs";
import { createLiveDeps } from "../_shared/live_deps.mjs";

Deno.serve((request) => handleSubmitRequest(request, createLiveDeps({ env: Deno.env })));
