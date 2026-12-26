// The mark of a "Sign out" that the service has not confirmed. It is kept until the answer comes or the service
// says that this browser is not signed in, so neither a lost text nor a reload gives the workspace back.
// Nothing in it is a secret: the workspace stands in the page for everybody, and the id only names this browser.

// In the storage of this address and not of the tab: the sign-out is for every tab of this browser.
export const signOutPlace = "agentrelay.sign_out";

export function openMark(storage: () => Pick<Storage, "getItem" | "setItem" | "removeItem">) {
  // What stands in the storage for this browser in this workspace. Null before the record was read.
  let mine: string | null = null;
  // marked: as this page knows it. stored: the storage has it too, so what stands there counts.
  let marked = false, stored = false;
  // Whether it stands there. Null: the storage cannot be read.
  function there() {
    try { return storage().getItem(signOutPlace) === mine; } catch { return null; }
  }
  return {
    // Before the first connection. A browser that is added anew has another id, and an old mark is not about it.
    start(workspace: string, browser: string | null) {
      if (mine !== null) return;
      mine = JSON.stringify({ workspace, browser });
      if (there()) marked = stored = true;
      else try { storage().removeItem(signOutPlace); } catch { /* a browser without a storage has kept none */ }
    },
    // Another tab can have put it there, or have taken it away once the service had answered. After that
    // somebody can have signed in again, and that sign-in is not ended.
    is() {
      if (mine === null) return false;
      const now = there();
      if (now) marked = stored = true;
      else if (now === false && stored) marked = stored = false;
      return marked;
    },
    // It is still there after a reload.
    get kept() { return stored; },
    put() {
      if (mine === null) return;
      marked = true;
      try { storage().setItem(signOutPlace, mine); } catch { /* it holds as long as this page */ }
      stored = there() === true;
    },
    drop() {
      const was = stored;
      marked = stored = false;
      if (was || there()) try { storage().removeItem(signOutPlace); } catch { /* it was not stored */ }
    }
  };
}
export type Mark = ReturnType<typeof openMark>;
