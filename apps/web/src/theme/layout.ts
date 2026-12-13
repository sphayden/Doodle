let query: MediaQueryList;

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
