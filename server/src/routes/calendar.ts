import type { FastifyPluginAsync } from "fastify";
import type { CalendarDay } from "../api.ts";

/** The person's calendar events of a day. For the page alone: the bot has no way to them here. */
export const calendarRoutes: FastifyPluginAsync = async (app) => {
  app.get<{ Params: { date: string } }>(
    "/calendar/days/:date",
    {
      config: { access: "person" },
      schema: {
        params: {
          type: "object",
          required: ["date"],
          properties: { date: { type: "string", format: "day" } },
        },
      },
    },
    async ({ params: { date } }): Promise<CalendarDay> =>
      app.calendar.opened(date, await app.pads.ofEvents()),
  );
};
