# Product usage data and diagnostics

This page is about the builds of [github.com/rockface-dev/t3code](https://github.com/rockface-dev/t3code), an unofficial fork of T3 Code. "We" are the people who maintain that fork, not T3 Tools. This page says what the app sends us, [which other servers it asks](#other-servers-the-app-asks), [what our T3 Connect server records](#what-t3-connect-records), and [what you can ask us to do](#your-data).

Our newer builds show other names: T3 Code is **Ship Different** there, and T3 Connect is **Ship Different Connect**. This page uses the original names, as our other help pages do.

Choose **Off**, **Minimal** (the default), or **Full** for telemetry. Usage events do not include prompts, responses or file contents. You can include conversation text in an [agent feedback](#agent-feedback) report that you preview and approve.

Change the level in **Settings → General → Privacy & telemetry** in the web and desktop apps. Settings lists a computer only when its level differs from this device. This fork has no mobile app. On a phone you use the web app, which has the same setting.

## Levels

- **Minimal** sends [individual usage events](#what-minimal-sends) with hashed IDs.
- **Full** adds [custom model names and more diagnostics](#what-full-adds), such as crash and performance reports. A custom model name [can reveal a private deployment](#what-full-can-reveal). Full takes effect as soon as you select it.
- [**Off**](#turning-telemetry-off) stops usage events, automatic error reports and agent feedback delivery. T3 Code sends no event when you turn telemetry off. It does not change [what T3 Connect records](#what-t3-connect-records) on our server.

### What Minimal sends

- **App and host:** app version, release channel, operating system, CPU architecture, WSL distribution family (such as Ubuntu or "other"), server mode, and client type.
- **Clients:** surface (web, desktop, mobile, or CLI), app version, operating system, browser name, device type, whether the web app came from our web address or from your own server, how the client connects, how a new thread gets its workspace, and the number of threads and projects. A mobile app would add the device model and the major version of its system; this fork has none.
- **Turns:** provider, catalog model name, reasoning effort, service tier, permission and interaction mode, how the turn started (for example scheduled or by a subagent), outcome, duration, token counts, and how often it was continued, was restarted or used subagents.
- **Tools and features:** names of T3 tools that agents call, how the call was made, its outcome, error code and duration, and the provider, model and modes of the agents on both sides; delegated task results; some feature names; and the outcome of ChatGPT sign-in and account transfer, with the number of ChatGPT accounts and connections.
- **Links:** hashed IDs that link an install to its devices and T3 Connect account. See [Identifiers](#identifiers).

Each event has its own ID and timestamp. Minimal omits custom model names. No level sends repository names. A model name is sent when T3 Code's bundled catalog has it, or when the provider's own list has it and you sign in to the vendor directly: a personal Google account or Gemini API key for Antigravity, a ChatGPT or OpenAI API key account for Codex, a Claude subscription or Anthropic API key for Claude. A direct sign-in can list early-access models, and their names are then sent. Any other model appears as `custom:<driver>`, for example `custom:codex`. This covers a custom endpoint or gateway, a cloud deployment such as Bedrock, Gemini Enterprise or Agent Platform, and a sign-in that T3 Code cannot identify. Grok Build, Kiro and Muse Code have no bundled catalog, so they use the provider's own list in the same way.

### What Full adds

- Custom model names, after filtering.
- Provider sign-in type (such as a Claude plan, an API key or a custom endpoint), the number of provider instances, and the provider drivers you enabled.
- Names of settings you changed from their default, never their values. This includes the Labs features you turned on.
- How many tool calls of each kind a turn made: commands, file changes, file searches, web searches, subagents, and other tools. Never a command or a file path.
- How many times a turn used each tool from a fixed list: the built-in tools of a provider, such as Read and Grep, and T3 Code's own tools. Every other tool is counted together as "other". Full never sends the name of an MCP server or of a custom tool.
- The version of the provider CLI, when it is a plain version number.
- Time to first output, how long the database took to open at startup, and event-loop stall signals with memory use.
- A summary of slow operations, at most once every 6 hours: how many app requests and Git operations ran, their typical and slowest times, the 10 slowest of each by name, and the size of the database file. Live updates that stay open are not counted. The names are the names of the operations in T3 Code's code. The summary has no arguments, paths, branch names or SQL.
- A count each time a provider process stops by itself during a turn, with the provider name.
- A count when the desktop window's process dies or the server did not stop cleanly, with a reason from a fixed list. T3 Code sends at most one of these an hour for each.
- The result of a server update: committed, rolled back or failed, with the two version numbers.
- Automatic error reports: the error class or failure code, up to 8 T3 Code source file names with line numbers, a fingerprint, and a repeat count. Reports about a provider run add the provider and model. Reports never include the error message or the full stack.

## Identifiers

Usage events use pseudonymous IDs.

- **Install ID.** When telemetry is enabled, each server or desktop install creates a random ID in the `anonymous-id` file in its state directory (`~/.t3/userdata/anonymous-id` by default). Events carry a SHA-256 hash of it. Anyone with the raw ID and the stored events can match them.
- **Device and account IDs.** As a client connects, it can give the host hashes of a random device ID and the signed-in T3 Connect account ID. The web and desktop apps do this only when their telemetry is on. The host sends them on only at Minimal or Full. A host can also read its own linked account. The host sends these hashes to ingest only in a link event. Our ingest server drops them: they are neither stored nor passed on. This has been so since 22 December 2026. From 27 November to 22 December 2026 it passed them on, so a link event from those weeks can still hold a hashed device or account ID until it expires.

The install ID links usage events from one install over time. Events since 22 December 2026 hold no device or account hash, so on their own they do not link one install to another or to an account. But an older link event holds the same install ID as that install's later events. Until the old event expires, those later events can still be matched to the hash in it. T3 Code does not use your Claude, OpenAI, or other provider account to identify you.

## What Full can reveal

A custom model name can reveal a private deployment, an internal proxy, or a company name. T3 Code filters out URLs, spaces, unusual characters and common token and email patterns. When it recognizes a local model path, it keeps only the file name. Filtering cannot catch every sensitive value. Treat the name as sent.

If this is sensitive, keep Minimal or choose Off.

## How your choice applies

Your choice is saved on this device. T3 Code also writes it to each connected host that you can change and that is not locked. Settings lists a host when its level differs from this device.

- **Lowering** applies at once to those hosts. Later, a device with the lower choice also lowers a host when it connects, unless the host has a newer choice. This uses the time of each choice, so device clocks can change the result. A tie goes to the more private level.
- **Choosing Full** applies immediately to this device and to your connected computers that are below Full. If one of them is Off, T3 Code asks first, and only the computers you select change. A host that connects later keeps its level. To include it, apply Full again.
- **Raising to Minimal** asks first, and applies only to the hosts you select. Hosts you did not select keep their level. Lowering this device never raises a host that is lower, unless you select it.
- **Not changed:** read-only connections, offline hosts, hosts locked by an [environment variable or managed policy](#environment-variables-and-managed-policies), and hosts too old for the three levels. When T3 Code asks you to confirm a change, it lists each with the reason. Change a read-only host on the host itself. Old hosts ignore the saved choice, so turn them off with an environment variable. A host that keeps its level also keeps what this device told it when it connected (its hashed ID, app version and operating system, and at Full the names of its Labs toggles) until this device connects again.
- **Paused hosts:** a desktop app sends nothing until your login shell answers (see [below](#environment-variables-and-managed-policies)). Settings shows it as paused with its saved choice. Full does not raise it, and a raise to Minimal does not select it by default.
- **Failed saves:** a host that does not accept the change is listed as not changed. If this device cannot save a lower level, it uses the lower level until you reload or restart the app, and you can apply the level again to retry. If it cannot save a higher level, no host is raised.
- **Unreadable settings:** if a saved choice exists but cannot be read when T3 Code starts, T3 Code uses Off until it can. A server that is running keeps the last level it read.

## Turning telemetry off

T3 Code saves Off on this device and sends the setting to [connected computers you can change](#how-your-choice-applies). Each device or host that applies Off stops sending telemetry, drops queued events and cancels retries. Turning telemetry back on does not send the discarded events.

Requests already in progress can finish. Off does not:

- [delete data already sent](#your-data),
- stop your own [OpenTelemetry export](#export-diagnostics-to-your-own-opentelemetry-receiver) or local logs,
- stop [agent activity](#agent-activity-for-mobile-notifications), which has its own setting,
- stop traffic that features need: requests to your providers, T3 Connect, and [what the app fetches from other servers](#other-servers-the-app-asks),
- change [what T3 Connect records](#what-t3-connect-records) when you use it.

## Environment variables and managed policies

These take precedence over the saved setting and lock it. In the desktop app and in a browser opened from that server, Settings then shows the locked level, cannot change it, and names what locks it. That device also sends nothing above the locked level to other computers it connects to. The lock stays on that computer: it is not saved as your choice and does not change other computers.

- **Server / CLI:** set `T3CODE_TELEMETRY_TIER=off|minimal|full`, `T3CODE_TELEMETRY_ENABLED=false`, or `DO_NOT_TRACK=1` before starting. Precedence: managed policy, then `DO_NOT_TRACK`, then `T3CODE_TELEMETRY_ENABLED=false`, then `T3CODE_TELEMETRY_TIER`, then `T3CODE_TELEMETRY_ENABLED=true`, then CI detection, then the saved setting. An unknown `T3CODE_TELEMETRY_TIER` value means Off. `T3CODE_TELEMETRY_ENABLED=true` turns a saved Off into Minimal. CI environments (`CI`, `GITHUB_ACTIONS`, `GITLAB_CI`, `JENKINS_URL`, and others) default to Off unless one of the two T3 Code variables is set.
- **Desktop app:** set the variables in your login shell profile (macOS and Linux) or PowerShell profile (Windows), then restart the app. The app sends no telemetry until it reads them from your own login shell: `SHELL`, or your account's login shell when `SHELL` is not set. Another shell can supply `PATH`, but it does not end the wait. If your shell fails or never answers, telemetry stays paused. Check that Settings shows the level as locked. With the WSL backend on Windows, the app passes the variables to WSL once, when it starts the backend, and does not wait for your PowerShell profile. Set them as Windows user environment variables instead.
- **Managed policy:** administrators can set `"telemetry": false` in [managed policy](./managed-policy.md#other-capabilities) for servers and desktop apps.

Builds from before the three levels ignore the saved setting. Use `T3CODE_TELEMETRY_ENABLED=false` for those.

## Separate diagnostics

- **Connection traces.** T3 Code can send timings of its connection steps to whoever runs its T3 Connect server. Our builds are made without an address to send them to, so they send none.
- **Mobile crash reports.** This fork has no mobile app, so we receive no crash reports or traces from phones.

## Other servers the app asks

The app asks some servers for things it needs, also while you do nothing. These requests carry no prompts, code or files. But each server sees your IP address, as any website does. The telemetry level does not change this.

- **Sign-in code.** The desktop app and the web app load code from Clerk, our sign-in service, each time they start, also when you have no account. No setting stops this.
- **Updates.** Our releases are at GitHub. The desktop app asks there for a new version when it starts and about every hour. The updater it uses adds a random ID, made once for each install, to that request. It is not the [install ID](#identifiers), and we do not see it. T3 Code's background service also asks about every hour, on a machine that is [always on](./updating.md). To stop the desktop app's question, start it with `T3CODE_DISABLE_AUTO_UPDATE=1`. We see only how often each file was downloaded.
- **Model list and provider versions.** About every hour, the server on your computer fetches our list of model names from GitHub. It also asks for the newest version of each provider program that you have installed and turned on: at npm, at GitHub or at the provider. To stop both, turn off **Settings → Maintenance → Provider update checks**.
- **Prices.** When T3 Code works out what your usage costs, it fetches a public price list from GitHub, normally at most once a day. The switch above does not stop this.
- **Spelling.** The Linux desktop app downloads the spelling dictionaries for your system's languages from Google, whose servers hold them for Chromium. The request names the language, not what you write. No setting stops this.
- **T3 Connect, only while you use it.** The tunnel program comes from Cloudflare's releases at GitHub. Every five minutes, your computer checks that its T3 Connect address answers. When the tunnel starts, or when that address is not found, it asks Cloudflare's public DNS server (1.1.1.1) about it.

What you connect or open yourself, such as a provider, a code host or a web page, is asked directly.

## Where data goes and how long we keep it

- **Current builds** send usage events to `ingest.shipdifferent.dev/v2/events` by default, a server that we run. (`T3CODE_TELEMETRY_HOST` sends them to another server instead; what follows does not apply there.) The app keeps only the fields allowed for each event and level before it sends them. The ingest server keeps no copy of an event. It passes each event it accepts to PostHog (US cloud) without your IP address or your request's headers, such as the user agent, turns off PostHog's location lookup, and asks PostHog not to create or update person profiles. Near and above a daily limit for all users together, it drops events. An agent feedback report's text is passed on as you approved it. Our network provider (Cloudflare) and the ingest server see your IP address to deliver requests and to limit abuse; it is not passed on. The server's own log has one line for each request, with counts and the result. Cloudflare keeps it for up to 7 days and adds which web address on our server was asked for. The log holds no IP address, no browser name and no install ID.
- **Older builds** of this fork send to an earlier endpoint of the same server, which handles their events the same way.
- **Usage events** are kept in PostHog for 2 years after the time of the event, the retention period of our PostHog project. PostHog deletes expired events in periodic batches, so removal can take longer. PostHog's own backups of event data are kept for about two weeks, and an expired or deleted event stays in them until they expire. We keep no separate list that links installs to devices or accounts.
- **PostHog** stores the usage events for us. No build of this fork sends events to PostHog directly.
- **T3 Connect** records are described in the next section.

## What T3 Connect records

T3 Connect is the optional service that lets your other devices reach your computer. We run its server, called the relay. The telemetry level does not change what it records. This section names what says something about you or your computer. Entries also have technical IDs, key fingerprints and times that belong to them; these are not listed one by one.

Your prompts, answers and files do not pass through the relay. They go through a Cloudflare tunnel, and [Cloudflare can read them](./faq.md#does-my-code-go-to-t3-servers). Webhooks are the one exception, [described below](#webhooks).

### Request logs

For each request to the relay, a log holds:

- the time, how long it took, the web address that was asked for, the result, and what went wrong if something did,
- your account ID, and the IDs of the computer, thread or webhook that the request is about,
- your computer's T3 Connect address, the local address and port T3 Code listens on, and its T3 Code version,
- when you connect a computer: whether you chose the tunnel and notifications,
- where the request entered Cloudflare's network: the continent. Logs from before 02:14 UTC on 25 December 2026 also hold the country and the data center; they expire by 24 January 2027.

These logs are stored at Axiom, in the United States, and expire after 28 days. Since 1 December 2026 they leave out your IP address and your browser's name (the user agent). Logs from before that day also hold both; they expire by 28 December 2026.

The relay also writes messages about its work and about errors. They can name your account ID and your computer's ID. Cloudflare adds the web address that was asked for, in which it blanks out what looks like a key. It keeps the messages of about one request in a hundred, for up to 7 days.

### Database

The relay's database is at PlanetScale, in the United States.

- **A computer you connected.** Your account ID; the computer's ID, name and public key; its T3 Connect address, its tunnel and the tunnel's key (encrypted); its local address and port; a hash of the key it signs in with; and your choices for it. Kept until you deregister the computer. Then the tunnel and its entry go at once, and the rest after about 30 days. If Cloudflare does not remove the tunnel at that moment, these entries stay until you run `t3 connect unlink` again or write to us.
- **A request to add a computer.** The computer's ID, name, public key, operating system, processor type and T3 Code version; the country, city and network operator the request came from; a hash of the email address it was sent to; a keyed hash of the network address; and the ID of the account that approved it. Kept until 7 days after the request or its approval expires, so for at most about three weeks.
- **Your email addresses, as hashes.** Your account ID and a hash of each verified address, to find the requests that were sent to you. Kept for about 15 minutes.
- **Agent activity, only if it is on.** For each thread: project title, thread title, model name, a link to the thread, the time of the last change, and its status with a fixed line of text, such as "Approval needed" or "The agent run failed." No messages, but a thread title can repeat words from one. Kept for about 30 minutes after the thread finishes or fails, otherwise for about 24 hours after the last change.
- **Protection against copied requests.** A fingerprint of the key your device signs with, and a one-time number. Kept for minutes.
- **Mobile app: nothing.** The relay's software has a part for a mobile app, which would store device names, push tokens and a record of notifications. None of our apps uses it, and it held no entries on 24 December 2026.

A hash of an email address does not show the address, but somebody who already knows an address can check whether it matches.

PlanetScale also makes backups, and the daily one is kept for 30 days. What was deleted stays in the backups until they expire.

### Webhooks

A webhook address for a scheduled task points to the relay, which passes each request on to your computer. The logs hold its size and result, not its content or its secret.

If you turn on **Settings → Sharing & access → Hold webhooks while offline**, the relay stores a request at Cloudflare when it cannot reach your computer: its content, the rest of its web address with the webhook's own token, and its headers, which can include the sender's signature or authorization, but not cookies. It stays until your computer takes it or for about 24 hours. After that, only your computer's T3 Connect address stays there. Turning the setting off deletes what is stored. Cloudflare's storage can be put back to any point in the last 30 days, so it can be recovered for that long.

### Your sign-in account

Clerk runs the sign-in for us. The app contacts it [at every start](#other-servers-the-app-asks), also when you have no account. For an account, Clerk keeps your email address, your password if you set one, and the devices you are signed in on, with their IP address and rough location.

### Who can read these records

We can, and so can the AI agents that we use to run the service. What an agent reads also goes to the company whose AI model it uses, and it stays in the record of that agent's work. We keep those records on our own computers and do not delete them on a schedule. We read what the service records to find and fix faults and to answer your requests. The companies named above store them for us, under their own terms.

### What you can do about it

- **Do without T3 Connect.** Pair your devices with the computer itself, over your own network, Tailscale or SSH. A direct route that T3 Code found through T3 Connect still signs in through the relay, until you choose **Pair directly** on it ([how](./remote-access.md#reach-one-machine-several-ways)).
- **Keep agent activity off:** [Publish agent activity](#agent-activity-for-mobile-notifications).
- **Deregister a computer:** open your account menu, then **T3 Connect → Deregister**, or run `t3 connect unlink` on the computer. If the command says that the relay's record was not revoked, you are not signed in there: it only switched T3 Connect off on that computer. Then use the account menu, or run `t3 connect login` and try again.
- **Ask us** for a copy or for deletion ([below](#your-data)).

Deleting your sign-in account deletes it at Clerk only. The relay is not told about it, so its entries for your computers stay. Before you delete it, deregister your computers, or write to us and we delete the entries. Once the account is gone, we can no longer find them by your email address.

## Your data

Email [privacy@shipdifferent.dev](mailto:privacy@shipdifferent.dev) to ask us for a copy of your data or to delete it. Include:

- for usage events: the contents of the `anonymous-id` file from each computer that runs T3 Code,
- for T3 Connect: the email address you sign in with.

We use the first to find your usage events and the second to find your account's entries in the relay's database and logs. A copy leaves out keys, tokens and their hashes. We cannot take single entries out of the request logs, the backups or our agents' work records; the first two expire as described above. Agent feedback reports carry neither, so we may not be able to find those.

Your mail reaches us through Cloudflare, which forwards it to a maintainer's mailbox at Google. It stays there until we delete it. We note each request in our work log, which is private and stored at GitHub: the date, what we did and, for usage events, the hash of your install ID. After a deletion in T3 Connect, the relay's database keeps your account ID and the time as the record of it.

## Agent feedback

Ask your agent to report a T3 Code bug or missing capability to us. Choose how reports are sent in **Settings → Maintenance → Agent feedback**.

- **When I ask** (default) shows you a report when you ask for one. Nothing is sent until you approve it.
- **Off** disables feedback tools and `t3 feedback`.
- **Automatic** also lets agents report T3 Code problems on their own. These reports can include the problem kind, tool or command name, error code, provider, and model. They exclude report and conversation text. This mode enables `t3 feedback` CLI reporting (up to 10 reports per hour).

A report you approve contains what the agent expected, what happened, and any workaround (up to 300 characters each), plus an outline of recent turns without their text. If you select **Include the conversation**, it also contains up to 16 KB of conversation text. A report sent without a card contains only the problem kind, the tool or command name, the error code when known, and the provider and model.

Before saving a report, T3 Code tries to remove your home folder, username, hostname, workspace paths, branch, project title, Git remotes, and secret-like strings. This is best effort, so read the preview. Reports are sent without your install ID or host details.

T3 Code keeps a copy of each report on your machine. See them with `t3 feedback list [--json]`. Reports leave your machine only while telemetry is Minimal or Full. When it is Off, the card says the report was not sent.

## Agent activity for mobile notifications

**Settings → Sharing & access → Publish agent activity** sends project and thread titles, model names, and turn status to the [T3 Connect relay](#database), which T3 Code's mobile app would show as [notifications and live activities](./mobile-notifications.md). This fork has no mobile app, so it starts switched off, and you can leave it off. Older builds switched it on when you connected a computer: look at the switch there. This is not telemetry, and the telemetry level does not change it.

## Export diagnostics to your own OpenTelemetry receiver

This sends traces, metrics, and logs to a receiver that you run. It is separate from T3 Code telemetry, and Off does not stop it.

Open **Settings → Maintenance → Diagnostics** (per environment), enter OTLP HTTP endpoints (for example `http://localhost:4318/v1/traces`), save, and restart the server. Use **Test** to check the connection.

`T3CODE_OTLP_*_URL` and the standard `OTEL_EXPORTER_OTLP_*` variables override saved settings. For auth and protobuf, use `T3CODE_OTLP_HEADERS` / `T3CODE_OTLP_PROTOCOL=http/protobuf` or the standard `OTEL_EXPORTER_OTLP_*` equivalents.

Saved endpoints are sent without headers. For a receiver that needs auth headers, set its endpoint with `T3CODE_OTLP_*_URL` plus `T3CODE_OTLP_HEADERS`, or with `OTEL_EXPORTER_OTLP_ENDPOINT` / `OTEL_EXPORTER_OTLP_<SIGNAL>_ENDPOINT` plus the matching `OTEL_EXPORTER_OTLP_[<SIGNAL>_]HEADERS`.

<!-- Written by fork/apply.ts in place of upstream's page b1dc3f357ef4c9cb745ce79eb9da119e18f9249b. -->
