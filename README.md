# loadout

A Claude Code mod that shows which skills, plugins, MCP servers and subagents Claude used. A
row above the message box names what the last reply used, and `/loadout` opens a side pane with
the details and counts for the whole chat.

```text
/plugin install loadout --marketplace sanketkute/loadout
```

## Install

The line above goes at the prompt of a terminal session. From a shell:

```bash
claude plugin install loadout --marketplace sanketkute/loadout
```

In the desktop app, where `/plugin` does not run: click + next to the prompt box, then Plugins,
Add marketplace with `sanketkute/loadout`, then Add plugin.

## What it shows

The row above the message box after a reply, and the side pane that Details or `/loadout` opens,
with the pointer on one row:

![The row above the message box lists the last reply's skill, MCP server and subagent; the side pane shows them with counts for the chat.](docs/img/loadout.svg)

In the pane, each row of the last reply has a square in its kind's colour, its name, the plugin
that ships it in grey, and how often it ran. Hover over a row to see the skill's description,
the MCP tools Claude called (`Called search_items ×3`) or the task it gave the subagent.

Under "This chat", the bar splits every use by kind, and the rows below it count the skills, MCP
servers, subagents and plugins so far. Hover over one to see their names.

Counted:

- skills, whether typed as `/name`, run by Claude or preloaded into a subagent
- MCP tools, per server, with the name `/mcp` shows (`Zotero`, `Google Drive`)
- subagents started with the Agent tool, by type (`claude-code-guide`)

Built-in tools such as Read, Bash and Edit get one grey line under the last reply
(`Built-in: Bash ×4, Read`), not rows of their own. Not shown at all: the desktop app's own
`ccd_*` servers, and plugins that only run hooks, since those make no tool call. `/clear`
empties both lists. The mod runs in Claude Code only (desktop Code tab, terminal, VS Code), not
in the claude.ai chat.

## How it gets the list

Claude Code raises an event when a reply starts and ends, when a skill loads and before each
tool call. The mod's hooks count those per reply in the session's state, and the row and the
pane draw from that state.

## Folders

| Path | What is in it |
|---|---|
| `.claude-plugin/` | `plugin.json`, the mod's manifest; `marketplace.json`, which lets `/plugin install` find it here |
| `hooks/register.tsx` | the hooks, the row above the message box and the pane |
| `types/index.d.ts` | the shape of the state the hooks keep |
| `tests/` | tests run by `claude plugin test` |
| `docs/img/` | the picture of the row and pane, and `make_diagrams.py`, which draws it |

## Changing something

Check the manifest and hooks, then run the tests:

```bash
claude plugin validate .
```

```bash
claude plugin test .
```

Try a change in a terminal session that loads the mod from this folder and reloads it on save:

```bash
claude --plugin-dir .
```

For the desktop app, add this folder's absolute path to `CLAUDE_CODE_PLUGIN_DIRS` in the `env`
block of `~/.claude/settings.json` and start a new session.

To release, raise `version` in `.claude-plugin/plugin.json`, commit and push. Installs pick it up
with:

```bash
claude plugin update loadout
```

`docs/img/make_diagrams.py` draws the picture of the row and pane and needs `pip install fonttools`.
Change it there and run `python docs/img/make_diagrams.py`.
