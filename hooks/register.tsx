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
const about = atom(
  { plugin: 'loadout', key: 'about' } as const,
  {} as Record<string, string>,
  { shape: 'about-1' },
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
  }
  if (count <= 0) return list.filter((_, i) => i !== at)
  const next: Use = { ...rest, ...old, count, parts }

  return at === -1 ? [...list, next] : list.map((one, i) => (i === at ? next : one))
}

const bump = (counts: Record<string, number>, name: string): Record<string, number> => ({
  ...counts,
  [name]: (counts[name] ?? 0) + 1,
})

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

/** What the row shows on hover. */
const detailOf = (use: Use, skills: Record<string, string>): string | undefined => {
  if (use.kind === 'skill') return skills[use.name]
  if (Object.keys(use.parts).length === 0) return undefined

  return use.kind === 'mcp'
    ? `Called ${tally(use.parts)}`
    : Object.keys(use.parts).join(' · ')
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
    await update($, labels, old => ({ ...old, ...learned }))
  } catch {
    // The fallback label stands.
  }
  isLearning = false
}

/** Learns a skill's description from the slash-command list. */
async function learnAbout($: EngineInterface, skill: string, plugin: string | undefined) {
  const known = await read($, about)
  if (known[skill] !== undefined) return
  try {
    const short = plugin && skill.startsWith(`${plugin}:`) ? skill.slice(plugin.length + 1) : skill
    const commands = await $.command.list()
    const found =
      commands.find(c => c.name === skill) ??
      commands.find(c => c.name === short && (plugin === undefined || c.plugin === plugin))
    if (found?.description) await update($, about, old => ({ ...old, [skill]: found.description }))
  } catch {
    // No description; the row shows none on hover.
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

// ---------------------------------------------------------------------------
// The look borrows the rail's own Context section: a thin segmented bar over
// a legend of small squares, with the figures on the right.

/** One hue per kind, mid-tones that hold on light and dark alike. */
const HUE: Record<UseKind, string> = { skill: '#d97757', mcp: '#6a9bcc', agent: '#9b87c9' }
const KIND_PLURAL: Record<UseKind, string> = { skill: 'Skills', mcp: 'MCP servers', agent: 'Subagents' }
const KINDS: readonly UseKind[] = ['skill', 'mcp', 'agent']

/** A hovered row's tint: grey at low opacity, on light and dark themes. */
const QUIET = '#8080801a'
/** The square of a row with no kind of its own. */
const NEUTRAL = '#8080807a'
/** The widest the pane's list grows, in cells. */
const COLUMN = 44
const SQUARE = '■'
/** Space between the names in the row above the prompt. */
const GAP = '   '

/** The bar under "This chat": one segment per kind, by how often each was used. */
const barSvg = (all: readonly Use[]): string => {
  const W = 400
  const sums = KINDS.map(kind => all.filter(u => u.kind === kind).reduce((n, u) => n + u.count, 0))
  const sum = sums.reduce((a, b) => a + b, 0)
  let x = 0
  const segments = KINDS.flatMap((kind, i) => {
    const n = sums[i] ?? 0
    if (sum === 0 || n === 0) return []
    const w = Math.max(4, (n / sum) * W)
    const rect = `<rect x="${x.toFixed(1)}" width="${Math.max(0, w - 2).toFixed(1)}" height="4" rx="2" fill="${HUE[kind]}"/>`
    x += w

    return [rect]
  })

  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="4" viewBox="0 0 ${W} 4" ` +
    `preserveAspectRatio="none"><rect width="${W}" height="4" rx="2" fill="#8080802e"/>` +
    `${segments.join('')}</svg>`
  )
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: COMMAND,
      description: 'Show the skills, plugins, MCP servers and subagents used in this chat',
    })

    return next(e)
  })

  on('command.run', { command: COMMAND }, async $ => {
    const opened = await $.ui.open({ id: PANE, title: TITLE })

    return { text: opened.isPlaced ? `Opened ${TITLE}.` : `${TITLE} could not open: ${opened.reason}` }
  })

  // -------------------------------------------------------------------------
  // Counting

  // A reply starts: what was heard before it (a typed /skill) is its own.
  on('turn.start', async ($, e, next) => {
    if (e.agentId !== undefined) return next(e)
    const before = await read($, pending)
    await update($, pending, () => [])
    await update($, reply, () => ({ items: before, isRunning: true, builtins: {} }))

    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    if (e.agentId === undefined) await update($, reply, r => ({ ...r, isRunning: false }))

    return next(e)
  })

  // Skills typed as /name or preloaded into a subagent; the Skill tool's
  // runs are counted at tool.call.
  on('skill.prompt', async ($, e, next) => {
    if (runningSkills.has(e.skill)) return next(e)
    const plugin = e.pluginName ?? pluginOfName(e.skill)
    const use: Found = { kind: 'skill', name: e.skill, plugin }
    const { isRunning } = await read($, reply)
    if (isRunning) await update($, reply, r => ({ ...r, items: add(r.items, use) }))
    else await update($, pending, list => add(list, use))
    await update($, total, list => add(list, use))
    const description = e.frontmatter?.description
    if (typeof description === 'string') await update($, about, old => ({ ...old, [e.skill]: description }))
    else void learnAbout($, e.skill, plugin)

    return next(e)
  })

  on('tool.call', async ($, e, next) => {
    let use: Found | undefined
    let skill: string | undefined
    const tool = String(e.tool)
    if (e.tool === 'Skill') {
      skill = e.skill.replace(/^\//, '')
      mark(skill, 1)
      use = { kind: 'skill', name: skill, plugin: pluginOfName(skill) }
      void learnAbout($, skill, use.plugin)
    } else if (e.tool === 'Agent') {
      const name = e.subagent_type ?? 'general-purpose'
      use = { kind: 'agent', name, plugin: pluginOfName(name), part: e.description }
    } else {
      const mcp = mcpOf(tool)
      if (mcp && !isInternal(mcp[0])) {
        use = { kind: 'mcp', name: mcp[0], plugin: pluginOfServer(mcp[0]), part: mcp[1] }
        void learnLabel($, mcp[0])
      } else if (!mcp) {
        // A built-in tool: kept apart, so a reply that used only these says so.
        await update($, reply, r => ({ ...r, builtins: bump(r.builtins, tool) }))
      }
    }
    if (!use) return next(e)

    const found = use
    await update($, reply, r => ({ ...r, items: add(r.items, found) }))
    await update($, total, list => add(list, found))
    const ran = await next(e).finally(() => skill && mark(skill, -1))
    if (ran.deny !== undefined) {
      await update($, reply, r => ({ ...r, items: add(r.items, found, -1) }))
      await update($, total, list => add(list, found, -1))
    }

    return ran
  }).catch(($, e, next) => next(e))

  // /clear starts a new chat in the same session.
  on('session.end', async ($, e, next) => {
    if (e.reason === 'clear') {
      await update($, pending, () => [])
      await update($, reply, () => ({ items: [], isRunning: false, builtins: {} }))
      await update($, total, () => [])
    }

    return next(e)
  })

  // -------------------------------------------------------------------------
  // The row above the prompt: the last reply at a glance.

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const last = await read($, reply)
    const hasBuiltins = Object.keys(last.builtins).length > 0
    if (e.props.hasSurvey || (last.items.length === 0 && !hasBuiltins && !last.isRunning)) return next(e)

    const { Box, Text, Button } = $.ui.resolve(e)
    const known = await read($, labels)
    const title = last.isRunning ? 'This reply' : 'Last reply'

    return (
      <Box gap={2}>
        <Box gap={1} flexShrink={1}>
          <Text dimColor>{title}</Text>
          {last.items.length === 0 ? (
            <Text dimColor>{hasBuiltins ? 'built-in tools only' : 'nothing yet'}</Text>
          ) : (
            <Text wrap="truncate-end">
              {last.items.map((use, i) => (
                <Text key={`${use.kind}:${use.name}`}>
                  {i > 0 ? GAP : ''}
                  <Text color={HUE[use.kind]}>{SQUARE} </Text>
                  {labelOf(use, known)}
                  {use.count > 1 && <Text dimColor> ×{use.count}</Text>}
                </Text>
              ))}
            </Text>
          )}
        </Box>
        <Button key="details" plain label="Details" onPress={() => void $.ui.open({ id: PANE, title: TITLE })} />
      </Box>
    )
  })

  // -------------------------------------------------------------------------
  // The pane: the last reply, then the whole chat.

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text } = $.ui.resolve(e)
    const last = await read($, reply)
    const all = await read($, total)
    const known = await read($, labels)
    const skills = await read($, about)
    const columns = Math.min(e.props.bodyColumns, COLUMN)

    const heading = (text: string) => <Text bold>{text}</Text>

    // Name on the left after its square, figure on the right. Hovered, the
    // row tints and says what it was used for.
    const row = (key: string, hue: string, name: string, aside: string | undefined,
                 figure: string, detail: string | undefined) => (
      <Box key={key} flexDirection="column" paddingX={1} marginX={-1} hover={{ backgroundColor: QUIET }}>
        <Box justifyContent="space-between" gap={2}>
          <Text wrap="truncate-end">
            <Text color={hue}>{SQUARE}</Text> {name}
            {aside && <Text dimColor> · {aside}</Text>}
          </Text>
          <Text dimColor>{figure}</Text>
        </Box>
        {detail && (
          <Box display="none" hover={{ display: 'flex' }} paddingLeft={2}>
            <Text dimColor wrap="wrap">
              {detail}
            </Text>
          </Box>
        )}
      </Box>
    )

    const useRow = (use: Use) => {
      const label = labelOf(use, known)
      const plugin = use.plugin && use.plugin !== label ? use.plugin : undefined

      return row(`last:${use.kind}:${use.name}`, HUE[use.kind], label, plugin, String(use.count),
        detailOf(use, skills))
    }

    // "This chat": one legend row per kind, hovered to name what it covers.
    const legend = KINDS.map(kind => {
      const uses = all.filter(u => u.kind === kind)
      const names = uses.map(u => labelOf(u, known)).join(', ')

      return row(`chat:${kind}`, HUE[kind], KIND_PLURAL[kind], undefined, String(uses.length),
        names || undefined)
    })
    const plugins = [...new Set(all.flatMap(u => (u.plugin ? [u.plugin] : [])))]
    const pluginRow = row('chat:plugins', NEUTRAL, 'Plugins', undefined, String(plugins.length),
      plugins.join(', ') || undefined)

    const builtins = tally(last.builtins)

    // The terminal draws no vector: there the legend stands alone.
    let bar = null
    if (e.surface !== 'terminal') {
      const { Svg } = $.ui.resolve(e)
      bar = (
        <Box paddingY={1}>
          <Svg source={barSvg(all)} alt="How often each kind was used in this chat" height={4} />
        </Box>
      )
    }

    return (
      <Box flexDirection="column" gap={1} width={columns}>
        <Box flexDirection="column">
          {heading(last.isRunning ? 'This reply' : 'Last reply')}
          {last.items.length === 0 ? (
            <Text dimColor>{builtins ? 'Only built-in tools' : 'Nothing used yet'}</Text>
          ) : (
            last.items.map(useRow)
          )}
          {builtins && (
            <Text dimColor wrap="wrap">
              Built-in: {builtins}
            </Text>
          )}
        </Box>
        <Box flexDirection="column">
          {heading('This chat')}
          {bar}
          {legend}
          {pluginRow}
        </Box>
      </Box>
    )
  })
}
