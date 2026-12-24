// Why a tool could not do what was asked. The code is for programs, the reason
// for people. Neither may hold a secret or the text of a message.
export class Problem extends Error {
  constructor(readonly code: string, readonly reason: string) { super(code); }
}
