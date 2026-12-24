// The shapes are shared with the page, which warns the operator by the same list.
// A text that matches is refused before it is stored or sent. Only the operator
// can confirm one of his own. Text that arrives is masked before it is stored.
import { secretShapes } from "../../../dashboard/src/shared/secret.js";

export function redact(text: string) {
  return secretShapes.reduce((clean, { shape }) => clean.replace(shape, "[redacted]"), text);
}

export function hasCredential(text: string) {
  return redact(text) !== text;
}
