/**
 * Scroll to a numbered source card in the same turn as `from` and flash it.
 * If that turn's source list is collapsed, open it (only it) and retry once
 * React has rendered the cards.
 */
export function revealSource(from: Element, sourceNumber: number): void {
  const turn = from.closest<HTMLElement>(".ask-turn");
  if (!turn) return;
  const flash = (): boolean => {
    const target = turn.querySelector<HTMLElement>(`.ask-source-card[id$="-${sourceNumber}"]`);
    if (!target) return false;
    target.scrollIntoView({ behavior: "smooth", block: "center" });
    target.setAttribute("data-highlighted", "true");
    window.setTimeout(() => target.removeAttribute("data-highlighted"), 1200);
    return true;
  };
  if (flash()) return;
  turn.querySelector<HTMLButtonElement>('.ask-source-toggle[aria-expanded="false"]')?.click();
  window.requestAnimationFrame(() => {
    window.requestAnimationFrame(() => {
      flash();
    });
  });
}
