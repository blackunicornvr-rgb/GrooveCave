import { handle, json } from "../../_shared/lib.js";
import { MAX_TICKETS_PER_ORDER, upcomingEvents } from "../../_shared/tickets.js";

// GET /api/events?band=<slug> — próximos conciertos con entradas a la venta (de todas las bandas o de una).
export const onRequestGet = handle(async ({ request, env }) => {
  const slug = new URL(request.url).searchParams.get("band");
  return json({
    events: await upcomingEvents(env, { bandSlug: slug || undefined, limit: 200 }),
    checkout: Boolean(env.STRIPE_SECRET_KEY),
    maxPerOrder: MAX_TICKETS_PER_ORDER
  });
});
