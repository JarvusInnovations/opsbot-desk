import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from "fastify";
import { isHtml, viewHeaders } from "../pages.ts";
import type { Blob } from "../store/store.ts";
import { sendFile } from "./files.ts";

/*
 * Views: HTML the bot made, shown as HTML. What is in one is not trusted, so it gets an origin of
 * its own and may load nothing but its own files. These routes serve files, change nothing, and are
 * outside /api, because the guard lets in what a view asks for here and nowhere else.
 */

const VIEW = { access: "both", view: true } as const;
const nothing = (reply: FastifyReply) =>
  reply
    .headers(viewHeaders("nothing.txt", "", ""))
    .header("cache-control", "no-store")
    .code(404)
    .send("There is nothing here.");

export const viewRoutes: FastifyPluginAsync = async (app) => {
  const { store, blobs } = app;

  const show = (
    request: FastifyRequest,
    reply: FastifyReply,
    { name, base, file }: { name: string; base: string; file: Pick<Blob, "blob" | "size"> },
  ) => {
    reply.headers(viewHeaders(name, request.headers.host ?? "", base));
    return sendFile(reply, blobs.path(file.blob), file.size);
  };

  /** An attached HTML file: a page of one file. */
  app.get<{ Params: { "*": string } }>("/views/*", { config: VIEW }, async (request, reply) => {
    const id = /^([0-9a-f]{20})\/$/.exec(request.params["*"])?.[1];
    const file = id ? store.findAttachment(id) : null;
    return file && isHtml(file.name)
      ? show(request, reply, { name: file.name, base: `/views/${id}/`, file })
      : nothing(reply);
  });

  app.get<{ Params: { "*": string } }>("/pages/*", { config: VIEW }, async (request, reply) => {
    const [, id, rest] = /^([0-9a-f]{20})\/(.*)$/su.exec(request.params["*"]) ?? [];
    if (!id || rest === undefined) return nothing(reply);
    const path = rest.normalize("NFC");
    // Only ever looked up among the paths of this page, and never a path on disk.
    const wanted = path === "" || path.endsWith("/") ? `${path}index.html` : path;
    const file = store.pageFile(id, wanted);
    if (file) {
      const name = wanted.slice(wanted.lastIndexOf("/") + 1);
      return show(request, reply, { name, base: `/pages/${id}/`, file });
    }
    // A folder without its last slash, where the files beside its index would not be found.
    if (store.pageFile(id, `${path}/index.html`)) {
      const at = path.split("/").map(encodeURIComponent).join("/");
      return reply.redirect(`/pages/${id}/${at}/`, 302);
    }
    return nothing(reply);
  });
};
