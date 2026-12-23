// Where the keyboard continues when the control it was on is gone: the main
// region of the section. It must never fall back to the top of the page.
function land() {
  const main = document.getElementById("content") ?? document.querySelector<HTMLElement>("main");
  if (!main) return;
  if (!main.hasAttribute("tabindex")) main.tabIndex = -1;
  main.focus();
}

const nowhere = () => !document.activeElement || document.activeElement === document.body;

// Returns focus after a dialog. The action often removes the control that
// opened it, and sometimes only once its result arrives. So the control is
// watched until the operator moves on. still: never scroll to it.
export function returnFocus(opener: Element | null, still = false) {
  if (opener instanceof HTMLElement && opener.isConnected && opener !== document.body) {
    // What is in sight stays where it is, also when a notice lies over it. The page can have it under the bar.
    const page = opener.closest("#content")?.getBoundingClientRect();
    const { top, bottom } = opener.getBoundingClientRect();
    opener.focus({ preventScroll: still || top >= (page?.top ?? 0) && bottom <= (page?.bottom ?? innerHeight) });
  }
  // Also when the control is there but cannot take focus, for example hidden.
  if (!opener || document.activeElement !== opener) return land();
  const stop = () => {
    watch.disconnect();
    document.removeEventListener("focusin", stop);
    document.removeEventListener("pointerdown", stop);
  };
  const watch = new MutationObserver(() => {
    if (opener.isConnected) return;
    stop();
    // A part that chose its own next place wins.
    if (nowhere()) land();
  });
  watch.observe(document.body, { childList: true, subtree: true });
  document.addEventListener("focusin", stop);
  document.addEventListener("pointerdown", stop);
}
