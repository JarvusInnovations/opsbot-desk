import type { FastifyPluginAsync } from "fastify";
import type { DoneDay } from "../api.ts";
import { daysOn, startOf } from "../calendar/days.ts";

/** What the person finished on a day, for the page alone. Which day it is goes by the Desk's zone. */
export const doneTodayRoutes: FastifyPluginAsync = async (app) => {
  app.get<{ Querystring: { day: string } }>(
    "/done",
    {
      config: { access: "person" },
      schema: {
        querystring: {
          type: "object",
          required: ["day"],
          properties: { day: { type: "string", format: "day" } },
        },
      },
    },
    async ({ query: { day: date } }): Promise<DoneDay> => {
      const [from = "", to = ""] = [date, daysOn(date, 1)].map((day) =>
        new Date(startOf(day, app.config.timeZone)).toISOString(),
      );
      return { date, lines: app.store.finishedBetween(from, to) };
    },
  );
};
