import { timingSafeEqual } from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { AuthMode } from "./config.ts";

/*
 * Who is let in. One hook covers every request, static files included, and there is no anonymous
 * route: the identity comes with each request from the private network's proxy.
 */

export type Principal = { kind: "person"; id: string; name: string } | { kind: "bot" };

/** Who may use a route. A route that names nobody lets nobody in. */
export type Access = "person" | "bot" | "both";

declare module "fastify" {
  interface FastifyContextConfig {
    access?: Access;
  }
  interface FastifyRequest {
    principal: Principal;
  }
  interface FastifyInstance {
    /** The gateway's own check, made again for an answer that was held open. */
    stillAllowed: (request: FastifyRequest) => boolean;
  }
}

/** The header the app sends with every change, which a page of another site cannot. */
export const APP_HEADER = "x-desk";

const SAFE = new Set(["GET", "HEAD", "OPTIONS"]);
const FORWARDED = ["x-forwarded-for", "x-forwarded-host", "forwarded"];
const LOCAL_HOST = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i;

type Refusal = { status: 401 | 403; error: string; message: string };
const refuse = (status: 401 | 403, error: string, message: string): Refusal => ({
  status,
  error,
  message,
});

/** A header's value. A header sent twice is no identity at all. */
function one(request: FastifyRequest, name: string): string | null {
  const raw = request.raw.rawHeaders;
  const times = raw.filter((value, i) => i % 2 === 0 && value.toLowerCase() === name).length;
  const value = request.headers[name];
  return times === 1 && typeof value === "string" && value.trim() ? value.trim() : null;
}

/** Proxies send a name that is not plain ASCII as an RFC 2047 encoded word. */
function decodeName(value: string): string {
  return value.replace(/=\?utf-8\?([qb])\?([^?]*)\?=/gi, (_, how: string, text: string) => {
    if (how.toLowerCase() === "b") return Buffer.from(text, "base64").toString("utf8");
    const bytes = text
      .replaceAll("_", " ")
      .replace(/=([0-9a-f]{2})/gi, (_all, hex: string) =>
        String.fromCharCode(Number.parseInt(hex, 16)),
      );
    return Buffer.from(bytes, "latin1").toString("utf8");
  });
}

function sameToken(sent: string, token: string): boolean {
  const a = Buffer.from(sent);
  const b = Buffer.from(token);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function identify(
  request: FastifyRequest,
  mode: AuthMode,
  botToken: () => string,
): Principal | Refusal {
  const throughProxy =
    FORWARDED.some((name) => request.headers[name] !== undefined) ||
    (mode.kind === "proxy" && request.headers[mode.identityHeader] !== undefined);

  // A request that presents the bot's credential is the bot or nobody.
  const { authorization } = request.headers;
  if (authorization !== undefined) {
    if (throughProxy) {
      return refuse(401, "local_only", "The bot's credential works on this host only.");
    }
    const sent = /^Bearer (\S+)$/.exec(authorization)?.[1];
    return sent && sameToken(sent, botToken())
      ? { kind: "bot" }
      : refuse(401, "bad_credential", "That is not the credential in the data directory.");
  }

  if (mode.kind === "dev") {
    if (throughProxy || !LOCAL_HOST.test(request.headers.host ?? "")) {
      return refuse(403, "local_only", "Development mode answers this machine only.");
    }
    return { kind: "person", id: "local", name: "Local developer" };
  }

  const id = one(request, mode.identityHeader)?.toLowerCase();
  if (!id) return refuse(401, "no_identity", "This Desk is reached over its private network.");
  if (id !== mode.allowed) return refuse(403, "not_allowed", "This Desk is for someone else.");
  return { kind: "person", id, name: decodeName(one(request, mode.nameHeader) ?? id) };
}

function check(request: FastifyRequest, mode: AuthMode, botToken: () => string): Refusal | null {
  const who = identify(request, mode, botToken);
  if ("status" in who) return who;
  request.principal = who;
  if (who.kind === "person" && !SAFE.has(request.method) && !request.headers[APP_HEADER]) {
    return refuse(403, "app_header_required", `A change needs the ${APP_HEADER} header.`);
  }
  if (request.is404) return null;
  const access = request.routeOptions.config.access;
  if (access === "both" || access === who.kind) return null;
  return refuse(403, "forbidden", "This is not open to you.");
}

export function registerGateway(
  app: FastifyInstance,
  options: { mode: AuthMode; botToken: () => string },
): void {
  app.decorateRequest("principal");
  app.decorate(
    "stillAllowed",
    (request: FastifyRequest) => check(request, options.mode, options.botToken) === null,
  );
  // Callback style on purpose: only done() lets the request go on, so a refusal cannot fall
  // through to the handler.
  app.addHook("onRequest", (request: FastifyRequest, reply: FastifyReply, done) => {
    const refusal = check(request, options.mode, options.botToken);
    if (refusal) {
      const { status, error, message } = refusal;
      reply.code(status).send({ error, message });
      return;
    }
    done();
  });
}

/** The person a request is from. Only for routes with person access. */
export function personId(request: FastifyRequest): string {
  if (request.principal.kind !== "person") throw new Error("This route is for the person.");
  return request.principal.id;
}
