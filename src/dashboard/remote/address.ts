import type { Addresses, Way } from "./records.js";
import { readAddress } from "./link.js";
import { partyOf } from "./webauthn.js";

const ways: readonly Way[] = ["attached", "alone", "apart"];

// The one place that says which addresses may be stored, and in which form. Two spellings of
// one relay have to be the same text, because a changed address removes every browser. The
// page is refused in any form but that of an origin. The relay needs TLS and a hostname of the
// same kind as the page. local lets the tests use this computer without TLS, see partyOf().
export function addressesOf(given: Addresses, local = false): Addresses | "address" | "relay" {
  const { page, relayAddress, way } = given;
  if (typeof page !== "string" || !partyOf(page, local)) return "address";
  if (typeof relayAddress !== "string" || !ways.includes(way)) return "relay";
  let secure: boolean;
  try { ({ secure } = readAddress(relayAddress)); } catch { return "relay"; }
  // The default port and a "/" at the end are gone in this form.
  const { origin, host } = new URL(relayAddress);
  if (secure ? !partyOf(`https://${host}`) : !local) return "relay";
  return { page, relayAddress: origin, way };
}
