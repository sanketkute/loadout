/** What a use is: a skill, a tool of an MCP server, or a subagent. */
export type UseKind = 'skill' | 'mcp' | 'agent'

/** One thing Claude used, counted. MCP uses are counted per server. */
export type Use = {
  kind: UseKind
  /** The skill, the server's key in the tool name, or the subagent type. */
  name: string
  /** The plugin that ships it, where the name says so. */
  plugin?: string
  count: number
  /** What each use was: an MCP server's tools, a subagent's tasks. */
  parts: Record<string, number>
}

/** The latest reply: what it used so far, and whether it is still running. */
export type Reply = {
  items: Use[]
  isRunning: boolean
  /** Built-in tools the reply called (Read, Bash, Edit...), by name. */
  builtins: Record<string, number>
}

declare module 'claude-code' {
  interface PluginState {
    loadout: {
      /** Uses heard before the reply's turn started (a typed /skill). */
      pending: Shaped<Use[]>
      reply: Shaped<Reply>
      total: Shaped<Use[]>
      /** MCP server key in tool names -> the name /mcp shows. */
      labels: Shaped<Record<string, string>>
      /** `skill:pdf`, `mcp:zotero`, `agent:Explore`, `plugin:prisma`, `tool:Bash` -> one sentence on what it is. */
      about: Shaped<Record<string, string>>
      /** Built-in tools the whole chat called, by name. */
      builtinTotal: Shaped<Record<string, number>>
    }
  }
}
