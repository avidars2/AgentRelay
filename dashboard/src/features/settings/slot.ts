import type { ComponentType } from "react";

// Notification preferences belong to the notifications feature (#33). They
// appear here when that file exists, so this branch builds without it.
type Slot = { NotificationPreferences?: ComponentType };
export const preferencesIn = (modules: Record<string, Slot>) =>
  Object.values(modules)[0]?.NotificationPreferences;

export const NotificationPreferences = preferencesIn(
  import.meta.glob<Slot>("../notifications/preferences.tsx", { eager: true }));
