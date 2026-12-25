import { Plus } from "lucide-react";
import { Dialog } from "radix-ui";
import { useRef, useState } from "react";
import { returnFocus } from "../../components/focus";
import { useOverlay } from "../../components/overlay";
import { Button } from "../../components/ui";
import { useWorkspace } from "../../shared/workspace";
import { paired, parts, setupClients, setupsFor, type SetupClient, type Snippet } from "./add-agent";

function CopyBlock({ snippet: { label, text, into } }: { snippet: Snippet }) {
  // Said only after the browser confirms. A refusal leaves the text to select.
  const [copied, setCopied] = useState<"yes" | "no">();
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setCopied("yes");
    } catch {
      setCopied("no");
    }
  }
  return <div className="agent-snippet">
    <div className="agent-row">
      <span><strong>{label}</strong> <span className="text-muted">{into}</span></span>
      <Button onClick={() => void copy()} aria-label={`Copy: ${label}`}>Copy</Button>
    </div>
    {/* Long lines scroll inside, so the keyboard must reach them. */}
    <pre tabIndex={0} aria-label={`${label}, text to copy`}><code>{text}</code></pre>
    <span role="status" className="text-muted">{copied === "yes" ? "Copied."
      : copied === "no" ? "The browser did not allow copying. Select the text and copy it yourself." : ""}</span>
  </div>;
}

// Explains how a chat joins. It changes nothing, so it needs no connection.
export function AddAgent() {
  const { view, can } = useWorkspace();
  const waking = can("wake");
  const overlay = useOverlay();
  const opener = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [client, setClient] = useState<SetupClient>("claude-code");
  const setups = setupsFor(view.runsFrom);
  const setup = setups[client];
  return <>
    <button ref={opener} type="button" className="btn btn-primary" aria-haspopup="dialog" onClick={() => setOpen(true)}>
      <Plus aria-hidden="true" size={15} /> Add an agent</button>
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Portal container={overlay}>
        <Dialog.Overlay className="overlay" />
        <Dialog.Content className="dialog agent-add" aria-describedby={undefined}
          onCloseAutoFocus={event => { event.preventDefault(); returnFocus(opener.current); }}>
          <Dialog.Title className="dialog-title">Add an agent</Dialog.Title>
          <div className="dialog-body">
            <p>These steps let a chat that you open yourself join this workspace. <strong>AgentRelay starts no chat by
              itself.</strong></p>
            {view.mode === "preview" && <p className="callout">This is a preview with synthetic data. A chat that follows
              these steps joins your real workspace, not this one. The paths below are invented: copy from the page of your real
              workspace.</p>}
            <p className="callout" data-tone="warn"><strong>Nobody has tried the setup for all
              folders yet, or any of this with Antigravity in the VS Code panel.</strong> An earlier wording of the setup prompt was
              tried once in that panel with Claude Code and once with Codex, and it worked in both. The two chats also woke each other there. The steps for one
              folder were tried once in terminal sessions of the three clients and worked, and chats of all three were woken there.</p>
            <fieldset className="agent-clients">
              <legend>Client of the chat</legend>
              {setupClients.map(item => <label key={item}>
                <input type="radio" name="agent-client" className="sr-only" checked={client === item}
                  onChange={() => setClient(item)} />{setups[item].name}</label>)}
            </fieldset>
            {!waking.available && <p className="callout">Waking is not available here now. {waking.reason}</p>}
            <ul className="agent-limits" aria-label={`Limits of ${setup.name}`}>
              {setup.limits.map(text => <li key={text}>{text}</li>)}</ul>
            <section key={`${client}chat`} className="agent-part" aria-label={`Let the chat set it up, ${setup.name}`}>
              <h3>Let the chat set it up</h3>
              {setup.chat.before.map(text => <p key={text}>{text}</p>)}
              <CopyBlock snippet={setup.chat.snippet} />
              {setup.chat.after.map(text => <p key={text}>{text}</p>)}
            </section>
            {/* New lists for each client, so no “Copied” stays from another one. */}
            {parts.map(([part, title]) => <section key={client + part} className="agent-part">
              <h3>{title}</h3>
              <ol className="agent-steps" aria-label={`${title}, ${setup.name}`}>
                {setup[part].map(step => <li key={step.text}><p>{step.text}</p>
                  {step.snippets?.map(snippet => <CopyBlock key={snippet.label} snippet={snippet} />)}</li>)}
              </ol>
            </section>)}
            <section className="agent-part">
              <h3>A chat on another paired computer</h3>
              <ol className="agent-steps" aria-label="A chat on another paired computer">
                {paired.map(text => <li key={text}><p>{text}</p></li>)}</ol>
            </section>
          </div>
          <div className="dialog-actions"><Button onClick={() => setOpen(false)}>Close</Button></div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  </>;
}
