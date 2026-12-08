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

The side pane that Details or `/loadout` opens, with the pointer on two rows, and the row above
the message box:

![The side pane lists the last reply beside the whole chat, with a one-line description on the hovered row; the row above the message box names the last reply.](docs/img/loadout.svg)

The row shows up once a reply has used a skill, an MCP server or a subagent. Names that do not
fit become `+3`.

In the pane, "Last reply" lists what the reply used, most used first: a square in its kind's
colour, the name, the plugin that ships it in grey, and how often it ran. A grey line under a
row says what it was for in that reply (`Called search_items ×3`, or the task given to a
subagent), and built-in tools such as Bash and Read share one grey row. "This chat" groups
everything used so far by kind, then the plugins it came from. Each column opens with its
total and a bar split by kind. In a wide pane the two sit side by side.

Hover over any row for one sentence on what it is:

- a skill: its own description
- a subagent: the line Claude is given for that agent type
- a built-in tool: the first sentence of its description
- an MCP server or a plugin: a sentence Haiku writes from its tools and skills, once per server
  or plugin, then kept across sessions

Not shown: the desktop app's own `ccd_*` servers, and plugins that only run hooks, since those
make no tool call. `/clear` empties both lists. The mod runs in Claude Code only (desktop Code
tab, terminal, VS Code), not in the claude.ai chat.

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
