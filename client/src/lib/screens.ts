import { type Location, type RouteObject, matchRoutes } from "react-router";
import type { Icon } from "@/components/Icon.tsx";
import type { ScreenPlace } from "./jump.ts";
import { withOpened } from "./opened.ts";

/*
 * The screens as the router has them. A route that is a screen to go to says so in its `handle`, with
 * its name, so there is no second list of them that has to be kept.
 */

export type IconName = Parameters<typeof Icon>[0]["name"];

/** What the Desk has at the moment. A screen of what it has not is not offered. */
export interface Has {
  pads: boolean;
  archived: boolean;
}

export interface RouteHandle {
  /** What it is called, by the bot's name where that is in it. */
  name?: string | ((bot: string) => string);
  icon?: IconName;
  /** What has to be there for it. */
  needs?: keyof Has;
  /** The search opens over it, with `?find` in its address. */
  hasSearch?: boolean;
}

const handleOf = ({ handle }: RouteObject) => (handle ?? {}) as RouteHandle;

export const screensIn = (routes: RouteObject[], bot: string, has: Has): ScreenPlace[] =>
  routes.flatMap((route) => {
    const { name, icon = "page", needs } = handleOf(route);
    return route.path && name && (!needs || has[needs])
      ? [{ path: route.path, name: typeof name === "string" ? name : name(bot), icon }]
      : [];
  });

/** Where the search is with these words in it: over the screen that is open, if it can be there. */
export function searchPath(
  routes: RouteObject[],
  { pathname, search }: Pick<Location, "pathname" | "search">,
  words: string,
): string {
  const open = matchRoutes(routes, pathname)?.at(-1)?.route;
  const isHere = open !== undefined && handleOf(open).hasSearch === true;
  // What is open over the chat would be over the search as well.
  const params = withOpened(new URLSearchParams(isHere ? search : ""), null);
  params.delete("archived");
  params.set("find", words);
  const path = isHere ? pathname : routes.find((route) => handleOf(route).hasSearch)?.path;
  return `${path ?? "/"}?${params}`;
}
