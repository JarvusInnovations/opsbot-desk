import type { ReactNode } from "react";

const SHAPES = {
  chat: (
    <path d="M17 9.5c0 3.3-3.1 6-7 6-.9 0-1.8-.1-2.6-.4L3.5 16.5l1-3A5.6 5.6 0 0 1 3 9.5c0-3.3 3.1-6 7-6s7 2.7 7 6z" />
  ),
  find: (
    <>
      <circle cx="9" cy="9" r="5.5" />
      <path d="M13.2 13.2L17 17" />
    </>
  ),
  plus: <path d="M10 4v12M4 10h12" />,
  send: <path d="M10 16V4M5 9l5-5 5 5" />,
  close: <path d="M5 5l10 10M15 5L5 15" />,
  check: <path d="M4 10.5l4 4 8-9" />,
  down: <path d="M5 7.5l5 5 5-5" />,
  back: <path d="M12 4l-6 6 6 6" />,
  file: <path d="M5 2.5h6.5L15 6v11.5H5zM11 2.5V6.5h4" />,
  page: <path d="M3 4h14v12H3zM3 7.5h14M5.5 5.8v.1M7.5 5.8v.1" />,
  out: <path d="M11.5 3.5h5v5M16.5 3.5l-7 7M14.5 11.5v5h-11v-11h5" />,
  save: <path d="M10 3.5v9M6 9l4 4 4-4M4 16.5h12" />,
  link: (
    <path d="M8.5 11.5l3-3M9 6l1.5-1.5a3.2 3.2 0 0 1 4.5 4.5L13.5 10.5M11 14l-1.5 1.5A3.2 3.2 0 0 1 5 11l1.5-1.5" />
  ),
  pr: (
    <>
      <circle cx="5.5" cy="4.5" r="2" />
      <circle cx="5.5" cy="15.5" r="2" />
      <circle cx="14.5" cy="15.5" r="2" />
      <path d="M5.5 6.5v7M14.5 13.5V8a3 3 0 0 0-3-3H9" />
    </>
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
