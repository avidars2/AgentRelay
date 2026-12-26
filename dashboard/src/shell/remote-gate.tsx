// The page of a remote browser while it shows no workspace: this browser is added, the operator signs
// in, or access has ended. It never shows workspace data. The link, the password and the fingerprint
// stand only where the operator needs them, and go with their screen.
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { OverlayRoot } from "../components/overlay";
import { Button, Field } from "../components/ui";
import type { EnrolStep, RemotePage, RemoteScreen, RevokeState } from "../shared/remote-page";
import type { Gone } from "./gate";
import { reloadPage } from "./reload";
import { Chooser } from "./remote-stops";
import { endedWords, enrolWords, failures, linkDropped, linkHint, lockedWords, maybeReplaced, notAddedText, notAddedTitle, revokeWords, signOutUnsaved, signOutWords, stopsAfterSignIn, stopText, unansweredText, waitingText, type Words } from "./remote-words";

type Locked = Extract<RemoteScreen, { at: "locked" }>;
const wait = (reason: string) => ({ available: false as const, reason });

// Another one of these is another screen, and it gets the focus.
const nameOf = (screen: RemoteScreen) => screen.at === "enrol" ? `${screen.now.step} ${"again" in screen.now && screen.now.again} ${"replaces" in screen.now && screen.now.replaces}`
  : `${screen.at} ${"why" in screen ? screen.why : "now" in screen ? screen.now.step : "step" in screen ? screen.step : screen.reason}`;
function wordsOf(screen: RemoteScreen): Words {
  switch (screen.at) {
    case "enrol": return enrolWords(screen.now);
    case "not_added": return { title: notAddedTitle[screen.why], text: [notAddedText[screen.why]] };
    case "locked": return lockedWords(screen);
    case "ended": return endedWords[screen.reason];
    case "revoke": return revokeWords(screen.now);
    case "sign_out": return signOutWords[screen.step];
  }
}

export function RemoteGate({ page, screen, gone, theme }: { page: RemotePage; screen: RemoteScreen; gone: Gone | undefined; theme: string }) {
  const words = wordsOf(screen), name = nameOf(screen), id = useId();
  const main = useRef<HTMLElement>(null), shown = useRef<string>(null);
  useEffect(() => { document.title = `${words.title} · AgentRelay`; }, [words.title]);
  // The title and the text are read out, and the keyboard goes on from the top of the new screen.
  useEffect(() => {
    if (shown.current === name) return;
    const first = shown.current === null;
    shown.current = name;
    if (!first || document.activeElement === document.body) main.current?.focus();
  }, [name]);
  const bad = screen.at === "enrol" && screen.now.step === "failed";
  return <div className={`${theme} gate`}><OverlayRoot>
    <Chooser page={page} />
    <main ref={main} tabIndex={-1} className="live-gate remote-gate" aria-labelledby={`${id}title`} aria-describedby={`${id}text`}>
      <h1 id={`${id}title`}>{words.title}</h1>
      <div id={`${id}text`} role={bad || screen.at === "ended" || screen.at === "revoke" || screen.at === "sign_out" ? "alert" : undefined}>
        {words.text.map(text => <p key={text}>{text}</p>)}
        {screen.at === "ended" && screen.revoke && <p>{unansweredText(screen.revoke, screen.reason)}</p>}
        {screen.at !== "enrol" && gone?.texts && <p>Texts that you had not sent are gone.</p>}
        {screen.at !== "enrol" && gone?.actions && <p>An action that you sent had no answer. It may have happened. Check it at the machine.</p>}
      </div>
      {screen.at === "enrol" && screen.dropped && screen.now.step !== "failed" && <p role="alert" className="callout" data-tone="warn">{linkDropped}</p>}
      {screen.at === "enrol" ? <Enrolment key={name} page={page} now={screen.now} back={screen.back} />
        : screen.at === "locked" ? <>
            {screen.revoke && <p role="alert" className="callout" data-tone="warn">{waitingText(screen.revoke)}</p>}
            <SignIn page={page} screen={screen} />
            <div className="gate-actions gate-revoke">
              {screen.revoke && screen.revoke.until !== null && <>
                {screen.revoke.left && <p>{stopText(screen.revoke.freeze)}</p>}
                <Button tone="quiet" onClick={page.revoke.forget}>Stop sending it</Button></>}
              <p>{stopsAfterSignIn}</p></div></>
        : screen.at === "revoke" ? <Revoking page={page} now={screen.now} />
        : screen.at === "sign_out" ? <Leaving page={page} step={screen.step} connected={screen.connected} />
        : screen.at === "not_added" ? <>
            <LinkForm page={page} />
            {screen.why === "unreadable" && <Button onClick={reloadPage}>Reload the page</Button>}</>
        : <>
            {screen.reason === "removed" && <LinkForm page={page} />}
            {endedWords[screen.reason].again && <Button tone="primary" onClick={() => page.reconnect()}>{endedWords[screen.reason].again}</Button>}</>}
    </main>
  </OverlayRoot></div>;
}

function Leaving({ page, step, connected }: { page: RemotePage; step: Extract<RemoteScreen, { at: "sign_out" }>["step"]; connected: boolean }) {
  if (step === "asked") return null;
  return <div className="gate-actions">
    {!connected && <Button tone="primary" onClick={() => page.reconnect()}>Try now</Button>}
    {connected && step !== "unconfirmed" && <>
      <Button tone="primary" onClick={() => void page.signOut()}>Sign out</Button>
      <Button tone="quiet" onClick={page.stay}>Stay signed in</Button></>}
  </div>;
}

function Revoking({ page, now }: { page: RemotePage; now: RevokeState }) {
  const { step } = now;
  if (step === "sent") return null;
  return <div className="gate-actions">
    {step === "unconfirmed" && !now.connected && <Button tone="primary" onClick={() => page.reconnect()}>Try now</Button>}
    {step === "unconfirmed" && now.left && <p>{stopText(now.freeze)}</p>}
    {step === "unconfirmed" && <Button tone="quiet" onClick={page.revoke.forget}>Stop sending it</Button>}
    {step === "done" && <Button tone="primary" onClick={() => page.reconnect()}>Try again</Button>}
    {(step === "over" || step === "old") && <Button tone="primary" onClick={page.revoke.leave}>Go on</Button>}
  </div>;
}

// The field is not controlled, so React holds nothing of the link.
function LinkForm({ page }: { page: RemotePage }) {
  const field = useRef<HTMLInputElement>(null);
  const [typed, setTyped] = useState(false), [dropped, setDropped] = useState(false);
  function use(event: FormEvent) {
    event.preventDefault();
    const text = field.current!.value;
    if (!text) return;
    field.current!.value = "";
    setTyped(false);
    setDropped(!page.enrol.take(text));
  }
  return <form className="gate-form" onSubmit={use}>
    <Field label="The link from the machine" hint={linkHint}>
      <input ref={field} type="text" autoComplete="off" autoCapitalize="none" spellCheck={false} onChange={event => setTyped(event.target.value !== "")} /></Field>
    <Button type="submit" tone="primary" gate={typed ? undefined : wait("Paste the link first.")}>Use this link</Button>
    {dropped && <p role="alert" className="callout" data-tone="warn">Another link is in use, so this one was dropped.</p>}
  </form>;
}

function Enrolment({ page, now, back }: { page: RemotePage; now: EnrolStep; back: boolean }) {
  const { enrol } = page;
  const actions = (...buttons: ReactNode[]) => <div className="gate-actions">{buttons}<Button key="cancel" tone="quiet" onClick={enrol.cancel}>Cancel</Button></div>;
  switch (now.step) {
    case "link": return actions(<Button key="add" tone="primary" onClick={() => enrol.begin(now.replaces)}>{now.replaces ? "Replace it" : "Add this browser"}</Button>);
    case "make": return <>
      {now.again && <p role="alert" className="callout" data-tone="warn">No passkey was made. You can try again.</p>}
      {actions(now.passkey && <Button key="passkey" tone="primary" onClick={enrol.makePasskey}>Make a passkey for this browser</Button>,
        now.password && <Button key="password" tone={now.passkey ? "plain" : "primary"} onClick={enrol.usePassword}>{now.passkey ? "Use the password instead" : "Use the password"}</Button>)}</>;
    case "use": return <>
      {now.again && <p role="alert" className="callout" data-tone="warn">The passkey was not used. You can try again.</p>}
      {actions(<Button key="use" tone="primary" onClick={enrol.usePasskey}>Use it once to check</Button>)}</>;
    case "connecting": case "prompt": case "checking": return actions();
    case "confirm": return <><Fingerprint groups={now.groups} />{actions()}</>;
    case "saving": case "done": return null;
    case "failed": return <>
      {now.maybeAdded && back && <p className="callout" data-tone="warn">{maybeReplaced}</p>}
      {failures[now.why].link && <LinkForm page={page} />}
      {back && <Button onClick={enrol.leave}>Go back</Button>}</>;
  }
}

function Fingerprint({ groups }: { groups: readonly string[] }) {
  const awake = useAwake();
  return <>
    <p className="gate-groups" role="group" aria-label="Five groups to compare">{groups.map((group, index) => <span key={index}>{group} </span>)}</p>
    <p>{awake ? "This page keeps the screen on. Stay on it" : "Do not lock this device, and stay on this page"} until the machine has added this browser. If the connection breaks, you need a new link.</p>
  </>;
}
// Keeps the screen on, where the browser can. A dark phone loses its connection, and with it the link.
// The browser takes the lock back while the page is hidden, so it is asked for again after that.
function useAwake(): boolean {
  const [awake, setAwake] = useState(false);
  useEffect(() => {
    let over = false, asking = false, held: WakeLockSentinel | null = null;
    const ask = async () => {
      if (over || asking || held || !navigator.wakeLock || document.visibilityState !== "visible") return;
      asking = true;
      try {
        const lock = await navigator.wakeLock.request("screen");
        if (over) return void await lock.release();
        held = lock;
        setAwake(true);
        lock.addEventListener("release", () => {
          held = null;
          if (!over) setAwake(false);
        });
      } catch { /* the page says it in words */ } finally { asking = false; }
    };
    void ask();
    document.addEventListener("visibilitychange", ask);
    return () => {
      over = true;
      document.removeEventListener("visibilitychange", ask);
      held?.release().catch(() => {});
    };
  }, []);
  return awake;
}

// It asks for the request as soon as it is there, and never opens a prompt by itself.
function SignIn({ page, screen }: { page: RemotePage; screen: Locked }) {
  const { signIn } = page, byPassword = screen.needs === "password";
  const step = screen.signIn?.step ?? "asking";
  const field = useRef<HTMLInputElement>(null), [typed, setTyped] = useState(false);
  useEffect(() => {
    signIn.open();
    return () => signIn.close();
  }, [signIn]);
  // He starts anew after that, so nothing that he typed waits in the field.
  useEffect(() => {
    if (step !== "refused" || !field.current) return;
    field.current.value = "";
    setTyped(false);
  }, [step]);
  function send(event: FormEvent) {
    event.preventDefault();
    if (step !== "ready") return;
    if (!byPassword) return signIn.touch();
    const given = field.current!.value;
    if (!given) return;
    // Empty whatever comes of the try.
    field.current!.value = "";
    setTyped(false);
    signIn.touch(given);
  }
  return <form className="gate-form" onSubmit={send}>
    {screen.unsaved && <p role="alert" className="callout" data-tone="warn">{signOutUnsaved}</p>}
    {screen.signIn?.message && <p role="alert" className="callout" data-tone="warn">{screen.signIn.message}</p>}
    {/* A browser ignores "off" here. With this word it fills in no password that it keeps. */}
    {byPassword && <Field label="Your password"><input ref={field} type="password" autoComplete="new-password" readOnly={step === "proving"}
      onChange={event => setTyped(event.target.value !== "")} /></Field>}
    {step === "refused" ? <Button tone="primary" onClick={() => signIn.open()}>Try again</Button>
      : <Button type="submit" tone="primary" gate={step === "asking" ? wait("One moment. The request for your proof is on its way.")
          : step === "proving" ? wait("Wait for the answer.") : byPassword && !typed ? wait("Type your password first.") : undefined}>
          {step === "proving" ? byPassword ? "Checking" : "Waiting for your passkey" : byPassword ? "Sign in" : "Sign in with your passkey"}</Button>}
  </form>;
}
