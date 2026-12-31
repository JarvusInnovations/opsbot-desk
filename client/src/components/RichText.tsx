import { partsOf } from "@/lib/rich.ts";

/** A message's words, with its links, code and bold. */
export function RichText({ text }: { text: string }) {
  return (
    <div className="[overflow-wrap:anywhere] whitespace-pre-wrap">
      {partsOf(text).map((part, i) => {
        // The parts of a message never move, so their place is their identity.
        const key = `${i}-${part.kind}`;
        switch (part.kind) {
          case "bold":
            return <strong key={key}>{part.text}</strong>;
          case "code":
            return (
              <code key={key} className="bg-soft rounded-tight text-hint px-1 py-0.5">
                {part.text}
              </code>
            );
          case "block":
            return (
              <pre
                key={key}
                // A long line scrolls sideways, and the keyboard has to be able to do that too.
                // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex
                tabIndex={0}
                className="border-line bg-page rounded-input text-hint my-2 overflow-x-auto border px-3 py-2 whitespace-pre"
              >
                {part.text}
              </pre>
            );
          case "link":
            return (
              <a
                key={key}
                href={part.href}
                target="_blank"
                rel="noreferrer"
                className="decoration-control hover:decoration-ink underline underline-offset-[0.2em]"
              >
                {part.text}
              </a>
            );
          default:
            return <span key={key}>{part.text}</span>;
        }
      })}
    </div>
  );
}
