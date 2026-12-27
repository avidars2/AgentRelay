# Guides for a host

Each host has a page here, titled with its name, such as "Heroku guide". [The guide for every host](../deploy.md) says
what to do. The page of a host says how it is done there.

The [Heroku guide](heroku.md) is the pattern. A new guide has these headings, in this order:

| Heading | What it has to say |
| --- | --- |
| In an emergency | The commands that [recovery](../recovery.md) needs, first on the page: Stop the relay, Start the relay again, Look at the log, Look at the name and the certificate, Remove the app |
| Whom you trust | How you sign out of the host on your computer |
| What you need | The kind of account, the plan and its price, the programs |
| What ... offers | An answer to each line of [what the host has to offer](../deploy.md#what-the-host-has-to-offer), and the host's rules about proxy services and about load and security tests |
| 1 to 9 | The numbers and names of the steps in the general guide. Each begins with a link to that step and does not repeat it. A step without anything to do at the host says so |
| What it costs in ... | What the host counts, and what the relay uses when it is always awake |
| Stop it for good | What stops the relay, and what looks like a stop and is none |
| Remove everything | The host's part of the general steps |
| Put another build on the host | The host's part of the general steps |
| What nobody has tried | A numbered list of all statements about the host: where each comes from, and what settles it. The part "For the recovery" has those that only recovery needs |

Rules for all of them:

- A statement about the host that nobody has tried has the mark **[not tried]** and its number. A number never changes
  its meaning, because other pages point to it.
- Say "not known" where the host's pages do not say it.
- Take commands from the host's own pages, with made-up names. No account, address or key of anybody belongs here.

Then add the guide to the [list](../deploy.md#guides-for-a-host), add its link after each step there, and add its links
in [recovery](../recovery.md) beside those of the others.
