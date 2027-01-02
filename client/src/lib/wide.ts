import { useSyncExternalStore } from "react";

/** From here on two columns stand side by side: `lg` in index.css. */
const wide = () => window.matchMedia("(min-width: 67.5rem)");

const onWidth = (tell: () => void) => {
  const query = wide();
  query.addEventListener("change", tell);
  return () => query.removeEventListener("change", tell);
};

export const useWide = (): boolean =>
  useSyncExternalStore(
    onWidth,
    () => wide().matches,
    () => false,
  );
