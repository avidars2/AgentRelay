// Machine trust for the dashboard (#37). Pairing lasts across restarts, and
// the secrets behind it stay in the credential store of the platform.
export { createDeviceProvider, NotSettled } from "./provider.js";
export type { DeviceIntent, DeviceLog, DeviceMachine, DeviceOptions, DeviceService, Discover, IdentityWarning, Refusals } from "./provider.js";
export { CredentialFailure, platformCredentialStore, removalStore } from "./credentials.js";
export type { CredentialStore, Run } from "./credentials.js";
export type { FileSocket, TakeFiles } from "./links.js";
