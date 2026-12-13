# Reading the panel with an AI assistant

The panel answers the [Model Context Protocol](https://modelcontextprotocol.io), so an assistant such
as Claude Code can look at your applications when you ask it why a deployment failed or which
certificate expires next. It reads; it cannot deploy, delete or change anything.

## Connect

1. Open **Access keys** in the panel and create a key. Owners and admins can.
2. Copy it. It is shown once: the panel stores a SHA-256 of the key, not the key.
3. Give it to the assistant. For Claude Code the panel shows the whole command:

   ```sh
   claude mcp add --transport http enerthya https://panel.example.com/api/mcp \
     --header "Authorization: Bearer enerthya_…"
   ```

Any client that speaks MCP over HTTP and lets you set a header works the same way. A client that can
only sign in through OAuth cannot connect: the panel does not offer that.

The address comes from `BETTER_AUTH_URL`. A panel bound to loopback is only reachable by an assistant
on the same machine. Over plain http the key can be read on the way, and the page says so.

## What it can read

A key opens the organization it was created in and no other.

| Tool | Answers with |
|---|---|
| `list_applications` | every application, its last deployment and the one running now |
| `get_application` | settings, domains, the **names** of the variables, the last deployments |
| `list_deployments` | deployments, newest first, by application or state |
| `get_deployment` | state, the reason it failed, the services of a stack, the end of its log |
| `read_application_output` | the last lines the running container printed |
| `list_domains` | every address, what is wrong with it, when its certificate expires |
| `list_databases` | managed databases, their backup schedule and latest backup |
| `list_backups` | backups of one database and when each was verified |

A log answer holds at most 500 lines and 40,000 characters, counted from the end, and says how many
lines it left out.

## What to know before creating a key

- **Logs are read as they were written.** The panel never hands out the value of a variable, a
  database password or a deploy key. If an application or a build prints one into its log, the
  assistant sees it, and so does the company that runs the assistant.
- **A log can talk back.** Anyone who can make your application print text can put sentences in front
  of the assistant. The panel tells it to treat logs as data, which helps and guarantees nothing. Be
  careful with an assistant that also has tools that change things.
- **Every key expires**, after 7, 30, 90 or 365 days. Removing one stops it at the next request.
- **A key belongs to a membership.** When the person who created it leaves the organization, their
  keys go with them.
- One key may make 120 requests a minute. An organization may have 20 keys.
