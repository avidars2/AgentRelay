import type { IntentKind } from "../contracts";

// A record, so a new kind in the contract fails the type check here.
const all: Record<IntentKind, true> = {
  freeze: true, decide: true, message: true, create: true, deliver: true, correct: true, cancel: true, interrupt: true,
  verify: true, resolve: true, reconcile: true, handoff: true, retire: true, grant: true, role: true, replace: true,
  tier: true, route: true, pause: true, session: true, revoke: true, remove: true, wake: true, wake_all: true, wake_total: true, inbox_hold: true, forget_folder: true, chain: true,
  chain_resume: true, own_restarts: true, unattended: true, write_limit: true, text_wait: true, role_prompt: true, role_reminder: true,
  folder_look: true, folder_add: true, folder_users: true, folder_secrets: true, folder_remove: true, transfer_allow: true, transfer_refuse: true, transfer_cancel: true, record_clear: true,
  receive_from: true, received_look: true, received_choose: true, received_check: true, received_reserve: true, received_name: true, received_delete: true, folder_check: true, transfer_limit: true, device: true
};
export const intentKinds = Object.keys(all) as IntentKind[];
