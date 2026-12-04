import { handleRecoverRequest } from "../_shared/handlers.mjs";
import { createLiveDeps } from "../_shared/live_deps.mjs";

Deno.serve((request) => handleRecoverRequest(request, createLiveDeps({ env: Deno.env })));
