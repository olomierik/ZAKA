// The Model Context Protocol over HTTP, as far as a server with nothing but tools needs it: the way apps like Claude and
// ChatGPT talk to a connector. No Convex and no network in here, so the tests run exactly this. It speaks the 2026-07-28
// version, where every request stands alone, and the older ones that begin with a handshake. It keeps no sessions.

export const MODERN = '2026-07-28'
/** Newest first. */
export const OLDER = ['2025-11-25', '2025-06-18', '2025-03-26']
export const VERSIONS = [MODERN, ...OLDER]

export type Tool = {
  name: string; title: string; description: string
  inputSchema: { type: 'object'; properties: Record<string, object>; required?: string[]; additionalProperties: false }
  annotations: { readOnlyHint: boolean; destructiveHint: boolean; idempotentHint: boolean; openWorldHint: boolean }
}
export type Server = {
  info: { name: string; title: string; version: string }
  instructions: string
  tools: Tool[]
  /** What a tool said. `failed` tells the AI it didn't happen, so it can put it right or say so. */
  call: (tool: string, args: Record<string, unknown>) => Promise<{ text: string; failed?: boolean }>
}
/** No body: the message was taken and needs no answer. */
export type Reply = { status: number; body?: object }

const V = 'io.modelcontextprotocol/protocolVersion'
const isObject = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x)
export const problem = (status: number, code: number, message: string, id: unknown = null, data?: object): Reply => ({ status, body: { jsonrpc: '2.0', id, error: { code, message, ...(data ? { data } : {}) } } })

/** A header may carry its value in base64, when the value isn't plain letters. */
function plain(value: string | null): string | null {
  const m = value && /^=\?base64\?(.*)\?=$/.exec(value)
  if (!m) return value
  try { return new TextDecoder().decode(Uint8Array.from(atob(m[1]), c => c.charCodeAt(0))) } catch { return null }
}

export async function answer(message: unknown, header: (name: string) => string | null, server: Server): Promise<Reply> {
  if (!isObject(message) || message.jsonrpc !== '2.0' || typeof message.method !== 'string') return problem(400, -32600, 'Send one JSON-RPC request at a time')
  const { method } = message
  // Something said without wanting an answer, like "ready".
  if (!('id' in message)) return { status: 202 }
  const id = message.id
  if (typeof id !== 'string' && typeof id !== 'number') return problem(400, -32600, 'The request’s id must be text or a number')
  const params = isObject(message.params) ? message.params : {}, meta = isObject(params._meta) ? params._meta : {}
  const said = header('mcp-protocol-version'), inBody = meta[V]
  const modern = inBody !== undefined || said === MODERN || method === 'server/discover'
  if (modern) {
    // The headers must say the same as the message, or something on the way could be shown one thing and run another.
    if (typeof inBody !== 'string' || inBody !== said) return problem(400, -32020, 'Header mismatch: MCP-Protocol-Version and the request’s protocolVersion must be the same', id)
    if (inBody !== MODERN) return problem(400, -32022, 'Unsupported protocol version', id, { supported: VERSIONS, requested: inBody })
    if (header('mcp-method') !== method) return problem(400, -32020, 'Header mismatch: Mcp-Method must name the request’s method', id)
    if (method === 'tools/call' && plain(header('mcp-name')) !== params.name) return problem(400, -32020, 'Header mismatch: Mcp-Name must name the tool', id)
  } else if (said && !OLDER.includes(said) && method !== 'initialize') return problem(400, -32022, 'Unsupported protocol version', id, { supported: VERSIONS, requested: said })

  const ok = (result: object): Reply => ({ status: 200, body: { jsonrpc: '2.0', id, result: modern ? { resultType: 'complete', ...result, _meta: { 'io.modelcontextprotocol/serverInfo': server.info } } : result } })
  // The tools are the same for everyone, but the address they're read from is a secret.
  const keep = modern ? { ttlMs: 300_000, cacheScope: 'private' } : {}
  switch (method) {
    case 'initialize': {
      if (modern) break
      const asked = params.protocolVersion
      return ok({ protocolVersion: typeof asked === 'string' && OLDER.includes(asked) ? asked : OLDER[0], capabilities: { tools: {} }, serverInfo: server.info, instructions: server.instructions })
    }
    case 'server/discover': return ok({ supportedVersions: VERSIONS, capabilities: { tools: {} }, instructions: server.instructions, ...keep })
    case 'ping': if (modern) break; return ok({})
    case 'tools/list': return ok({ tools: server.tools, ...keep })
    case 'tools/call': {
      if (!server.tools.some(t => t.name === params.name)) return problem(modern ? 400 : 200, -32602, 'There’s no such tool', id)
      if (params.arguments !== undefined && !isObject(params.arguments)) return problem(modern ? 400 : 200, -32602, 'A tool’s arguments must be an object', id)
      const { text, failed } = await server.call(params.name as string, (params.arguments ?? {}) as Record<string, unknown>)
      return ok({ content: [{ type: 'text', text }], isError: !!failed })
    }
  }
  return problem(modern ? 404 : 200, -32601, 'Method not found', id)
}
