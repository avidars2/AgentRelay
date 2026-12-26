// For the time until AgentRelay moves files itself. Only words: nothing here fetches, starts or
// opens anything. Take this file and its line in index.tsx away when transfers work.
export function OutsideTools() {
  return <section aria-labelledby="fi-tools" className="fi-tools">
    <h2 id="fi-tools" className="fi-small">Moving files today</h2>
    <p>AgentRelay cannot move files between your computers yet. Until it can, a guide covers two outside programs, Syncthing and
      Magic Wormhole. It is in your checkout of AgentRelay: <code>docs/guides/file-transfer-tools.md</code></p>
    <p>None of AgentRelay's rules apply to these programs: there are no approved folders, nobody asks you before a file leaves, and
      nothing is recorded.</p>
  </section>;
}
