import { timingSafeEqual } from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { AuthMode } from "./config.ts";
import type { Probes } from "./separation.ts";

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
    /**
     * A GET that answers with something a browser may open as a page of its own, wherever the tap
     * came from. Only for an answer that can run nothing and that changes nothing.
     */
    opens?: boolean;
    /**
     * A view: a file the bot made, which may hold a script and has no origin of its own. What it
     * loads for itself comes as another site's request with the origin `null`. See routes/views.ts.
     */
    view?: boolean;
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

/** Who the person is in development mode. */
export const LOCAL_PERSON = "local";

/** The one person this Desk is for, for what is done to what is theirs and not by them. */
export const thePerson = (mode: AuthMode): string =>
  mode.kind === "proxy" ? mode.allowed : LOCAL_PERSON;

const SAFE = new Set(["GET", "HEAD", "OPTIONS"]);
const FORWARDED = ["x-forwarded-for", "x-forwarded-host", "forwarded"];
const LOCAL_HOST = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i;

type Refusal = { status: 401 | 403; error: string; message: string };
const refuse = (status: 401 | 403, error: string, message: string): Refusal => ({
  status,
  error,
  message,
});

/** Whether a host, as a browser names it, is one this Desk is served at. */
const isOurs = (host: string, mode: AuthMode): boolean =>
  mode.kind === "dev" ? LOCAL_HOST.test(host) : mode.hosts.includes(host.toLowerCase());

/**
 * Why a request that carries the person's identity is still not the person's doing. The network
 * signs in the browser and not the page, so any site open in it could ask.
 */
function foreign(request: FastifyRequest, mode: AuthMode): Refusal | null {
  if (!isOurs(one(request, "host") ?? "", mode)) {
    return refuse(
      403,
      "wrong_host",
      "The Desk is not served at this address. DESK_ALLOWED_HOSTS names the ones it is.",
    );
  }
  const { "sec-fetch-site": site, "sec-fetch-mode": how, "sec-fetch-dest": into } = request.headers;
  const view =
    request.routeOptions.config.view === true &&
    (request.method === "GET" || request.method === "HEAD");
  // A browser says where a request started. Opening the page or an attachment in a tab is fine from
  // anywhere: the site that led there cannot read it. Android hands a tap from one window to another
  // without saying who asked, so the person's own tap can arrive as another site's.
  const opensPage =
    request.method === "GET" &&
    how === "navigate" &&
    into === "document" &&
    (request.routeOptions.url?.startsWith("/api/") === false ||
      request.routeOptions.config.opens === true);
  if (site !== undefined && site !== "same-origin" && site !== "none" && !opensPage && !view) {
    return refuse(403, "other_site", "Another site may not use this Desk.");
  }
  // Reads too: a browser that leaves out where a request started still names the origin of a script.
  const { origin } = request.headers;
  const ours = origin === undefined || (URL.canParse(origin) && isOurs(new URL(origin).host, mode));
  if (!ours && !(view && origin === "null")) {
    return refuse(403, "other_site", "Another site may not use this Desk.");
  }
  if (SAFE.has(request.method)) return null;
  return request.headers[APP_HEADER]
    ? null
    : refuse(403, "app_header_required", `A change needs the ${APP_HEADER} header.`);
}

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
    if (throughProxy) {
      return refuse(403, "local_only", "Development mode answers this machine only.");
    }
    return { kind: "person", id: LOCAL_PERSON, name: "Local developer" };
  }

  const id = one(request, mode.identityHeader)?.toLowerCase();
  if (!id) return refuse(401, "no_identity", "This Desk is reached over its private network.");
  if (id !== mode.allowed) return refuse(403, "not_allowed", "This Desk is for someone else.");
  return { kind: "person", id, name: decodeName(one(request, mode.nameHeader) ?? id) };
}

/** Requests that came in at the door kept for the bot, where nobody is ever the person. */
const botsDoor = new WeakSet<object>();
export const markBotsDoor = (raw: object): void => void botsDoor.add(raw);

function check(request: FastifyRequest, mode: AuthMode, botToken: () => string): Refusal | null {
  if (botsDoor.has(request.raw) && request.headers.authorization === undefined) {
    return refuse(401, "bot_only", "This door is for the bot's credential only.");
  }
  const who = identify(request, mode, botToken);
  if ("status" in who) return who;
  request.principal = who;
  const refusal = who.kind === "person" ? foreign(request, mode) : null;
  if (refusal) return refusal;
  if (request.is404) return null;
  const access = request.routeOptions.config.access;
  if (access === "both" || access === who.kind) return null;
  return refuse(403, "forbidden", "This is not open to you.");
}

export function registerGateway(
  app: FastifyInstance,
  options: { mode: AuthMode; botToken: () => string; probes: Probes },
): void {
  app.decorateRequest("principal");
  app.decorate(
    "stillAllowed",
    (request: FastifyRequest) => check(request, options.mode, options.botToken) === null,
  );
  // Callback style on purpose: only done() lets the request go on, so a refusal cannot fall
  // through to the handler.
  app.addHook("onRequest", (request: FastifyRequest, reply: FastifyReply, done) => {
    const { mode, probes } = options;
    // At the bot's door it would say nothing about who the person's lets in.
    const atPersons = !botsDoor.has(request.raw);
    if (atPersons && mode.kind === "proxy" && probes.arrived(request, mode.identityHeader)) {
      reply.code(204).send();
      return;
    }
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
