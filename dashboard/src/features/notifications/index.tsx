// Alerts and notification preferences (#33).
//
// The shell shows `globals` in its bar in every design. Designs may also
// place these building blocks. All of them need the workspace, except the
// preferences, which need nothing.
//
//   <AlertBell />      The bell with its count and the list in a popover. It
//                      also sends the opt-in desktop notifications, so show
//                      it once only. The shell already does.
//   <AlertList />      The alerts of the current view, most urgent first, then
//                      finished work in a quiet list. Every row opens its
//                      cause. `limit` shortens it for a tight place and
//                      `onNavigate` runs after a row was followed.
//   <NotificationPreferences />
//                      Quiet hours and the opt-in for desktop notifications.
//                      The Settings section shows it.
//   useAlerts()        `{ alerts, completions }` for a design that draws its
//                      own list. `deriveAlerts(view)` is the same without React.
//
// `clock` on the components is the operator's wall clock for quiet hours.
// Leave it out, except in tests. Alert times always follow the view clock.
import type { FeatureModule } from "../../shared/registry";
import { AlertBell } from "./bell";

export { alertKinds, deriveAlerts, deriveCompletions, type Alert, type AlertKind, type Completion } from "./alerts";
export { AlertBell, AlertList, useAlerts } from "./bell";
export { NotificationPreferences } from "./preferences";

export const globals: FeatureModule["globals"] = [AlertBell];
