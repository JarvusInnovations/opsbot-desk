import { useSyncExternalStore } from "react";

const coarse = () => window.matchMedia("(pointer: coarse)");

const onPointer = (tell: () => void) => {
  const query = coarse();
  query.addEventListener("change", tell);
  return () => query.removeEventListener("change", tell);
};

/** Whether the person points with a finger, and not with a mouse. */
export const useCoarsePointer = (): boolean =>
  useSyncExternalStore(
    onPointer,
    () => coarse().matches,
    () => false,
  );
