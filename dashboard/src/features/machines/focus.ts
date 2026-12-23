import { useEffect } from "react";
import { useDraft, useWorkspace } from "../../shared/workspace";

type Seen = { agent: string | null; machine: string | null; shown: string | null };
const unseen: Seen = { agent: null, machine: null, shown: null };

// The shared selection can name an agent and a machine on different
// computers. Whichever changed last decides which machine is shown, also
// when this section was closed in between. A changed identity comes first
// when nothing was chosen, because it waits for the operator.
export function useMachineFocus() {
  const { selection, view } = useWorkspace();
  const [seen, remember] = useDraft("machines.focus", unseen);
  const agent = view.agents.find(item => item.id === selection.agent);
  const wanted = selection.agent !== seen.agent && agent ? agent.machine
    : selection.machine !== seen.machine && selection.machine ? selection.machine : seen.shown;
  useEffect(() => {
    if (seen.agent !== selection.agent || seen.machine !== selection.machine || seen.shown !== wanted) {
      remember({ agent: selection.agent, machine: selection.machine, shown: wanted });
    }
  });
  return view.machines.find(item => item.id === wanted)
    ?? view.machines.find(item => item.trust === "changed") ?? view.machines[0];
}
