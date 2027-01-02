import type { FastifyPluginAsync } from "fastify";
import { personId } from "../auth.ts";
import type { MergeAsked } from "../merges.ts";
import { StoreError } from "../store/errors.ts";
import { id, lookBody, mergeBody } from "./schemas.ts";

const byId = { type: "object", required: ["id"], properties: { id } } as const;

/** What the person does with a pull request or an issue that a message names. None of it is the bot's. */
export const referenceRoutes: FastifyPluginAsync = async (app) => {
  const { store, references, merges } = app;
  const person = { access: "person" } as const;
  const found = <T>(one: T | null): T => {
    if (!one) throw new StoreError("not_found", "There is no such reference.");
    return one;
  };

  /** All that is known of it. GitHub is asked when that is not fresh. */
  app.get<{ Params: { id: string } }>(
    "/references/:id",
    { config: person, schema: { params: byId } },
    async (request) => found(await references.detail(request.params.id)),
  );

  /** What the person saw of it on its own card. As with a step, it decides what they can merge there. */
  app.put<{ Params: { id: string }; Body: { sha: string; base: string; again?: boolean } }>(
    "/references/:id/look",
    { config: person, schema: { params: byId, body: lookBody } },
    async (request) => {
      const { sha: head, base, again = false } = request.body;
      const looked = { head, base };
      return found(store.references.look(request.params.id, personId(request), looked, again));
    },
  );

  /** The same merge as on a step (routes/steps.ts), with the same checks. It answers nothing. */
  app.post<{ Params: { id: string }; Body: MergeAsked }>(
    "/references/:id/merge",
    { config: person, schema: { params: byId, body: mergeBody } },
    (request) => merges.mergeNamed(request.params.id, personId(request), request.body),
  );
};
