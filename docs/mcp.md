# Using the panel with an AI assistant

The panel answers the [Model Context Protocol](https://modelcontextprotocol.io), so an assistant such
as Claude Code can look at your applications when you ask it why a deployment failed or which
certificate expires next. If you allow it, it can also deploy an application and roll it back.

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

## What it can do, if you allow it

A key only reads unless **Can deploy and roll back** was ticked when it was created. A key that has it
gets the action tools below and a read-only drill:

| Tool | Does |
|---|---|
| `deploy_application` | starts a deployment with the settings the application has in the panel |
| `roll_back_application` | goes back to the previous version that reached running |
| `restore_application_backup` | queues a restore of a finished application backup over its data folders (not managed databases); needs a key that can deploy/rollback and `confirm: true` |
| `drill_application_backup` | read-only check: restores a finished backup's stored archive into throwaway volumes and compares every folder; never touches the application |
The action tools are the same buttons the panel has, with the same checks: one deployment at a time
in the organization, and the new version has to answer before the old one stops. The drill only
writes a result on the backup row. On top of that:

- One key starts at most 10 of them an hour.
- The deployment log begins with the name of the key that asked for it.
- The permission follows the person: if the one who created the key stops being an owner or admin, the
  key goes back to reading.
- The action tools are marked as replacing something, which a client such as Claude Code uses to ask
  you before it calls them. That question is the client's, not the panel's: do not tell it to stop
  asking. The drill is read-only and does not need that question.

A rollback brings back the image, not the data. No key deletes anything, changes a setting or reads a stored
secret.

## What to know before creating a key

- **Logs are read as they were written.** The panel never hands out the value of a variable, a
  database password or a deploy key. If an application or a build prints one into its log, the
  assistant sees it, and so does the company that runs the assistant.
- **A log can talk back.** Anyone who can make your application print text can put sentences in front
  of the assistant. The panel tells it to treat logs as data, which helps and guarantees nothing. Be
  careful with an assistant that also has tools that change things, this panel's included: give it a
  key that can deploy only when you need one, with a short life.
- **Every key expires**, after 7, 30, 90 or 365 days. Removing one stops it at the next request.
- **A key belongs to a membership.** When the person who created it leaves the organization, their
  keys go with them.
- One key may make 120 requests a minute. An organization may have 20 keys.
