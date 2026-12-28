// Only words: nothing here fetches, starts or opens anything.
export function OutsideTools() {
  return <section aria-labelledby="fi-tools" className="fi-tools">
    <h2 id="fi-tools" className="fi-small">Moving files without a chat</h2>
    <p>Chats can send files between two computers of yours. If you want no chat in between, two other programs can move files: Syncthing and Magic Wormhole. The guide is in your checkout of AgentRelay: <code>docs/guides/file-transfer-tools.md</code></p>
    <p>None of AgentRelay's rules apply to these programs: there are no approved folders, nobody asks you before a file leaves, and
      nothing is recorded.</p>
  </section>;
}
