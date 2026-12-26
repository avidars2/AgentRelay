// Messaging and intervention (#30). Building blocks for the four designs:
//
//   <ConversationList />  Every address that got a message, grouped as direct,
//                         role and group. Choosing one sets selection.message.
//   <Thread />            All messages to the chosen address with sender, kind
//                         and one result per recipient. Counts omitted messages.
//   <Composer />          Direct, role or group addressing, task link, reply and
//                         acknowledgment request. Sends the message intent after
//                         a preview. Use one per page.
//   <DeliveryList deliveries to? ackRequested? />  Per-recipient results alone.
//   <OmittedNotice />     The count of omitted messages with a link to History.
//
// All of them need only the workspace. The thread shows the conversation of
// selection.message, or the one the composer is addressed to when nothing is
// selected. The composer follows a newly opened conversation only while no
// addressed message is being written. After that, only the operator moves it.
// The draft is kept under "messages.compose" with useDraft. Open a message
// from elsewhere with go("Messages", { message: id }).
import "./messages.css";
import type { FeatureModule } from "../../shared/registry";
import { useWorkspace } from "../../shared/workspace";
import { EndedChains } from "../agents";
import { Composer } from "./composer";
import { ConversationList } from "./list";
import { Thread } from "./thread";

export { Composer } from "./composer";
export { ConversationList } from "./list";
export { DeliveryList, OmittedNotice, Thread } from "./thread";

function Messages() {
  const { view } = useWorkspace();
  return <div className="msg">
    <h1 className="msg-heading">Messages</h1>
    <EndedChains open={false} button={!view.remote} />
    <div className="msg-columns">
      <ConversationList />
      <div className="msg-main"><Thread /><Composer /></div>
    </div>
  </div>;
}

export const sections = { Messages } satisfies FeatureModule["sections"];
