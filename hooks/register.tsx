import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Reply, Use, UseKind } from '../types'

const PANE = 'loadout'
const TITLE = 'Skills & tools'
const COMMAND = 'loadout'

// Change a tag when its value's fields change: an earlier version's value,
// which outlives a reload, is then read as the initial one.
const pending = atom({ plugin: 'loadout', key: 'pending' } as const, [] as Use[], {
  shape: 'uses-2',
})
const reply = atom(
  { plugin: 'loadout', key: 'reply' } as const,
  { items: [], isRunning: false, builtins: {} } as Reply,
  { shape: 'reply-3' },
)
const total = atom({ plugin: 'loadout', key: 'total' } as const, [] as Use[], {
  shape: 'uses-2',
})
const labels = atom(
  { plugin: 'loadout', key: 'labels' } as const,
  {} as Record<string, string>,
  { shape: 'labels-1' },
)
const builtinTotal = atom(
  { plugin: 'loadout', key: 'builtinTotal' } as const,
  {} as Record<string, number>,
  { shape: 'counts-1' },
)
const about = atom(
  { plugin: 'loadout', key: 'about' } as const,
  {} as Record<string, string>,
  { shape: 'about-2' },
)

type Found = Omit<Use, 'count' | 'parts'> & { part?: string }

// ---------------------------------------------------------------------------
// Naming what was used

/** `mcp__<server>__<tool>` -> `[<server>, <tool>]`. */
const mcpOf = (tool: string): [string, string] | undefined => {
  const m = /^mcp__(.+?)__(.+)$/.exec(tool)

  return m?.[1] && m[2] ? [m[1], m[2]] : undefined
}

/** The desktop app's own servers (task list, panes, sessions): not the person's. */
const isInternal = (server: string) => server.startsWith('ccd_')

/** `plugin:thing` -> `plugin`; a plain name has none. */
const pluginOfName = (name: string): string | undefined =>
  name.includes(':') ? name.slice(0, name.indexOf(':')) : undefined

/** A plugin's server key is `plugin_<plugin>_<server>`; plugin names hold no `_`. */
const pluginOfServer = (key: string): string | undefined =>
  /^plugin_([^_]+)_/.exec(key)?.[1]

/** Parts kept per use: a subagent's tasks would otherwise grow without end. */
const MAX_PARTS = 6

const add = (list: readonly Use[], use: Found, by = 1): Use[] => {
  const { part, ...rest } = use
  const at = list.findIndex(one => one.kind === use.kind && one.name === use.name)
  const old = at === -1 ? undefined : list[at]
  const count = (old?.count ?? 0) + by
  const parts = { ...old?.parts }
  if (part) {
    const n = (parts[part] ?? 0) + by
    if (n > 0) parts[part] = n
    else delete parts[part]
    const keys = Object.keys(parts)
    // The oldest go first; the newest is kept.
    for (const k of keys.slice(0, Math.max(0, keys.length - MAX_PARTS))) delete parts[k]
  }
  if (count <= 0) return list.filter((_, i) => i !== at)
  const next: Use = { ...rest, ...old, count, parts }

  return at === -1 ? [...list, next] : list.map((one, i) => (i === at ? next : one))
}

const clean = (server: string): string =>
  server
    .replace(/^claude\.ai /, '')
    .replace(/^plugin:[^:]+:/, '')
    .replace(/_/g, ' ')

const fallbackLabel = (key: string): string => {
  const plugin = pluginOfServer(key)
  if (plugin) return clean(key.slice(`plugin_${plugin}_`.length))
  if (key.startsWith('claude_ai_')) return clean(key.slice('claude_ai_'.length))
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-/.test(key)) return 'Connector'

  return clean(key)
}

const labelOf = (use: Use, known: Record<string, string>): string => {
  if (use.kind === 'mcp') return known[use.name] ?? fallbackLabel(use.name)
  const prefix = `${use.plugin ?? pluginOfName(use.name)}:`

  return use.name.startsWith(prefix) ? use.name.slice(prefix.length) : use.name
}

/** `Bash ×3, Read` from name counts, most used first. */
const tally = (counts: Record<string, number>): string =>
  Object.entries(counts)
    .sort((a, b) => b[1] - a[1])
    .map(([name, n]) => (n > 1 ? `${name} ×${n}` : name))
    .join(', ')

/** The grey line under a row: what it was used for. */
const detailOf = (use: Use): string | undefined => {
  if (use.kind === 'skill') return undefined
  if (Object.keys(use.parts).length === 0) return undefined

  return use.kind === 'mcp'
    ? `Called ${tally(use.parts)}`
    : Object.keys(use.parts).reverse().join(' · ')
}

// ---------------------------------------------------------------------------
// Learning names and descriptions

let isLearning = false

/** Learns the names /mcp shows for servers, once per unknown server. */
async function learnLabel($: EngineInterface, key: string) {
  if (isLearning || pluginOfServer(key)) return
  const known = await read($, labels)
  if (known[key] !== undefined) return
  isLearning = true
  try {
    const usage = await $.session.usage({ breakdown: 'summary' })
    const learned: Record<string, string> = {}
    for (const tool of usage.context?.breakdown?.mcpTools ?? []) {
      const server = mcpOf(tool.name)?.[0]
      if (server) learned[server] = clean(tool.serverName)
    }
    // A server the breakdown does not list keeps its fallback, so it is asked once.
    learned[key] ??= fallbackLabel(key)
    await update($, labels, old => ({ ...old, ...learned }))
  } catch {
    // The fallback label stands.
  } finally {
    isLearning = false
  }
}

/** A description cut to its first sentence, for a one-line card. */
const firstSentence = (text: string): string => {
  const one = text.replace(/\s+/g, ' ').trim()
  const end = one.search(/[.!?](\s|$)/)
  const sentence = end === -1 ? one : one.slice(0, end + 1)

  return sentence.length > 160 ? `${sentence.slice(0, 157).trimEnd()}…` : sentence
}

/** The key a description is kept under: `skill:pdf`, `mcp:zotero`, `plugin:prisma`. */
const aboutKey = (kind: UseKind | 'plugin' | 'tool', name: string) => `${kind}:${name}`

/** Keeps a description for this session, and across sessions in the store. */
async function remember($: EngineInterface, key: string, text: string) {
  if (!text) return
  await update($, about, old => (old[key] === text ? old : { ...old, [key]: text }))
  try {
    const kept = ((await $.store.get('about')) ?? {}) as Record<string, string>
    if (kept[key] !== text) await $.store.set('about', { ...kept, [key]: text })
  } catch {
    // The session keeps it; the next one asks again.
  }
}

/** Learns a skill's description from the slash-command list, once per skill. */
async function learnAbout($: EngineInterface, skill: string, plugin: string | undefined) {
  const key = aboutKey('skill', skill)
  if ((await read($, about))[key] !== undefined) return
  try {
    const short = plugin && skill.startsWith(`${plugin}:`) ? skill.slice(plugin.length + 1) : skill
    const commands = await $.command.list()
    const found =
      commands.find(c => c.name === skill) ??
      commands.find(c => c.name === short && (plugin === undefined || c.plugin === plugin))
    if (found?.description) await remember($, key, firstSentence(found.description))
  } catch {
    // No description; the row shows no card.
  }
}

// What is being described by the model right now, so each is asked once.
const describing = new Set<string>()

/**
 * Asks a small model for one sentence on what an MCP server or a plugin does,
 * from its tools' and skills' own descriptions: neither has a line of its own.
 * Asked once, then kept across sessions.
 */
async function describe($: EngineInterface, kind: 'mcp' | 'plugin', name: string, label: string) {
  const key = aboutKey(kind, name)
  if (describing.has(key) || (await read($, about))[key] !== undefined) return
  describing.add(key)
  try {
    const [tools, commands] = await Promise.all([$.tool.list(), $.command.list()])
    const prefix = kind === 'mcp' ? `mcp__${name}__` : `mcp__plugin_${name}_`
    const parts = [
      ...tools.filter(t => t.name.startsWith(prefix))
        .map(t => `- tool ${t.name.slice(t.name.lastIndexOf('__') + 2)}: ${firstSentence(t.description)}`),
      ...(kind === 'plugin'
        ? commands.filter(c => c.plugin === name).map(c => `- skill or command ${c.name}: ${firstSentence(c.description)}`)
        : []),
    ].slice(0, 25)
    if (parts.length === 0) return
    const what = kind === 'mcp' ? `the MCP server "${label}"` : `the Claude Code plugin "${label}"`
    const reply = await $.model.complete({
      model: 'haiku',
      maxTokens: 60,
      system:
        'You write one plain sentence of at most 16 words saying what a software component lets ' +
        'Claude do. Start with a verb. No preamble, no quotes, no name of the component.',
      prompt: `What does ${what} do? What it offers:\n${parts.join('\n')}`,
    })
    if (reply.isAnswered) await remember($, key, firstSentence(reply.text))
  } catch {
    // No card for it this session.
  } finally {
    describing.delete(key)
  }
}

// Skills Claude is running through the Skill tool right now. Their own
// skill.prompt is not counted again (and an engine plugin may skip it).
const runningSkills = new Map<string, number>()
const mark = (name: string, by: number) => {
  const n = (runningSkills.get(name) ?? 0) + by
  if (n > 0) runningSkills.set(name, n)
  else runningSkills.delete(name)
}

// Built-in tools of the running reply, counted here and written once when it
// ends: a write per call would hold up every Read and Bash and redraw the pane.
let builtinsNow: Record<string, number> = {}

// ---------------------------------------------------------------------------
// The look borrows the rail's own Context section: small squares in one hue
// per kind, figures on the right.

/** One hue per kind, mid-tones that hold on light and dark alike. */
const HUE: Record<UseKind, string> = { skill: '#d97757', mcp: '#6a9bcc', agent: '#9b87c9' }
const KIND_PLURAL: Record<UseKind, string> = { skill: 'Skills', mcp: 'MCP servers', agent: 'Subagents' }
const KINDS: readonly UseKind[] = ['skill', 'mcp', 'agent']
/** Plugins and built-in tools have no kind of their own: two greys. */
const PLUGIN_HUE = '#b5b2a8'
const BUILTIN_HUE = '#8f8f8f'
/** The bar's empty track, and a hovered row's tint: grey at low opacity, for light and dark. */
const TRACK = '#80808033'
const HOVER = '#8080801a'
/** From this many cells wide, the last reply and the chat sit side by side. */
const TWO_COLUMNS = 70
const COLUMN_GAP = 4
const SQUARE = '■'
/** Space between the names in the row above the prompt. */
const GAP = '   '
/** The dock width the pane asks for, in cells: a request the app may not grant. */
const DOCK_COLUMNS = 96

const openPane = ($: EngineInterface) => $.ui.open({ id: PANE, title: TITLE, columns: DOCK_COLUMNS })

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: COMMAND,
      description: 'Show the skills, plugins, MCP servers and subagents used in this chat',
    })
    // A session that ended mid-reply would otherwise stay "in progress".
    builtinsNow = {}
    await update($, reply, r => ({ ...r, isRunning: false }))
    // Descriptions learned in earlier sessions.
    try {
      const kept = ((await $.store.get('about')) ?? {}) as Record<string, string>
      await update($, about, old => ({ ...kept, ...old }))
    } catch {
      // Learned again as things are used.
    }
    // Built-in tools describe themselves: keep each one's first sentence.
    try {
      const tools = (await $.tool.list()).filter(t => !t.mcp && t.description)
      await update($, about, old => {
        const merged = { ...old }
        for (const t of tools) merged[aboutKey('tool', t.name)] ??= firstSentence(t.description)

        return merged
      })
    } catch {
      // Built-in rows show no description.
    }

    return next(e)
  })

  // Claude is offered each subagent type with its own one-line listing: keep it.
  on('agent.offer', async ($, e, next) => {
    const key = aboutKey('agent', e.agent)
    const text = firstSentence(e.description)
    if ((await read($, about))[key] !== text) void remember($, key, text)

    return next(e)
  })

  on('command.run', { command: COMMAND }, async $ => {
    const opened = await openPane($)

    return { text: opened.isPlaced ? `Opened ${TITLE}.` : `${TITLE} could not open: ${opened.reason}` }
  })

  // -------------------------------------------------------------------------
  // Counting

  // A reply starts: what was heard before it (a typed /skill) is its own.
  on('turn.start', async ($, e, next) => {
    if (e.agentId !== undefined) return next(e)
    builtinsNow = {}
    let before: Use[] = []
    await update($, pending, list => {
      before = list

      return []
    })
    await update($, reply, () => ({ items: before, isRunning: true, builtins: {} }))

    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    if (e.agentId === undefined) {
      const builtins = builtinsNow
      await Promise.all([
        update($, reply, r => ({ ...r, isRunning: false, builtins })),
        update($, builtinTotal, old => {
          const merged = { ...old }
          for (const [name, n] of Object.entries(builtins)) merged[name] = (merged[name] ?? 0) + n

          return merged
        }),
      ])
    }

    return next(e)
  })

  // Skills typed as /name or preloaded into a subagent; the Skill tool's
  // runs are counted at tool.call.
  on('skill.prompt', async ($, e, next) => {
    if (runningSkills.has(e.skill)) return next(e)
    const plugin = e.pluginName ?? pluginOfName(e.skill)
    const use: Found = { kind: 'skill', name: e.skill, plugin }
    const { isRunning } = await read($, reply)
    if (plugin) void describe($, 'plugin', plugin, plugin)
    const description = e.frontmatter?.description
    await Promise.all([
      isRunning
        ? update($, reply, r => ({ ...r, items: add(r.items, use) }))
        : update($, pending, list => add(list, use)),
      update($, total, list => add(list, use)),
      typeof description === 'string'
        ? remember($, aboutKey('skill', e.skill), firstSentence(description))
        : learnAbout($, e.skill, plugin),
    ])

    return next(e)
  })

  on('tool.call', async ($, e, next) => {
    const tool = String(e.tool)
    let use: Found | undefined
    let skill: string | undefined
    if (e.tool === 'Skill') {
      skill = e.skill.replace(/^\//, '')
      use = { kind: 'skill', name: skill, plugin: pluginOfName(skill) }
      void learnAbout($, skill, use.plugin)
    } else if (e.tool === 'Agent') {
      const name = e.subagent_type ?? 'general-purpose'
      use = { kind: 'agent', name, plugin: pluginOfName(name), part: e.description }
    } else {
      const mcp = mcpOf(tool)
      if (!mcp) {
        // A built-in tool: counted in memory, written when the reply ends.
        builtinsNow = { ...builtinsNow, [tool]: (builtinsNow[tool] ?? 0) + 1 }

        return next(e)
      }
      if (isInternal(mcp[0])) return next(e)
      const server = mcp[0]
      use = { kind: 'mcp', name: server, plugin: pluginOfServer(server), part: mcp[1] }
      void learnLabel($, server).then(async () => {
        const label = (await read($, labels))[server] ?? fallbackLabel(server)
        await describe($, 'mcp', server, label)
      })
    }

    // Counted while the tool runs, not before it: the call waits for nothing.
    const found = use
    if (found.plugin) void describe($, 'plugin', found.plugin, found.plugin)
    const recorded = Promise.all([
      update($, reply, r => ({ ...r, items: add(r.items, found) })),
      update($, total, list => add(list, found)),
    ]).catch(() => undefined)
    if (skill) mark(skill, 1)
    let ran: Awaited<ReturnType<typeof next>>
    try {
      ran = await next(e)
    } finally {
      if (skill) mark(skill, -1)
    }
    try {
      await recorded
      if (ran.deny !== undefined) {
        await Promise.all([
          update($, reply, r => ({ ...r, items: add(r.items, found, -1) })),
          update($, total, list => add(list, found, -1)),
        ])
      }
    } catch {
      // A count may be off by one; the tool call itself stands.
    }

    return ran
  }).catch(($, e, next) => next(e))

  // /clear starts a new chat in the same session.
  on('session.end', async ($, e, next) => {
    if (e.reason === 'clear') {
      builtinsNow = {}
      await Promise.all([
        update($, pending, () => []),
        update($, reply, () => ({ items: [], isRunning: false, builtins: {} })),
        update($, total, () => []),
        update($, builtinTotal, () => ({})),
      ])
    }

    return next(e)
  })


  // -------------------------------------------------------------------------
  // The row above the prompt: the last reply at a glance. It stays away until
  // a reply has used a skill, an MCP server or a subagent.

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const [last, known] = await Promise.all([read($, reply), read($, labels)])
    if (e.props.hasSurvey || last.items.length === 0) return next(e)

    const { Box, Text, Button } = $.ui.resolve(e)
    // As many names as the row holds, whole; the rest as "+3".
    let budget = e.props.bodyColumns - 24
    const shown: Use[] = []
    for (const use of byCount(last.items)) {
      const cost = labelOf(use, known).length + 5 + (use.count > 1 ? String(use.count).length + 2 : 0)
      if (cost > budget && shown.length > 0) break
      shown.push(use)
      budget -= cost
    }
    const rest = last.items.length - shown.length

    return (
      <Box gap={2}>
        <Box gap={1} flexShrink={1}>
          <Text dimColor>{last.isRunning ? 'This reply' : 'Last reply'}</Text>
          <Text wrap="truncate-end">
            {shown.map((use, i) => (
              <Text key={`${use.kind}:${use.name}`}>
                {i > 0 ? GAP : ''}
                <Text color={HUE[use.kind]}>{SQUARE} </Text>
                {labelOf(use, known)}
                {use.count > 1 && <Text dimColor> ×{use.count}</Text>}
              </Text>
            ))}
            {rest > 0 && <Text dimColor>{GAP}+{rest}</Text>}
          </Text>
        </Box>
        <Button key="details" plain dimColor label="Details" onPress={() => void openPane($)} />
      </Box>
    )
  })

  // -------------------------------------------------------------------------
  // The pane, in the app's own text so it takes the rail's font and size:
  // the last reply beside the whole chat when wide, above it when narrow.
  // Only the squares and the bars are drawn, as small vector leaves.

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const [last, all, known, descriptions, chatBuiltins] = await Promise.all([
      read($, reply),
      read($, total),
      read($, labels),
      read($, about),
      read($, builtinTotal),
    ])
    const { Box, Text } = $.ui.resolve(e)
    const Svg = e.surface === 'desktop' || e.surface === 'mobile' ? $.ui.resolve(e).Svg : undefined
    const columns = e.props.bodyColumns
    const isWide = columns >= TWO_COLUMNS
    // About how many cells a column holds; the layout itself splits the pane.
    const columnWidth = isWide ? Math.floor((columns - COLUMN_GAP) / 2) : columns
    // Cells left for a hover line after the square, name, gaps and count; the
    // line is cut there too, so it ends with an ellipsis rather than mid-letter.
    const aboutRoom = (r: Line) =>
      columnWidth - (markWidth + 1) - r.name.length - (r.aside ? r.aside.length + 3 : 0) - 2 - r.figure.length - 3
    // The square and the space after it, in cells; rows under a group header
    // start where the header's name does.
    const markWidth = Svg ? 2 : 1
    // Two equal columns that fit the pane, whatever a cell measures: each
    // starts from nothing and grows to half.
    const columnSize = isWide
      ? { flexGrow: 1, flexShrink: 1, width: 0, minWidth: 0 }
      : { width: '100%', minWidth: 0 }

    const mark = (hue: string | undefined, alt: string) => (
      <Box width={markWidth} flexShrink={0}>
        {hue && (Svg ? <Svg source={markSvg(hue)} alt={alt} width={11} height={11} /> : <Text color={hue}>{SQUARE}</Text>)}
      </Box>
    )

    // A row: square, name, its plugin in grey, the count on the right. Hovered,
    // it tints and its one-line description shows between name and count.
    // Every box that may shrink says so (minWidth 0, overflow hidden): a long
    // line is then cut at its own column, never pushed into the next one.
    const row = (r: Line) => (
      <Box key={r.key} flexDirection="column" paddingX={1} marginX={-1} minWidth={0}
           hover={{ backgroundColor: HOVER }}>
        <Box gap={1} minWidth={0}>
          {mark(r.hue, r.kindName ?? r.name)}
          <Box flexGrow={1} flexShrink={1} minWidth={0} overflow="hidden" gap={2}>
            <Box flexShrink={0}>
              <Text>
                {r.name}
                {r.aside && <Text dimColor> · {r.aside}</Text>}
              </Text>
            </Box>
            {r.about && (
              <Box display="none" hover={{ display: 'flex' }} flexShrink={1} minWidth={0} overflow="hidden">
                <Text dimColor wrap="truncate-end">
                  {fit(r.about, aboutRoom(r))}
                </Text>
              </Box>
            )}
          </Box>
          <Box flexShrink={0}>
            <Text dimColor>{r.figure}</Text>
          </Box>
        </Box>
        {r.detail && (
          <Box paddingLeft={markWidth + 1} minWidth={0} overflow="hidden">
            <Text dimColor wrap="truncate-end">
              {r.detail}
            </Text>
          </Box>
        )}
      </Box>
    )

    // A column opens with a grey label, its total and a bar of what made it.
    const head = (label: string, calls: number, segments: Segment[]) => (
      <Box flexDirection="column">
        <Box justifyContent="space-between" gap={2}>
          <Text dimColor>{label}</Text>
          {calls > 0 && <Text dimColor>{calls === 1 ? '1 call' : `${calls} calls`}</Text>}
        </Box>
        {Svg && calls > 0 && (
          <Box paddingTop={1}>
            <Svg source={barSvg(segments)} alt={segments.map(s => `${s.n} ${s.label}`).join(', ')} height={4} />
          </Box>
        )}
      </Box>
    )

    const lineOf = (use: Use, key: string, withMark = true): Line => {
      const label = labelOf(use, known)

      return {
        key,
        hue: withMark ? HUE[use.kind] : undefined,
        kindName: KIND_PLURAL[use.kind],
        name: label,
        aside: use.plugin && use.plugin !== label ? use.plugin : undefined,
        figure: String(use.count),
        about: descriptions[aboutKey(use.kind, use.name)],
      }
    }
    const uses = (list: readonly Use[]) => list.reduce((n, u) => n + u.count, 0)
    const sum = (counts: Record<string, number>) => Object.values(counts).reduce((a, b) => a + b, 0)
    const segmentsOf = (list: readonly Use[], builtins: Record<string, number>): Segment[] => [
      ...KINDS.map(kind => ({ hue: HUE[kind], label: KIND_PLURAL[kind], n: uses(list.filter(u => u.kind === kind)) })),
      { hue: BUILTIN_HUE, label: 'built-in tool calls', n: sum(builtins) },
    ]

    // -- The last reply
    const replyBuiltins = sum(last.builtins)
    const replyCalls = uses(last.items) + replyBuiltins
    const replyRows = byCount(last.items).map(use => ({ ...lineOf(use, `last:${use.kind}:${use.name}`), detail: detailOf(use) }))
    if (replyBuiltins > 0) {
      replyRows.push({
        key: 'last:builtin',
        hue: BUILTIN_HUE,
        kindName: 'Built-in tools',
        name: 'Built-in tools',
        figure: String(replyBuiltins),
        detail: tally(last.builtins).replace(/, /g, ' · '),
        aside: undefined,
        about: undefined,
      })
    }
    const replyColumn = (
      <Box key="reply" flexDirection="column" {...columnSize}>
        {head(last.isRunning ? 'This reply' : 'Last reply', replyCalls, segmentsOf(last.items, last.builtins))}
        <Box flexDirection="column" paddingTop={1}>
          {replyRows.length === 0 ? <Text dimColor>Nothing yet</Text> : replyRows.map(row)}
        </Box>
      </Box>
    )

    // -- The whole chat, grouped by kind, most used first
    const groupOf = (key: string, hue: string, title: string, figure: number, children: Line[]) => (
      <Box key={key} flexDirection="column">
        {row({ key: `${key}:head`, hue, name: title, figure: String(figure) })}
        {children.map(row)}
      </Box>
    )
    const plugins = [...new Set(all.flatMap(u => (u.plugin ? [u.plugin] : [])))]
    const groups = [
      ...KINDS.flatMap(kind => {
        const list = byCount(all.filter(u => u.kind === kind))
        if (list.length === 0) return []

        return [groupOf(`chat:${kind}`, HUE[kind], KIND_PLURAL[kind], uses(list),
          list.map(u => lineOf(u, `chat:${kind}:${u.name}`, false)))]
      }),
      ...(plugins.length > 0
        ? [groupOf('chat:plugins', PLUGIN_HUE, 'Plugins', plugins.length, plugins.map(plugin => ({
            key: `chat:plugin:${plugin}`,
            name: plugin,
            figure: String(uses(all.filter(u => u.plugin === plugin))),
            about: descriptions[aboutKey('plugin', plugin)],
          })))]
        : []),
      ...(sum(chatBuiltins) > 0
        ? [groupOf('chat:builtin', BUILTIN_HUE, 'Built-in tools', sum(chatBuiltins),
            Object.entries(chatBuiltins).sort((a, b) => b[1] - a[1]).map(([name, n]) => ({
              key: `chat:tool:${name}`,
              name,
              figure: String(n),
              about: descriptions[aboutKey('tool', name)],
            })))]
        : []),
    ]
    const chatCalls = uses(all) + sum(chatBuiltins)
    const chatColumn = (
      <Box key="chat" flexDirection="column" {...columnSize}>
        {head('This chat', chatCalls, segmentsOf(all, chatBuiltins))}
        <Box flexDirection="column" paddingTop={1} gap={1}>
          {groups.length === 0 ? <Text dimColor>Nothing yet</Text> : groups}
        </Box>
      </Box>
    )

    return (
      <Box flexDirection={isWide ? 'row' : 'column'} gap={isWide ? COLUMN_GAP : 2} width="100%" minWidth={0}>
        {replyColumn}
        {chatColumn}
      </Box>
    )
  })
}

// ---------------------------------------------------------------------------
// The pane's parts

type Line = {
  key: string
  hue?: string
  kindName?: string
  name: string
  aside?: string
  figure: string
  detail?: string
  about?: string
}

type Segment = { hue: string; label: string; n: number }

/** A text cut to a number of cells, with an ellipsis; nothing when there is no room. */
const fit = (text: string, room: number) =>
  room < 8 ? '' : text.length <= room ? text : `${text.slice(0, room - 1).trimEnd()}…`

/** Most used first; ties keep the order they were first used in. */
const byCount = (list: readonly Use[]): Use[] => [...list].sort((a, b) => b.count - a.count)

/** A kind's square, as the rail draws its own: 11 px, corners rounded by 2. */
const markSvg = (hue: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="11" height="11" viewBox="0 0 11 11">` +
  `<rect width="11" height="11" rx="2" fill="${hue}"/></svg>`

/** A bar split by kind, stretched to its row: square cuts, 2 px gaps, 6 px at least. */
const barSvg = (segments: readonly Segment[]) => {
  const W = 1000
  const used = segments.filter(s => s.n > 0)
  const sum = used.reduce((a, s) => a + s.n, 0)
  const room = W - 6 * (used.length - 1)
  const widths = used.map(s => Math.max(12, (s.n / sum) * room))
  const scale = room / widths.reduce((a, b) => a + b, 0)
  let x = 0
  const rects = used.map((s, i) => {
    const w = (widths[i] ?? 0) * scale
    const rect = `<rect x="${x.toFixed(1)}" width="${w.toFixed(1)}" height="4" fill="${s.hue}"/>`
    x += w + 6

    return rect
  })

  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="4" viewBox="0 0 ${W} 4" preserveAspectRatio="none">` +
    `<rect width="${W}" height="4" fill="${TRACK}"/>${rects.join('')}</svg>`
  )
}
