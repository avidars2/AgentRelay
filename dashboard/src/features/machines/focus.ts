import { useEffect, useRef } from "react";
import { identityOpen } from "../../shared/attention";
import { readHash, useDraft, useWorkspace } from "../../shared/workspace";

type Seen = { agent: string | null; machine: string | null; shown: string | null };
const unseen: Seen = { agent: null, machine: null, shown: null };
const key = "machines.focus";

// While this section mounts, the address still names the section the
// operator came from. That tells a link from elsewhere from a redraw in
// place, for example after choosing another design.
const arriving = () => readHash(location.hash).section !== "Machines";

// The shared selection can name an agent and a machine on different
// computers. On arrival the selection decides again, also when it names what
// it named before: a newly chosen machine first, then the selected agent.
// After that only a change counts, and the latest one wins. A changed
// identity comes first when nothing was chosen, because it waits for the
// operator.
export function useMachineFocus() {
  const { selection, view } = useWorkspace();
  const [seen, remember] = useDraft(key, unseen);
  const entering = useRef(arriving());
  const agent = view.agents.find(item => item.id === selection.agent);
  const newMachine = selection.machine !== seen.machine ? selection.machine : null;
  const wanted = entering.current ? newMachine ?? agent?.machine ?? selection.machine ?? seen.shown
    : selection.agent !== seen.agent && agent ? agent.machine : newMachine ?? seen.shown;
  useEffect(() => {
    entering.current = false;
    if (seen.agent !== selection.agent || seen.machine !== selection.machine || seen.shown !== wanted) {
      remember({ agent: selection.agent, machine: selection.machine, shown: wanted });
    }
  });
  // Shown for its warning, a machine stays when the warning ends. Otherwise the
  // answer, or an open dialog, would vanish together with it.
  const held = useRef<string | null>(null);
  const waits = view.machines.find(item => item.id === held.current) ?? view.machines.find(identityOpen);
  useEffect(() => { held.current = waits?.id ?? null; });
  return view.machines.find(item => item.id === wanted) ?? waits ?? view.machines[0];
}

// An explicit choice decides directly, whatever was chosen before.
//   show(id)  choose a machine in the section the operator is in.
//   open(id)  come to Machines for that machine from another section.
export function useMachineChoice() {
  const { selection, select, go } = useWorkspace();
  const [, remember] = useDraft(key, unseen);
  return {
    show(id: string) {
      select({ machine: id });
      remember({ agent: selection.agent, machine: id, shown: id });
    },
    // Without a remembered machine this one counts as newly chosen on arrival.
    open(id: string) {
      remember({ agent: selection.agent, machine: null, shown: id });
      go("Machines", { machine: id });
    }
  };
}
