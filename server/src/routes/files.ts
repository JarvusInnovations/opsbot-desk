import { createReadStream } from "node:fs";
import type { FastifyPluginAsync, FastifyReply } from "fastify";
import { safeName, servingHeaders } from "../files.ts";
import { newId } from "../ids.ts";
import { id } from "./schemas.ts";

/** One byte range, which phones ask for before they play sound or video. */
function rangeOf(header: string | undefined, size: number): { start: number; end: number } | null {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header ?? "");
  if (!match || (!match[1] && !match[2])) return null;
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  const end = match[1] && match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
  return { start, end };
}

/** Answers with a file, or with the part of it that was asked for. */
export function sendFile(reply: FastifyReply, path: string, size: number): FastifyReply {
  reply.header("accept-ranges", "bytes");
  const range = rangeOf(reply.request.headers.range, size);
  if (!range) return reply.header("content-length", size).send(createReadStream(path));
  if (range.start > range.end) {
    return reply.code(416).header("content-range", `bytes */${size}`).send();
  }
  return reply
    .code(206)
    .header("content-range", `bytes ${range.start}-${range.end}/${size}`)
    .header("content-length", range.end - range.start + 1)
    .send(createReadStream(path, range));
}

export const fileRoutes: FastifyPluginAsync = async (app) => {
  const { store, blobs, config } = app;

  // An upload is the file itself, handled as it arrives. Its name is in the query.
  app.removeAllContentTypeParsers();
  app.addContentTypeParser("*", (_request, _payload, done) => done(null));

  app.post<{ Querystring: { name: string } }>(
    "/attachments",
    {
      config: { access: "both" },
      bodyLimit: config.maxAttachmentBytes,
      schema: {
        querystring: {
          type: "object",
          required: ["name"],
          properties: { name: { type: "string", minLength: 1, maxLength: 500 } },
        },
      },
    },
    async (request, reply) => {
      const name = safeName(request.query.name);
      const blob = newId();
      const saved = await blobs.save(blob, name, request.raw, {
        file: config.maxAttachmentBytes,
        total: config.maxStorageBytes,
        used: store.blobBytes(),
      });
      const file = store.addAttachment({
        id: blob,
        author: request.principal.kind,
        name,
        ...saved,
      });
      return reply.code(201).send(file);
    },
  );

  app.get<{ Params: { id: string } }>(
    "/attachments/:id",
    {
      config: { access: "both", opens: true },
      schema: { params: { type: "object", required: ["id"], properties: { id } } },
    },
    async (request, reply) => {
      const file = store.attachment(request.params.id);
      reply.headers(servingHeaders(file.name, file.type));
      return sendFile(reply, blobs.path(file.blob), file.size);
    },
  );
};
