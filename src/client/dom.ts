// DOM helpers.

/**
 * Returns the element matching `selector`, checking its type. A missing or
 * different element is a bug in index.html, so it fails loudly at startup.
 */
export function requireElement<T extends Element>(
  selector: string,
  type: new () => T,
  parent: ParentNode = document,
): T {
  const element = parent.querySelector(selector);
  if (!(element instanceof type)) throw new Error(`Missing ${type.name}: ${selector}`);
  return element;
}

/** Closes a modal <dialog> when its backdrop (outside the box) is clicked. */
export function closeOnBackdropClick(dialog: HTMLDialogElement): void {
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) dialog.close();
  });
}

/** Message of anything thrown, for the status bar. */
export const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);
