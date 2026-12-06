import { always } from "@antithesishq/bombadil";
import { extract } from "@antithesishq/bombadil/browser";

export * from "@antithesishq/bombadil/browser/defaults";

const filterState = extract((state) => {
  const container = state.document.querySelector("[data-filter-active]");
  const activeFilter = container?.getAttribute("data-filter-active") ?? "none";
  const loading = container?.getAttribute("data-loading") === "true";
  const priorities = Array.from(
    state.document.querySelectorAll("[data-row-priority]")
  ).map((el) => el.getAttribute("data-row-priority") ?? "unknown");

  return { activeFilter, loading, priorities };
});

// Invariant: once loading settles under the "high" filter, no non-high row may appear
export const filterMatchesVisibleRows = always(() => {
  const { activeFilter, loading, priorities } = filterState.current;
  if (activeFilter !== "high" || loading) {
    return true;
  }
  return priorities.length > 0 && priorities.every((p) => p === "high");
});
