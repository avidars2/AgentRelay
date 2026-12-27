# Diagrams

Four drawings of how AgentRelay works. Each one stands alone and follows the light or dark setting of your system. They show what is in `main`.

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
