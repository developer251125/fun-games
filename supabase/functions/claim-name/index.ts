import { handleClaimRequest } from "../_shared/handlers.mjs";
import { createLiveDeps } from "../_shared/live_deps.mjs";

Deno.serve((request) => handleClaimRequest(request, createLiveDeps({ env: Deno.env })));
