import type { CalendarEvent } from "../api.ts";

/**
 * Whether an event is actually a meeting: it has other attendees or a join link, and the person has not
 * declined it. A hold has neither. Focus time, time out of office and a working place are none, and
 * neither is anything that is all day.
 */
export const isMeeting = ({
  others,
  join,
  declined,
  all_day: isAllDay,
  kind,
}: Pick<CalendarEvent, "others" | "join" | "declined" | "all_day" | "kind">): boolean =>
  (others || join !== null) && !declined && !isAllDay && kind === null;
