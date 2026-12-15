let query: MediaQueryList;
export const shortLandscape = "(orientation: landscape) and (max-height: 540px)";

export function initLayout() {
  const breakpoint = getComputedStyle(document.documentElement).getPropertyValue("--bp-compact").trim();
  query = matchMedia(`(max-width: ${breakpoint})`);
  const update = () => {
    document.documentElement.dataset.layout = query.matches ? "compact" : "wide";
  };
  query.addEventListener("change", update);
  update();
}

export function layoutMedia() {
  return query;
}

/** Mirrors theme.css: on compact short landscape the connection card hides the toast. */
export function cardHidesToast() {
  return Boolean(query?.matches) && matchMedia(shortLandscape).matches;
}

export function subscribeCardHidesToast(listener: () => void) {
  const short = matchMedia(shortLandscape);
  short.addEventListener("change", listener);
  query?.addEventListener("change", listener);
  return () => {
    short.removeEventListener("change", listener);
    query?.removeEventListener("change", listener);
  };
}
