import { useSyncExternalStore } from "react";

/** Where the chat window fills the screen: phones, upright or on their side. Assistant.module.css uses the same query. */
const PHONE = "(max-width: 640px), (max-height: 520px)";

export const isPhone = () => window.matchMedia(PHONE).matches;

const subscribe = (onChange: () => void) => {
  const query = window.matchMedia(PHONE);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
};

export const usePhone = () => useSyncExternalStore(subscribe, isPhone, () => false);
