import type { FastifyPluginAsync } from "fastify";
import { LIMITS } from "../api.ts";
import { dropFiles, savePage } from "../pages.ts";

/** How the bot brings a page to the Desk, for a post to name. */
export const pageRoutes: FastifyPluginAsync = async (app) => {
  const { store, blobs, config } = app;

  // Handled as it arrives, as an attachment is.
  app.removeAllContentTypeParsers();
  app.addContentTypeParser("*", (_request, _payload, done) => done(null));

  app.post(
    "/bot/pages",
    // Room for the list of files as well.
    { config: { access: "bot" }, bodyLimit: LIMITS.pageBytes + 2 * 1024 * 1024 },
    async (request, reply) => {
      const page = await savePage(blobs, request.raw, {
        total: config.maxStorageBytes,
        used: store.blobBytes(),
      });
      try {
        return await reply.code(201).send(store.addPage(page));
      } catch (error) {
        await dropFiles(blobs, page.files);
        throw error;
      }
    },
  );
};
