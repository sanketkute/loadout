import { expect, test } from 'claude-code/testing'

const pane = (placement: 'widget' | 'dock') =>
  ({
    plugin: 'loadout',
    component: 'Pane',
    requestId: 'loadout',
    props: {
      title: 'Skills & tools',
      isFocused: false,
      bodyColumns: 40,
      placement,
      scroll: { offset: 0, bodyRows: 20 },
      view: {},
    },
  }) as const

type Body = Extract<Parameters<typeof test>[1], (...args: never[]) => unknown>
type On = Parameters<Body>[1]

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
  on('tool.call', async (_, e) => {
    if (String(e.tool) === 'mcp__blocked__run') return { deny: 'blocked' }
    if (e.tool === 'Skill' && skillRun) {
      skillRun.entered()
      await skillRun.done
    }

    return { result: {} }
  })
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

test('the last reply lists its skills, plugins, MCP servers and subagents', async ($, on) => {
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
    const ui = await $.ui.mount({ ...pane('widget'), surface })
    expect(await ui.find({ type: 'Text', text: /^Last reply$/ })).toBeTruthy()
    expect(await ui.find({ type: 'Text', text: /humanizer/ })).toBeTruthy()
    expect(await ui.find({ type: 'Text', text: /Prisma-Local/ })).toBeTruthy()
    expect(await ui.find({ type: 'Text', text: /claude-code-guide/ })).toBeTruthy()
    expect(await ui.find({ type: 'Text', text: /blocked|ccd/ })).toBeFalsy()
    // Built-in tools are not rows, but the reply says it used them.
    expect(await ui.find({ type: 'Text', text: /^Built-in: Bash$/ })).toBeTruthy()
    // Shown on hover: an MCP server's tools, a subagent's task.
    expect(await ui.find({ type: 'Text', text: /^Called search ×2$/ })).toBeTruthy()
    expect(await ui.find({ type: 'Text', text: /^Look up hooks$/ })).toBeTruthy()
    expect(await ui.find({ type: 'Text', text: /Plugins$/ })).toBeTruthy()
    await ui.unmount()
  }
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

  const widget = await $.ui.mount({ ...pane('widget'), surface: 'desktop' })
  expect(await widget.find({ type: 'Text', text: /^This reply$/ })).toBeTruthy()
  expect(await widget.find({ type: 'Text', text: /eli5/ })).toBeTruthy()
  // pdf belongs to the first reply: only the chat's skill list names it now.
  const pdf = await widget.findAll({ type: 'Text', text: /pdf/ })
  expect(pdf.map(one => one.text)).toEqual(['pdf, eli5'])
  await widget.unmount()

  const full = await $.ui.mount({ ...pane('dock'), surface: 'desktop' })
  expect(await full.find({ type: 'Text', text: /^This chat$/ })).toBeTruthy()
  expect(await full.find({ type: 'Text', text: /pdf/ })).toBeTruthy()
  await full.unmount()
})

test('/clear empties both lists', async ($, on) => {
  engine(on)
  on('session.end', (_, e) => ({ sessionId: e.sessionId }))
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'one', turnId: 't1' })
  await $.skill.prompt({ skill: 'pdf', text: 'x' })
  await $.turn.complete({ ...done, turnId: 't1' })
  await $.session.end({ reason: 'clear', sessionId: 's', resume: { id: 's' } })

  const ui = await $.ui.mount({ ...pane('dock'), surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /pdf/ })).toBeFalsy()
  expect(await ui.find({ type: 'Text', text: /^Nothing used yet$/ })).toBeTruthy()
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

  const ui = await $.ui.mount({ ...pane('widget'), surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /anthropic-skills/ })).toBeTruthy()
  // Run once, not twice: the row's figure, the skill count and the plugin count are each 1.
  const ones = await ui.findAll({ type: 'Text', text: /^1$/ })
  expect(ones.length).toBe(3)
  expect(await ui.find({ type: 'Text', text: /^2$/ })).toBeFalsy()
  await ui.unmount()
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

test('before any reply the row above the prompt stays away', async ($, on) => {
  engine(on)
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)

    return <Text>engine</Text>
  })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...band, surface: 'desktop' } as never)
  expect(await ui.find({ type: 'Text', text: /Last reply/ })).toBeFalsy()
  await ui.unmount()
})
