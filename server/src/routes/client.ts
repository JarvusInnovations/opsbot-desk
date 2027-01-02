import { existsSync } from "node:fs";
import { join } from "node:path";
import fastifyStatic from "@fastify/static";
import type { FastifyPluginAsync } from "fastify";

/** The built page and its files. The page names the app as the deployment set it. */
export const clientRoutes: FastifyPluginAsync = async (app) => {
  const { config } = app;
  const person = { access: "person" } as const;

  app.get("/manifest.webmanifest", { config: person }, async (_request, reply) =>
    reply.type("application/manifest+json").send(
      JSON.stringify({
        id: "/",
        name: config.name,
        short_name: config.name,
        start_url: "/chat",
        // A phone opens an address in the scope in the app's own window, in place of the app. Views
        // are outside it, so "open in a new tab" leaves the app alone. Every screen is inside it.
        scope: "/chat",
        display: "standalone",
        // A manifest has one color for both schemes, and paints it before the page exists. Dark is
        // the one that never flashes: the page's own theme-color takes over once it is there.
        background_color: "#101415",
        theme_color: "#101415",
        icons: [
          { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
          { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
          {
            src: "/icons/icon-maskable-512.png",
            sizes: "512x512",
            type: "image/png",
            purpose: "maskable",
          },
        ],
      }),
    ),
  );

  if (!existsSync(join(config.clientDir, "index.html"))) {
    app.log.warn(
      `No built page in ${config.clientDir}. Run "bun run build". Serving the API only.`,
    );
    return;
  }

  await app.register(fastifyStatic, { root: config.clientDir, serve: false });
  app.get<{ Params: { "*": string } }>("/*", { config: person }, async (request, reply) => {
    const path = request.params["*"];
    if (/^(api|pages|views)(\/|$)/.test(path)) {
      return reply.code(404).send({ error: "not_found", message: "There is nothing here." });
    }
    // Files the build names by their content never change. The page and the worker may.
    if (path.startsWith("assets/")) {
      return reply.sendFile(path, { maxAge: "1y", immutable: true });
    }
    const file = /\.[a-z0-9]+$/i.test(path) ? path : "index.html";
    return reply.header("cache-control", "no-cache").sendFile(file, { cacheControl: false });
  });
};
