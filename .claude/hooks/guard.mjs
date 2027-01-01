// Runs before every tool call Claude makes in this repo (page 01 and 06 of the strategy lab's plan). Claude may not read
// .env files, change the risk wall, or clear the STOP flag: those are the owner's. Exit code 2 blocks the call.
import { readFileSync } from 'node:fs'

let call = {}
try { call = JSON.parse(readFileSync(0, 'utf8')) } catch { process.exit(0) }
const { tool_name: tool = '', tool_input: input = {} } = call
const block = why => { console.error(`Blocked: ${why}`); process.exit(2) }

const path = String(input.file_path ?? input.notebook_path ?? ''), RISK = /src\/core\/lab\/risk(\/|$|\s)/, ENV = /(^|[\s/'"=<])\.env(?!\.example)(\.[\w.-]+)?(?=$|[\s'";|&)>])/
if (path) {
  if (ENV.test(path)) block('.env files hold secrets.')
  if (tool !== 'Read' && RISK.test(path)) block('the risk wall is the owner’s to change.')
}
if (tool === 'Bash') {
  const cmd = String(input.command ?? '')
  if (ENV.test(cmd)) block('.env files hold secrets.')
  if (/convex\s+run\b[^\n]*\blab:(clearStop|approve)/.test(cmd)) block('only the owner clears the STOP flag or approves a strategy.')
  if (RISK.test(cmd) && /(\bsed\b[^\n]*\s-i|\brm\b|\bmv\b|\bcp\b|\btee\b|\btruncate\b|>\s*\S*lab\/risk|\bgit\s+(checkout|restore|rm|apply)|open\([^\n]*['"]w|writeFile)/.test(cmd)) block('the risk wall is the owner’s to change.')
}
