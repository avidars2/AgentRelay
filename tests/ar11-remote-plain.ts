// For a door of the relay in a test that is about something else than what is sent. The view, the
// history and the answers go out as they are, the history can be searched, and a refusal is the
// general sentence. The product passes remoteSent instead.
import type { DoorOptions } from "../src/dashboard/host/access.js";

export const plainDoor: Pick<DoorOptions, "why" | "sent"> = {
  why: () => null, sent: { view: view => view, page: page => page, answer: outcome => outcome, search: true }
};
