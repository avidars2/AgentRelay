// #41. The one live service: every reviewed provider on one shared store.
// Nothing here decides a rule. It only fixes who is given what, and the order
// in which the parts start and stop.
import type { Machine, WorkspaceView } from "../../dashboard/src/contracts.js";
import { rolePromptBounds } from "../../dashboard/src/shared/role-prompts.js";
import type { End } from "../../dashboard/src/shared/session-end.js";
import { Denied } from "../protocol.js";
import { running } from "../task-authority.js";
import type { Role } from "../task-protocol.js";
import { serveTasks } from "../task-socket.js";
import { createActionProvider } from "./actions/index.js";
import { Refusal } from "./actions/refusal.js";
import { createDeviceProvider, removalStore, type CredentialStore, type DeviceLog, type Discover } from "./devices/index.js";
import { createHost, type HostOptions, type Timers } from "./host/index.js";
import { serveLinkRequests } from "./host/relaunch.js";
import { createCoordinationTransport, createMessageProvider, type Barrier, type Route } from "./messages/index.js";
import { placeOf, type PlaceOf } from "./sessions/no-end.js";
import { createStateProvider, type SessionFacts } from "./state/index.js";
import { createTextLinks } from "./text-links.js";
import { createMachineChats, type MachineChats } from "./text/chats.js";
import { createOwnComputers } from "./text/own.js";
import { machineOfOperator } from "./text/own-frames.js";
import { createOwnTasks } from "./text/own-tasks.js";
import type { Stop } from "./text/client-frames.js";
import { createClientTransport } from "./text/client-transport.js";
import { createClientCalls } from "./text/clients.js";
import { createTextChannel } from "./text/index.js";
import { openRolePrompts } from "./text/role-prompts.js";
import { createKinds, routeText } from "./text/router.js";
import { createTextRules } from "./text/rules.js";
import { createDesk, type DeskOptions } from "./transfer/desk.js";
import { placesHere } from "./transfer/here.js";
import { openTransferLimit } from "./transfer/limit.js";
import { openNews } from "./transfer/news.js";
import { joinNews } from "./transfer/news-wake.js";
import { createReceived, type ReceivedOptions } from "./transfer/received.js";
import { createReceivedDesk } from "./transfer/received-desk.js";
import { createReceives } from "./transfer/receives.js";
import { createReader, type Reader } from "./transfer/reader.js";
import { createTransferRules } from "./transfer/rules.js";
import { createRunning, type RunningOptions } from "./transfer/running.js";
import { createWakes, holdLimits, totalLimits, wakeLimits } from "./wake/index.js";
import type { FindCodex } from "./wake/programs.js";

export type AssemblyOptions = Pick<HostOptions, "assets" | "port" | "bounds"> & {
  // Private directory of this workspace: the store, the sockets and the lock.
  stateDirectory: string;
  name: string;
  // This computer as the operator and other machines see it.
  machine: { name: string; platform: Machine["platform"] };
  // Absent: no listener for other machines, and no credential store but for unpairing.
  // The store has no default here, so only a caller that names one can reach it.
  pairing?: { address: string; credentials: CredentialStore; discover?: Discover; log?: (entry: DeviceLog) => void };
  // Without pairing: deletes the stored secret of a machine when the operator removes
  // trust in it or forgets it. It can read and write nothing, and no start uses it.
  unpairing?: Pick<CredentialStore, "delete">;
  // The Codex program that wakes a chat of Codex, by name or absolute path. It
  // has no default here, so only a caller that names one, or says how to find
  // one, can start it.
  codex?: string | FindCodex;
  // For the setup steps on the page. Given to the view and to nothing else.
  runsFrom?: WorkspaceView["runsFrom"];
  clock?: () => number;
  timers?: Timers;
  // Only for tests: other closed places, stand-ins, other limits, and somebody who stands between a transfer and the disk.
  files?: Partial<Pick<DeskOptions, "places" | "port" | "tell">> & { received?: Partial<Pick<ReceivedOptions, "program" | "limits">>; running?: Pick<RunningOptions, "limits" | "talk" | "pieces" | "wire">; reader?(real: Reader): Reader };
  // Shows a new sign-in link to the operator, where the service was started.
  // Called when somebody asked for one. Absent: nobody can ask.
  showLink?: (link: string) => void;
};
export type Assembly = Awaited<ReturnType<typeof assemble>>;

const loopback = "127.0.0.1";
const pairingOff = "Machine pairing is off. Start AgentRelay with --lan and the address of this computer to turn it on.";
const over = "The working session of this agent has ended. Extend it or start a new one.";
const everythingFrozen = "Everything is frozen. It is sent after you resume.";
const senderGone = "Not sent. The access of its sender was revoked.";
const readerGone = "Not sent. The working session of its reader is over for good. Send it to the new one if it still applies.";
const senderPaused = "Its sender is paused. It is sent after you resume that agent.";
const routeClosed = "Not sent. The access rules no longer let its sender write to this agent.";
const held = {
  paused: "This agent is paused. It is sent after you resume the agent.",
  usage: "This agent has used up its usage. It is sent after its client reports that there is some again.",
  untrusted: "The machine of this agent is not trusted now.",
  frozen: "The machine of this agent is frozen. It is sent after its operator resumes."
};
// Nothing that waits may keep a stopping process alive.
const systemTimers: Timers = {
  set: (run, ms) => setTimeout(run, ms).unref(),
  clear: handle => clearTimeout(handle as NodeJS.Timeout)
};

export async function assemble(options: AssemblyOptions) {
  const { stateDirectory, pairing, unpairing, timers = systemTimers } = options;
  // What was started, in order. A stop and a failed start undo it backwards.
  // Only the identity of this computer stays in the credential store when a
  // first start with pairing fails later on. The next start uses it.
  const started: (() => void | Promise<void>)[] = [];
  async function undo() {
    const problems: unknown[] = [];
    for (let stop; (stop = started.pop());) {
      // One part that cannot stop must not keep the others.
      try { await stop(); } catch (error) { problems.push(error); }
    }
    if (problems.length) throw problems[0];
  }

  try {
    // The private socket comes first. Whoever holds it owns the store.
    let self: string | null = null;
    let proven = (_machine: string) => false;
    // Nobody can start a session before these are set.
    let place: PlaceOf = () => "unknown";
    let channel: ReturnType<typeof createTextChannel> | undefined;
    let calls: ReturnType<typeof createClientCalls> | undefined;
    const service = await serveTasks(stateDirectory, {
      clock: options.clock, timers, machine: () => self, trusted: id => id === self || proven(id), placeOf: (asked, machine) => place(asked, machine),
      // A guest that comes before everything is ready tries again.
      text: { receive: (client, frame) => channel ? channel.receive(client, frame) : client.end(), left: client => channel?.left(client) }
    }).catch(error => {
      throw (error as NodeJS.ErrnoException).code !== "EADDRINUSE" ? error : Error(
        "The service of this workspace is already running. Stop it first, or use --link for a new sign-in link.");
    });
    started.push(service.close);
    const { db, tasks, sessions } = service;
    const { clock } = sessions;

    // Built before any client can connect, so each one gets its machine.
    const devices = createDeviceProvider({
      db, self: options.machine, address: pairing?.address ?? loopback,
      credentials: pairing?.credentials ?? removalStore(pairingOff, unpairing),
      clock, discover: pairing?.discover, log: pairing?.log,
      // Whoever takes them comes later. This computer offers them also while it receives from nobody, because the one that made the link
      // makes these connections too, whichever way the files go.
      files: true,
      schedule(run, ms) { const timer = timers.set(run, ms); return () => timers.clear(timer); }
    });
    started.push(() => devices.close());
    self = devices.list().find(machine => machine.host)!.id;
    proven = devices.proven.bind(devices);
    const guarded = sessions.guardDevices(tasks, devices, machine => own.leave(machine, [...new Set([...chats.sessionsOf(machine), ...sessions.withoutEndOn(machine)])]),
      (...approval) => own.approved(...approval));
    await devices.start();

    const primaryOf = db.prepare("SELECT session FROM task_primaries AS p JOIN task_grants AS g USING (session) " +
      `WHERE p.role=? AND g.role=p.role AND ${running("g.expires")}`);
    const endOf = db.prepare(`SELECT expires FROM task_grants WHERE session=? AND ${running()}`);
    const policy = db.prepare("SELECT frozen FROM task_policy");
    const isFrozen = () => policy.get()!.frozen !== 0;
    const isActive = (agent: string) => endOf.get(agent, clock()) !== undefined;
    // The same rule as for new work, and the freeze of another machine for its
    // own guests. Only the reason is worked out here.
    function holdOf(agent: string): keyof typeof held | null {
      const { session, usage, machine } = sessions.facts([agent]).get(agent)!;
      if (sessions.mayTakeWork(agent)) return machine !== null && channel?.isFrozen(machine) ? "frozen" : null;
      return session?.paused ? "paused" : usage && usage.limit !== null && usage.used >= usage.limit ? "usage" : "untrusted";
    }
    // Why a client gets no text and can send none. Read from the store each time.
    function stopOf(agent: string): Stop | null {
      if (!isActive(agent)) return { code: "expired", reason: over };
      if (isFrozen()) return { code: "frozen", reason: everythingFrozen };
      const code = holdOf(agent);
      return code && { code, reason: held[code] };
    }
    const kinds = createKinds(db);
    // The limits of another computer of the operator count for texts to and from it.
    const rules = createTextRules(db, (sender, reader, from, to) => {
      const machine = chats.machineOf(sender) ?? chats.machineOf(reader);
      return machine === null ? null : own.routeOf(machine, from, to);
    });
    const prompts = openRolePrompts(db);
    const primary = (role: Role) => { const row = primaryOf.get(role, clock()); return row ? String(row.session) : null; };
    // What the sessions, routes, tiers and pauses of this machine say about a stored text.
    function standingOf({ sender, agent, copy, role }: Route): Barrier | null {
      // A text for a role goes on waiting for the next session that holds it.
      const { from, to, route, pausedSender } = rules.standing(sender, agent, role);
      if (!to) return { state: "failed", reason: readerGone };
      if (sender === "operator") return null;
      // The copy goes to the orchestrator whatever the routes say.
      if (!copy) {
        if (!from) return { state: "failed", reason: senderGone };
        if (rules.judge(from, to, route)) return { state: "failed", reason: routeClosed };
      }
      return pausedSender ? { state: "held", reason: senderPaused } : null;
    }
    // Chats of paired machines. They have a session here as well, so every rule
    // above holds for them, and those of their own machine hold too.
    const own = createOwnComputers({
      db, devices, tasks, sessions: sessions.mirrored, rules, clock, timers,
      isOwnChat: session => kinds.of(session) === "client", joinedAs: key => calls?.shown().get(key)?.name, adopt: (...chat) => chats.adopt(...chat), sessionsOf: machine => chats.sessionsOf(machine), withoutEndOn: sessions.withoutEndOn,
      chatOf: session => chats.chatOf(session), dropped: sessions.dropRevoked, changed: sessions.changed
    });
    const ownTasks = createOwnTasks({
      devices, tasks, rules, kinds, own, stopOf, clock, timers,
      chatOf: session => chats.chatOf(session), isFrozen: machine => channel?.isFrozen(machine) ?? false
    });
    const chats: MachineChats = createMachineChats({
      db, devices, rules, kinds, own, ownTasks, stopOf, standingOf, primary, clock, timers, frozen: isFrozen,
      ownClaims: () => calls?.shown() ?? new Map(), isConnected: sessions.isConnected, connect: sessions.connect,
      // Its listeners below follow the sessions and build the view again.
      together: sessions.together, changed: sessions.changed
    });
    // Only once trust is known. Without it nobody there can work anyway. An approval that was
    // lost can be given again for the same key, so what he set for the chats there is kept.
    if (devices.capability().available) {
      sessions.endUntrusted(tasks, machine => { own.leave(machine, chats.sessionsOf(machine), true); });
      // Of a computer that is not paired any more nothing is kept.
      own.sync();
    }
    // A client has no kind before its session. One of another machine that is no chat there
    // is a guest, and one of this computer is known once it has said hello, which no guest can.
    place = (asked, machine) => placeOf("agent" in asked ? kinds.of(asked.agent) : asked.remoteChat ? "remote"
      : machine !== self ? "guest" : calls?.shown().has(asked.key) ? "client" : null, machine, self, own.agreed);
    // The stored mark counts here and not agreed(): without pairing no mark counts, and the
    // session still belongs to a computer of the operator. It can do nothing meanwhile.
    sessions.endStrays(tasks, machine => machine === self || devices.marked(machine), (machine, session) => { own.leave(machine, [session]); });
    const clients = createClientTransport({ stopOf, barrierOf: route => standingOf(route) ?? chats.arrival(route) });
    const text = createTextLinks({
      transport: createCoordinationTransport({ db, clock, timers }), clock, timers,
      endOf(agent) { const row = endOf.get(agent, clock()); return row ? { expires: row.expires as End } : null; },
      holdOf(agent) { const code = holdOf(agent); return code && held[code]; }
    });
    const transferLimit = openTransferLimit(db);
    const messages = createMessageProvider({
      db, transfers: transferLimit, transport: routeText({ kindOf: agent => machineOfOperator(agent) === null ? kinds.of(agent) : "remote", guests: text.transport, clients: clients.transport,
        remote: chats.transport }), clock, timers, primary, frozen: tasks.batch(tx => tx.policy().frozen),
      // A client joined on this computer. A guest can belong to a paired machine.
      isHere(agent) {
        const kind = kinds.of(agent);
        return kind === "client" || (kind !== "remote" && self !== null && sessions.facts([agent]).get(agent)?.machine === self);
      }
    });
    started.push(() => messages.close(), () => text.close());

    // What the chats here are to hear of their transfers. It waits beside the messages: the same check stops both, and one wake-up covers both.
    const news = openNews(db), waiting = joinNews({ messages, news, clock, isHeld: agent => stopOf(agent) !== null });
    const wakes = createWakes({
      db, clock, timers, messages: waiting, own, transport: clients, kinds, stopOf, chats: () => calls ?? null,
      ...options.codex === undefined ? {} : { codex: options.codex },
      nameOf: agent => sessions.facts([agent]).get(agent)?.name ?? null,
      // A view that cannot be rebuilt now is rebuilt later, and must not undo a wake.
      changed() { try { state.invalidate(); } catch { /* It stays marked. */ } }
    });
    started.push(wakes.close);

    // Files between this computer and others of the operator. Only the call of a joined chat asks for one, see files below.
    const keyOf = db.prepare("SELECT fingerprint FROM task_grants WHERE session=?");
    const places = options.files?.places ?? placesHere();
    const runningGrant = (session: string) => isActive(session) ? rules.grantOf(session) : null;
    const people: DeskOptions["people"] = {
      chat(session) { const grant = kinds.of(session) === "client" ? runningGrant(session) : null; return grant && { session, role: grant.role }; },
      held(session) {
        // First, because a pause ends a yes also during a freeze.
        if (sessions.facts([session]).get(session)?.session?.paused) return "paused";
        const code = stopOf(session)?.code;
        return code === undefined || code === "expired" ? null : code === "frozen" ? "frozen" : "other";
      },
      reader(session) {
        const machine = kinds.of(session) === "remote" ? chats.machineOf(session) : null;
        const grant = machine !== null && own.agreed(machine) ? runningGrant(session) : null;
        return grant && { session, role: grant.role, machine: machine!, key: String(keyOf.get(session)!.fingerprint) };
      },
      holder: primary, isKept: own.isKept,
      limit(from, to) {
        // chat() and reader() ask for running sessions too. This is a second look, for whoever asks only for the limit.
        const [one, other] = [runningGrant(from), runningGrant(to)];
        return !one || !other || rules.denial(one, other.role, to)?.code === "no_route" ? null : rules.limit(one, other);
      }
    };
    // Files from another computer. Nothing here touches the disk before the operator did something.
    const receives = createReceives({ db, devices, own });
    // Where chats work now, and where they said before that they do. The wakes keep those.
    const workedIn = db.prepare("SELECT folder FROM dash_wake_folders");
    const chatFolders = () => [...new Set([...calls?.workplaces() ?? [], ...workedIn.all()].map(({ folder }) => String(folder)))];
    const folder = createReceived({ db, places, clock, nearby: () => ({ approved: desk.view().approvedFolders.map(({ path }) => path), chats: chatFolders() }), ...options.files?.received });
    // One limit, one received folder and one reader for all that has to do with files, so nobody counts or decides beside them.
    const disk = createReader({ places }), reader = options.files?.reader?.(disk) ?? disk;
    const transferRules = createTransferRules({ devices, own, chats, rules, people, receives, limit: transferLimit, frozen: isFrozen, clock });
    const transfers = createRunning({
      db, tasks, clock, timers, machine: () => self!, devices, received: folder, disk: reader, ways: () => desk.ways, ...transferRules, limit: transferLimit, isOwn: machine => devices.marked(machine), news,
      changed() { try { state.invalidate(); } catch { /* It stays marked. */ } }, free: () => desk.goOn(), ...options.files?.running
    });
    const desk = createDesk({
      db, tasks, clock, timers, people, machine: () => self, places, disk: reader, port: options.files?.port ?? transfers.port, tell: options.files?.tell, news, limit: transferLimit,
      heard(session, message) {
        // It comes from the chat. One that is no number of a message was handed to nobody.
        try { return messages.wasHanded(message, session) ? messages.read(message)?.sender ?? null : null; } catch { return null; }
      },
      received: () => folder.setting().path, names: ids => [...namesOf(ids)].map(([id, name]) => ({ id, name })),
      changed() { try { state.invalidate(); } catch { /* It stays marked. */ } }
    });
    started.push(() => desk.close());
    const received = createReceivedDesk({
      received: folder, places, clock, accepted: desk.accepted, transfers: transfers.unnamed, changed() { try { state.invalidate(); } catch { /* It stays marked. */ } }
    });
    started.push(() => received.close());

    const actions = createActionProvider({
      db, tasks, sessions, devices: guarded, messages, waking: { ...wakes, most: wakeLimits.most, mostTotal: totalLimits.most, hold: holdLimits }, own, prompts, folders: desk.actions, transfers: transfers.cancel,
      receiving: { folder: received.actions, from: receives, limit: transferLimit, nameOf: id => devices.list().find(item => item.id === id)?.name ?? null },
      // A crash can leave a chat without its kind until its computer lists it again. One that
      // is connected has a kind or is a guest.
      isRemoteChat(agent) {
        const { machine, connected } = sessions.facts([agent]).get(agent)!;
        if (kinds.of(agent) === null && machine !== null && machine !== self && !connected) {
          throw new Refusal("forbidden", "It is not known now whether this chat joined on another computer. Look again once the chat is connected.");
        }
        return kinds.of(agent) === "remote";
      },
      isConnected: agent => sessions.facts([agent]).get(agent)!.connected,
      transfersOf: agent => desk.holding().get(agent) ?? 0,
      viewVersion: () => state.snapshot().version,
      // Taking access away comes first, so nothing before it can fail.
      invalidate() { sessions.dropRevoked(); followSessions(); state.invalidate(); }
    });
    function followSessions() {
      text.sweep();
      channel?.sync();
      wakes.review();
      desk.review();
      // Also in the middle of a step: what is undone with it was off by itself.
      receives.sweep();
      // What goes or comes stops now when something of the above ended it, and what only waited starts.
      transfers.review();
      desk.goOn();
    }
    // Commits that no operator action made. The state provider hears them too.
    // Trust can also change without one, and text to that machine follows it.
    started.push(sessions.onChange(followSessions), devices.onChange(followSessions));

    function sessionFacts(ids: readonly string[]) {
      const facts = sessions.facts(ids);
      const revoked = ids.filter(id => !facts.get(id)?.session);
      const past = revoked.length ? sessions.past(revoked) : new Map<string, never>();
      return new Map([...facts].map(([id, { name, machine, session, usage, state: held }]): [string, SessionFacts] => [id, {
        name, machine, usage, paused: session?.paused ?? null, limited: held === "usage limited",
        ...session && { expires: session.expires }, last: past.get(id) ?? null
      }]));
    }
    const namesOf = (ids: readonly string[]) => new Map([...sessions.facts(ids)]
      .flatMap(([id, { name }]) => name === null ? [] : [[id, name] as const]));
    const state = createStateProvider({
      workspace: { id: "ar3", name: options.name }, runsFrom: options.runsFrom, tasks, devices, messages, clock, timers,
      clients: { list: sessions.connected, onChange: sessions.onChange, awaySince: sessions.awaySince },
      sessionFacts, capabilities: actions.capabilities,
      // Nobody is connected before there are calls.
      claims: () => new Map([...calls?.shown() ?? [], ...chats.claims()]), sharedClaims: () => calls?.shared() ?? new Set(),
      kindOf: kinds.of, isUnlisted: chats.unlisted,
      noEnd: sessions.noEnd, wakes, own, holding: desk.holding, files: () => ({ ...desk.view(), received: received.view(), receives: receives.view(), transferLimit: transferLimit.view(), transfers: transfers.view(), recordVersion: desk.recordVersion() }), rolePrompts: () => ({ prompts: prompts.list(), bounds: rolePromptBounds }),
      history: { actions: query => actions.history(query, namesOf), identity: query => devices.history(query), wakes: wakes.history }
    });
    started.push(() => state.close());
    // Whether an agent can get text is part of the view and no delivery, so
    // the message provider announces only what else changed.
    text.transport.subscribe(event => { if (event.type === "route") state.invalidate(); });

    function attachText(agent: string, send: (packet: object) => boolean, closed?: () => void) {
      // Asked first, so an agent without a session is refused as before.
      // No guest has a session without an end, so this one began as a client.
      const session = endOf.get(agent, clock());
      if (session && (session.expires === null || !kinds.settle(agent, "guest"))) throw Error("This agent takes text as a client");
      const link = text.attach(agent, send, closed);
      // The agent can get text now, before its guest has said a word.
      state.invalidate();
      return link;
    }
    const activeOf = db.prepare(`SELECT fingerprint, session FROM task_grants WHERE ${running()} AND ` +
      "fingerprint IN (SELECT value FROM json_each(?))");
    calls = createClientCalls({
      messages, transport: clients, rules, kinds, stopOf, clock, timers,
      isGuest: client => channel!.isGuest(client),
      mayRead(key, id) {
        try { tasks.request(key, { op: "read", id }); return true; } catch (error) {
          if (error instanceof Denied) return false;
          throw error;
        }
      },
      // Another chat may be the one that a wake waited for. Paired machines hear of
      // it too.
      changed() { chats.sync(); state.invalidate(); wakes.review(); },
      wakes, prompts, factsOf(agent) {
        const { name, session } = sessions.facts([agent]).get(agent)!;
        // Paused on another computer of the operator counts like paused here.
        return { name, paused: (session?.paused ?? false) || (own.agent(agent).home?.paused ?? false) };
      },
      isOwn: own.agreed, isKept: own.isKept, machineOf: chats.machineOf, ownTasks,
      files: {
        ask: desk.ask, list: desk.ofChat.list, one: desk.ofChat.one, isOut: line => line.machine === self,
        // The same facts that the desk asks for before it looks at the disk: who asks, that he does not keep this chat here, who gets it, and the
        // role communication limit. A freeze or a pause is left out, because it passes. Receiving there is known only to that computer.
        takes: (from, to) => people.chat(from) !== null && !own.isKept(from) && people.reader(to) !== null && people.limit(from, to) !== null
      },
      news: { untold: news.untold, handed: news.handed, told: news.told, waitingFor: waiting.waitingFor },
      machineName: id => devices.list().find(item => item.id === id)?.name ?? null,
      lastOf: agent => sessions.past([agent]).get(agent) ?? null
    });
    // Guests are programs of their own. Nothing here starts one.
    channel = createTextChannel({
      devices, calls, chats, clock, timers, connect: sessions.connect, attach: attachText,
      frozen: isFrozen, freezeChanged: followSessions,
      agentsOf: keys => new Map(activeOf.all(clock(), JSON.stringify(keys)).map(row => [String(row.fingerprint), String(row.session)]))
    });
    chats.begin(messages, channel.isFrozen);
    started.push(channel.close);
    // What the last service could not finish: texts that the rules forbid now,
    // and the reasons of those that wait.
    messages.review(sender => !rules.grantOf(sender));
    for (const agent of messages.waiting().keys()) if (kinds.of(agent) === "client") clients.open(agent);
    wakes.review();
    receives.sweep();
    // Its stop is the first after that of the host, while everything that the end of its work writes to is still there.
    started.push(transfers.close);
    // Nobody waits for it, because macOS can hold the folder. No other computer counts for a transfer until it is done.
    void transfers.open().catch(() => { /* The page shows what stands still, and the next start tries again. */ });
    void received.open();
    void desk.open().catch(() => { /* The page says that a folder was not looked at. */ });

    // Last, so nobody is served before everything above is ready.
    const host = await createHost({
      state, actions, transfers: desk.pages, clock, timers: options.timers, stateDirectory,
      assets: options.assets, port: options.port, bounds: options.bounds
    });
    started.push(host.stop);
    const { showLink } = options;
    if (showLink) {
      const requests = await serveLinkRequests(stateDirectory, { clock, show: () => showLink(host.launch()) });
      started.push(requests.close);
    }

    let stopped: Promise<void> | undefined;
    return {
      origin: host.origin, port: host.port, launch: host.launch,
      // How many tasks were running when the last service ended.
      recovered: service.recovered,
      // The same parts for the channels to agents, which are no operator input.
      state, actions, tasks, sessions, devices, messages,
      attachText, files: desk, receives,
      // For the tests. Nothing that ships reads it. The very objects that are used here, and none of them holds a secret.
      transferParts: { own, chats, kinds, rules, people, limit: transferLimit, received: folder, transferRules, running: transfers },
      // When a text waits for a client, and what that client said about itself.
      onTextWaiting: clients.onWaiting, claimsOf: calls.claimsOf,
      // Repeated calls share one stop.
      stop: () => stopped ??= undo()
    };
  } catch (error) {
    await undo().catch(() => { /* The reason for the failed start counts. */ });
    throw error;
  }
}
