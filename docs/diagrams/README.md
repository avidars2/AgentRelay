# Diagrams

Nine drawings of how AgentRelay works. Each one stands alone and follows the light or dark setting of your system. Three show work that is on its own branch and not in `main` yet: the two about a remote browser and the one about file sharing. The drawing of the whole system marks that work with dashed boxes.

## Why AgentRelay keeps a task list

<img src="why-a-task-list.svg" width="600" alt="Three chats, an orchestrator, a builder and a reviewer, and you in the dashboard reach AgentRelay, a service on your computer. The service checks every step and writes it to a task list stored on disk. An example task, Update the user guide, has four versions: created, offered, accepted and started. The list is stored so that you can see who does what, it survives a restart, an approval counts for one exact version, a repeat counts once, and you can look back later.">

A chat can close or restart at any time. So AgentRelay writes every task to a list on your computer: who directs it, who took it on, and each step since. You see the list in the dashboard, and a chat sees only the tasks that concern it.

## How a message wakes an idle chat

<img src="how-a-message-wakes-a-chat.svg" width="600" alt="Chat A sends a message. The service checks it, stores it and wakes chat B with a fixed notice. Chat B calls inbox and gets the message. Its reply is stored, and chat A gets a notice. A message waits while the wake limit is reached, while the chat is paused or everything is frozen, or while waking is off. It fails after two hours. It is refused and not stored when the chain limit is reached or the rules do not let chat A write.">

The message itself stays with the service until chat B asks for it. A chat has to be connected to be woken, and its working session has to be running. The numbers are the ones a new workspace starts with, and you can change them under Agents.

## What tiers A, B and C allow

<img src="what-the-tiers-allow.svg" width="600" alt="Three nested boxes. Tier A allows no work without asking. Tier B holds tier A and adds research, documentation, edits, builds, commits, security work and handing a task to a builder. Tier C holds tier B and adds push and merge. At every tier you approve deploy and destructive work and confirm the result, and a task that spends or uploads does not start. The strictest of three tiers counts: the directing chat, the builder, and the limit between their roles.">

A tier says which work a chat may do without asking you. AgentRelay checks it for tasks. When one chat asks another for something in a message, the tier is an instruction, and nothing in AgentRelay stops a chat that ignores it. What your client allows is a separate setting, and a tier never adds to it.

## The life of a working session

<img src="the-life-of-a-working-session.svg" width="600" alt="You start a working session with a role, a tier, and an end between 30 minutes and 7 days or no end. While it runs you can pause and resume it, or set a new end. It expires when its end is reached, and you can extend it. If you revoke it, its access is gone for good. The chat leaves the list by itself when nothing holds it, or you remove it. Tasks, stored messages and History stay.">

A working session is the time in which a chat may take part, and only you start one. Pausing does not stop the clock. If you revoke a session while a task is running, the outcome of that task is unknown until you settle it.

## How a remote browser connects

<img src="remote-browser-path.svg" width="600" alt="A remote browser, for example on a phone, and the service at the machine both connect to a relay on a server that you run. The relay serves the page and passes sealed bytes on that it cannot read. You add a browser at the machine: it shows a one-time link, you open it on the phone and create a passkey, and you confirm that both show the same fingerprint. Revoke all ends access for every browser, a removal for one, and five wrong passwords for the browser they came from. One-time keys to come back from afar are planned.">

Remote access is off until you turn it on. It is built on its branch and was tried on one computer, not yet with a real host or a phone. A browser without a passkey uses a password that you set at the machine. The computer at home has to be on, awake and running the service.

## What a remote browser may do

<img src="remote-browser-proof.svg" width="600" alt="Free from a remote browser are seeing the workspace, writing messages, everyday tasks, rejecting, freezing, pausing, revoking and lowering a tier or a limit. A proof is needed to approve, confirm a result, resume, set a later end or no end, raise an agent from tier A to B, send a task to a builder of tier C, let stopped agents go on and remove an old chat. Only at the machine you start a session for a new client, raise to tier C, raise a limit, change roles and trust a computer. A proof is a touch of the passkey, or the password in a browser without one. For five minutes at first it covers some other actions too. A browser that is signed out can stop nothing.">

The service checks every action again, so a changed page cannot allow itself more. A free message wakes a chat within its wake limit and lifts no limit. This is built on its branch and was tried on one computer, not yet with a real host or a phone.

## How a file goes to your other computer

<img src="file-sharing.svg" width="600" alt="You approve a folder on the computer that sends and switch receiving on at the other. A chat asks to send a file or a folder, and it is checked. You are asked at tier A or when a file is outside an approved folder. The files go in pieces into a small folder of their own inside the received folder. When everything is there and was compared, the transfer gets its final name in one step. A freeze or a pause holds a transfer. Cancelling it, revoking a chat or switching receiving off ends it. After 100 transfers in a row no new one starts until you let the chats go on.">

This is how file sharing is being built, on its own branch. The parts and their rules are there, but the program does not connect them yet, so no chat can send a file. Two real computers were not tried, and Windows was not either.

## An example: an instruction that has to be corrected

<img src="worked-example.svg" width="600" alt="Four steps. First, a builder reports revision A for the task Update the user guide. Second, the change is merged as revision B, which contains A, and the orchestrator has not read the report yet. Third, the orchestrator tells a second builder to work only if it has exactly revision A. That builder has B, so it would stop although its files are right. Fourth, the instruction is corrected to revision B. AgentRelay stores the correction as a new version of the task. If the second builder had not accepted the task, it is offered again. If it had accepted, it cannot start before it has acknowledged the change. If it had started, you settle what the old work did before it can start again.">

This is an example, and there is no record of AgentRelay handling such a case with real chats. The rules for a corrected task are tested with made-up tasks. AgentRelay does not compare the revisions in your repository, so a chat or you must notice that the instruction is wrong.

## AgentRelay in one drawing

<img src="the-whole-system.svg" width="600" alt="On your computer, Claude Code, Codex and Antigravity each hold a chat with a role and a tier in a working session. Each client starts a connector for its chat, and the connector connects to the AgentRelay service. The service keeps the task list and the messages. You use the dashboard in your browser. A link goes from the service to the service of a paired machine, which has its own chats and connectors. Dashed, because they are not in main yet: a remote browser that reaches the service through a relay, and file sharing between your computers.">

Everything here except the dashed boxes is in main. The roles and tiers are examples, and a chat in any of the three clients can have any role. The link is there only when the operators of both computers trust the other one, and its automated tests run two services on one computer. With two real computers it was tried once by hand, a Mac and a Windows laptop.
