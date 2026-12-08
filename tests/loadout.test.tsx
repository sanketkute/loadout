import { expect, test } from 'claude-code/testing'

const pane = (columns = 40) =>
  ({
    plugin: 'loadout',
    component: 'Pane',
    requestId: 'loadout',
    props: {
      title: 'Skills & tools',
      isFocused: false,
      bodyColumns: columns,
      placement: 'dock',
      scroll: { offset: 0, bodyRows: 40 },
      view: {},
    },
  }) as const

type Body = Extract<Parameters<typeof test>[1], (...args: never[]) => unknown>
type On = Parameters<Body>[1]
type Mounted = Awaited<ReturnType<Parameters<Body>[0]['ui']['mount']>>

/** A tool call by name; names outside this machine's tool list included. */
const call = (tool: string, input: Record<string, unknown> = {}) =>
  ({ tool, tool_use_id: tool, ...input }) as never

/** Hooks that stand for the engine beneath the mod; `skillRun` holds a Skill call open. */
const engine = (on: On, skillRun?: { entered: () => void; done: Promise<void> }) => {
  on('command.register', () => ({ value: { command: 'loadout' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('turn.complete', () => ({ text: '' }))
  on('skill.prompt', (_, e) => ({ text: e.text }))
  on('agent.offer', () => ({ isOffered: true }))
  on('tool.call', async (_, e) => {
    if (String(e.tool) === 'mcp__blocked__run') return { deny: 'blocked' }
    if (e.tool === 'Skill' && skillRun) {
      skillRun.entered()
      await skillRun.done
    }

    return { result: {} }
  })
  on('tool.list', () => ({
    value: [
      { name: 'Bash', description: 'Runs a shell command. It waits for it to end.', mcp: false },
      { name: 'mcp__zotero__search', description: 'Searches the library.', mcp: true },
    ],
  }) as never)
  on('command.list', () => ({ value: [] }))
  on('model.complete', () => ({
    value: { isAnswered: true, text: 'Searches and reads your Zotero library.', usage: {}, model: 'haiku' },
  }) as never)
  on('session.usage', () => ({
    value: {
      context: {
        breakdown: {
          mcpTools: [{ name: 'mcp__zotero__search', serverName: 'Zotero', tokens: 1, isLoaded: true }],
        },
      },
      // Only the part of the usage the mod reads.
    } as never,
  }))
}

const done = { answer: '', durationMs: 1, isAborted: false, reason: 'answer' } as const

/** Every text a pane drew, one per line. */
const drawn = async (ui: Pick<Mounted, 'findAll'>) =>
  (await ui.findAll({ type: 'Text' })).map(one => one.text).join('\n')

test('the last reply lists its skills, plugins, MCP servers, subagents and built-in tools', async ($, on) => {
  engine(on)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'hi', turnId: 't1' })
  await $.skill.prompt({ skill: 'humanizer:humanizer', text: 'x', pluginName: 'humanizer' })
  await $.tool.call(call('mcp__zotero__search'))
  await $.tool.call(call('mcp__zotero__search'))
  await $.tool.call(call('mcp__plugin_prisma_Prisma-Local__migrate-status'))
  await $.tool.call(call('mcp__blocked__run'))
  await $.tool.call(call('mcp__ccd_turn__update_plan'))
  await $.tool.call({ tool: 'Agent', description: 'Look up hooks', prompt: 'p', subagent_type: 'claude-code-guide' })
  await $.tool.call({ tool: 'Bash', command: 'ls' })
  await $.turn.complete({ ...done, turnId: 't1' })

  for (const surface of ['desktop', 'terminal'] as const) {
    const ui = await $.ui.mount({ ...pane(), surface })
    const text = await drawn(ui)
    for (const part of ['Last reply', 'humanizer', 'Prisma-Local', 'claude-code-guide', 'Plugins',
                        'Built-in tools', 'Called search ×2', 'Look up hooks', '6 calls']) {
      expect(text).toContain(part)
    }
    expect(text).not.toMatch(/blocked|ccd/)
    await ui.unmount()
  }
})

test('hovering a row shows what it is, in one sentence', async ($, on) => {
  engine(on)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.agent.offer({
    agent: 'claude-code-guide',
    description: 'Answers questions about Claude Code. Use it for hooks and settings.',
    source: 'built-in',
    provider: { plugin: 'engine', tier: 'core' },
  } as never)
  await $.turn.start({ text: 'hi', turnId: 't1' })
  await $.tool.call(call('mcp__zotero__search'))
  await $.tool.call({ tool: 'Agent', description: 'Look up hooks', prompt: 'p', subagent_type: 'claude-code-guide' })
  await $.tool.call({ tool: 'Bash', command: 'ls' })
  await $.turn.complete({ ...done, turnId: 't1' })

  const ui = await $.ui.mount({ ...pane(140), surface: 'desktop' })
  const text = await drawn(ui)
  // A subagent's own listing, a built-in tool's description, a model's line for a server.
  expect(text).toContain('Answers questions about Claude Code.')
  expect(text).not.toContain('Use it for hooks')
  expect(text).toContain('Runs a shell command.')
  expect(text).toContain('Searches and reads your Zotero library.')
  // Hidden until the pointer is on its row.
  const card = (await ui.findAll({ type: 'Box' })).find(box =>
    (box.props as { display?: string }).display === 'none')
  expect(card).toBeTruthy()
  await ui.unmount()

  // In a narrow pane a long line is cut with an ellipsis, inside its row.
  const narrow = await $.ui.mount({ ...pane(40), surface: 'desktop' })
  expect(await narrow.find({ type: 'Text', text: /^Answers quest\S*…$/ })).toBeTruthy()
  const clipped = (await narrow.findAll({ type: 'Box' })).filter(box =>
    (box.props as { display?: string; overflow?: string }).display === 'none' &&
    (box.props as { overflow?: string }).overflow === 'hidden')
  expect(clipped.length).toBeGreaterThan(0)
  await narrow.unmount()
})

test('a new reply starts empty; the chat total keeps every reply', async ($, on) => {
  engine(on)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'one', turnId: 't1' })
  await $.skill.prompt({ skill: 'pdf', text: 'x' })
  await $.turn.complete({ ...done, turnId: 't1' })
  // A typed /skill is heard before its reply's turn starts.
  await $.skill.prompt({ skill: 'eli5', text: 'x' })
  await $.turn.start({ text: '/eli5', turnId: 't2' })

  const ui = await $.ui.mount({ ...pane(), surface: 'terminal' })
  const text = await drawn(ui)
  expect(text).toContain('This reply')
  // pdf belongs to the first reply: the reply lists eli5 alone, the chat lists both.
  const [replyPart, chatPart] = text.split('This chat')
  expect(replyPart).toContain('eli5')
  expect(replyPart).not.toContain('pdf')
  expect(chatPart).toContain('pdf')
  expect(chatPart).toContain('eli5')
  await ui.unmount()
})

test('/clear empties both lists', async ($, on) => {
  engine(on)
  on('session.end', (_, e) => ({ sessionId: e.sessionId }))
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'one', turnId: 't1' })
  await $.skill.prompt({ skill: 'pdf', text: 'x' })
  await $.tool.call({ tool: 'Bash', command: 'ls' })
  await $.turn.complete({ ...done, turnId: 't1' })
  await $.session.end({ reason: 'clear', sessionId: 's', resume: { id: 's' } })

  const ui = await $.ui.mount({ ...pane(), surface: 'desktop' })
  const text = await drawn(ui)
  expect(text).not.toMatch(/pdf|Bash|Built-in/)
  expect(text.match(/Nothing yet/g)?.length).toBe(2)
  await ui.unmount()
})

test('a skill Claude runs is counted once', async ($, on) => {
  let entered = () => {}
  let finish = () => {}
  const isEntered = new Promise<void>(resolve => (entered = resolve))
  const skillDone = new Promise<void>(resolve => (finish = resolve))
  engine(on, { entered, done: skillDone })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'make a pdf', turnId: 't1' })
  const running = $.tool.call(call('Skill', { skill: 'anthropic-skills:pdf' }))
  // The engine loads the skill's prompt while the Skill call runs.
  await isEntered
  await $.skill.prompt({ skill: 'anthropic-skills:pdf', text: 'x' })
  finish()
  await running
  await $.turn.complete({ ...done, turnId: 't1' })

  const ui = await $.ui.mount({ ...pane(), surface: 'terminal' })
  const text = await drawn(ui)
  expect(text).toContain('1 call')
  expect(text).not.toContain('2 calls')
  await ui.unmount()
})

test('a wide pane lays the last reply and the chat side by side', async ($, on) => {
  engine(on)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'hi', turnId: 't1' })
  await $.skill.prompt({ skill: 'pdf', text: 'x' })
  await $.tool.call(call('mcp__zotero__search'))
  await $.turn.complete({ ...done, turnId: 't1' })

  const direction = async (ui: Pick<Mounted, 'findAll'>) =>
    ((await ui.findAll({ type: 'Box' }))[0]?.props as { flexDirection?: string }).flexDirection

  const narrow = await $.ui.mount({ ...pane(40), surface: 'desktop' })
  expect(await direction(narrow)).toBe('column')
  await narrow.unmount()

  const wide = await $.ui.mount({ ...pane(140), surface: 'desktop' })
  expect(await direction(wide)).toBe('row')
  // On desktop each column opens with a bar of what made it.
  const bars = (await wide.findAll({ type: 'Svg' })).filter(svg =>
    (svg.props as { height?: number }).height === 4)
  expect(bars.length).toBe(2)
  await wide.unmount()
})

const band = {
  plugin: 'loadout',
  component: 'AbovePrompt',
  requestId: 'band',
  props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 1, bodyColumns: 80 },
} as const

test('the row above the prompt names the last reply at a glance', async ($, on) => {
  engine(on)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'hi', turnId: 't1' })
  await $.tool.call(call('mcp__zotero__search'))
  await $.tool.call(call('mcp__zotero__search'))
  await $.tool.call({ tool: 'Agent', description: 'Look up hooks', prompt: 'p', subagent_type: 'claude-code-guide' })
  await $.turn.complete({ ...done, turnId: 't1' })

  for (const surface of ['desktop', 'terminal'] as const) {
    const ui = await $.ui.mount({ ...band, surface } as never)
    expect(await ui.find({ type: 'Text', text: /^Last reply$/ })).toBeTruthy()
    expect(await ui.find({ type: 'Text', text: /claude-code-guide/ })).toBeTruthy()
    expect(await ui.find({ type: 'Button' })).toBeTruthy()
    await ui.unmount()
  }
})

test('a narrow row above the prompt counts what does not fit', async ($, on) => {
  engine(on)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'hi', turnId: 't1' })
  for (const skill of ['humanizer', 'readme', 'eli5', 'gitlab-ticket']) await $.skill.prompt({ skill, text: 'x' })
  await $.turn.complete({ ...done, turnId: 't1' })

  const ui = await $.ui.mount({ ...band, props: { ...band.props, bodyColumns: 50 }, surface: 'desktop' } as never)
  expect(await ui.find({ type: 'Text', text: /\+\d$/ })).toBeTruthy()
  await ui.unmount()
})

test('the row above the prompt stays away until a reply uses something', async ($, on) => {
  engine(on)
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)

    return <Text>engine</Text>
  })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  // A reply that used only built-in tools leaves it away too.
  await $.turn.start({ text: 'hi', turnId: 't1' })
  await $.tool.call({ tool: 'Bash', command: 'ls' })
  await $.turn.complete({ ...done, turnId: 't1' })
  const ui = await $.ui.mount({ ...band, surface: 'desktop' } as never)
  expect(await ui.find({ type: 'Text', text: /Last reply/ })).toBeFalsy()
  await ui.unmount()
})
