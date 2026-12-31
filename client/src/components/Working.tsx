/** The pulsing square beside a step in progress. A word always stands next to it. */
export function Working() {
  return (
    <i
      aria-hidden="true"
      className="bg-ink motion-safe:animate-working mx-0.5 block size-[0.55rem] shrink-0 rounded-[0.15rem]"
    />
  );
}
