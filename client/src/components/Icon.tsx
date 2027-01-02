import type { ReactNode } from "react";

const SHAPES = {
  chat: (
    <path d="M17 9.5c0 3.3-3.1 6-7 6-.9 0-1.8-.1-2.6-.4L3.5 16.5l1-3A5.6 5.6 0 0 1 3 9.5c0-3.3 3.1-6 7-6s7 2.7 7 6z" />
  ),
  // A chat with two eyes: the bot's own.
  byBot: (
    <path d="M17 9.5c0 3.3-3.1 6-7 6-.9 0-1.800-.1-2.600-.4L3.500 16.500l1-3A5.600 5.600 0 0 1 3 9.500c0-3.300 3.100-6 7-6s7 2.700 7 6zM7.800 8.600v1.800M12.200 8.600v1.800" />
  ),
  // A chat that is not there yet.
  start: (
    <path d="M17 9.500c0 3.300-3.100 6-7 6-.9 0-1.800-.1-2.600-.4L3.500 16.500l1-3A5.600 5.600 0 0 1 3 9.500c0-3.300 3.100-6 7-6s7 2.700 7 6zM10 6.800v5.400M7.300 9.500h5.400" />
  ),
  find: (
    <>
      <circle cx="9" cy="9" r="5.5" />
      <path d="M13.2 13.2L17 17" />
    </>
  ),
  plus: <path d="M10 4v12M4 10h12" />,
  more: <path d="M4.5 9.6v.8M10 9.6v.8M15.5 9.6v.8" />,
  // A box with a lid.
  archive: <path d="M3 4h14v4H3zM4.5 8v8.5h11V8M8 11.5h4" />,
  send: <path d="M10 16V4M5 9l5-5 5 5" />,
  close: <path d="M5 5l10 10M15 5L5 15" />,
  // All of it is done.
  done: (
    <path d="M17.2 10a7.2 7.2 0 1 1-14.4 0 7.2 7.2 0 0 1 14.4 0zM6.800 10.300l2.200 2.200 4.300-4.700" />
  ),
  check: <path d="M4 10.5l4 4 8-9" />,
  down: <path d="M5 7.5l5 5 5-5" />,
  back: <path d="M12 4l-6 6 6 6" />,
  next: <path d="M8 4l6 6-6 6" />,
  day: <path d="M3.500 4.500h13v12h-13zM3.500 8.300h13M7 2.500v3.500M13 2.500v3.500" />,
  indent: <path d="M9 5h8M9 10h8M9 15h8M3 7l3 3-3 3" />,
  outdent: <path d="M9 5h8M9 10h8M9 15h8M6 7l-3 3 3 3" />,
  file: <path d="M5 2.5h6.5L15 6v11.5H5zM11 2.5V6.5h4" />,
  page: <path d="M3 4h14v12H3zM3 7.5h14M5.5 5.8v.1M7.5 5.8v.1" />,
  out: <path d="M11.5 3.5h5v5M16.5 3.5l-7 7M14.5 11.5v5h-11v-11h5" />,
  save: <path d="M10 3.5v9M6 9l4 4 4-4M4 16.5h12" />,
  link: (
    <path d="M8.5 11.5l3-3M9 6l1.5-1.5a3.2 3.2 0 0 1 4.5 4.5L13.5 10.5M11 14l-1.5 1.5A3.2 3.2 0 0 1 5 11l1.5-1.5" />
  ),
  tray: <path d="M3 11.5l2.2-7h9.6l2.2 7v4.500H3zM3 11.5h4l1.200 2h3.600l1.200-2h4" />,
  ask: (
    <path d="M17 9.300c0 3.300-3.100 6-7 6-.9 0-1.800-.1-2.600-.4L3.500 16.500l1-3.200A5.600 5.600 0 0 1 3 9.300c0-3.300 3.100-6 7-6s7 2.700 7 6zM8.300 7.900a1.700 1.700 0 1 1 2.500 1.500c-.5.3-.8.6-.8 1.100M10 12.500v.1" />
  ),
  decisions: (
    <path d="M3 5.500l1.500 1.500L7.200 4M3 13.500l1.500 1.500L7.200 12M10.500 5.800H17M10.500 13.800H17" />
  ),
  task: <path d="M4 4h12v12H4z" />,
  sent: <path d="M4 4h12v12H4zM7 10.200l2 2 4-4.200" />,
  step: (
    <path d="M10 9.800a3.400 3.400 0 1 0 0-6.800 3.400 3.400 0 0 0 0 6.800zM3.800 17c.4-3 2.900-4.700 6.200-4.700s5.800 1.700 6.200 4.700" />
  ),
  // A slip of paper: what someone owes.
  owed: (
    <path d="M4.5 2.5h11v15l-2.750-1.800L10 17.5l-2.750-1.800L4.500 17.500zM7.500 6.800h5M7.500 10.300h5" />
  ),
  // Up and down: a thing that is moved between others.
  move: <path d="M10 3v14M6.5 6.5L10 3l3.5 3.5M6.5 13.5L10 17l3.5-3.5" />,
  // A bin with a lid.
  remove: (
    <path d="M3.5 5.5h13M8 5.500v-2.500h4v2.500M5 5.500l.8 11.500h8.400l.8-11.500M8.500 8.800v5M11.500 8.800v5" />
  ),
  copy: <path d="M7.500 7.500h9v9h-9zM12.500 7.500v-4h-9v9h4" />,
  approval: (
    <path d="M10 2.500l6 2.300v4.700c0 3.700-2.500 6.500-6 8-3.500-1.500-6-4.300-6-8V4.800zM7.300 9.800l2 2 3.500-4" />
  ),
  face: (
    <path d="M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0zM7 12.2c1.600 2 4.400 2 6 0M7.600 8v.1M12.400 8v.1" />
  ),
  pencil: (
    <path d="M4 16l.8-3.500L13.500 3.800l2.700 2.700L7.500 15.200zM11.700 5.600l2.700 2.700" />
  ),
  // A letter i in a ring: more of a thing.
  about: (
    <path d="M17.2 10a7.2 7.2 0 1 1-14.4 0 7.2 7.2 0 0 1 14.4 0zM10 9.300v4.200M10 6.600v.1" />
  ),
  alert: <path d="M10 3L2.5 16.5h15zM10 8.5v3.5M10 14.4v.1" />,
} satisfies Record<string, ReactNode>;

/** A drawing beside a word or inside a labelled button. It never says anything by itself. */
export function Icon({
  name,
  size = 20,
  className,
}: {
  name: keyof typeof SHAPES;
  size?: number;
  className?: string;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={`block shrink-0 ${className ?? ""}`}
    >
      {SHAPES[name]}
    </svg>
  );
}
