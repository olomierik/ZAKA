// Plants one bug at a time in the vault, compiles it, and checks that attack.ts notices. Linux, after cargo build-sbf.
//   bun programs/vault/test/planted.ts        (from the repository's root)
import { readFileSync, writeFileSync } from 'fs'

const dir = 'programs/vault', file = `${dir}/src/lib.rs`, good = readFileSync(file, 'utf8')
const run = (cmd: string[], cwd: string) => { const r = Bun.spawnSync(cmd, { cwd, stdout: 'pipe', stderr: 'pipe' }); return { code: r.exitCode, out: r.stdout.toString() + r.stderr.toString() } }
const bugs: [string, string, string][] = [
  ['a used one-time key works again', 'q >= KEYS || q < state[AT_NEXT]', 'q >= KEYS'],
  ['the number isn’t counted up', 'state[AT_NEXT] = q + 1;', 'state[AT_NEXT] = state[AT_NEXT].max(0);'],
  ['old transfers still work', 'if Clock::get()?.unix_timestamp > until {', 'if Clock::get()?.unix_timestamp > until && until < 0 {'],
  ['any signature will do', 'if !verify(&state[AT_KEY..AT_KEY + KEY], q, &message, signature) {', 'if !verify(&state[AT_KEY..AT_KEY + KEY], q, &message, signature) && q > 200 {'],
  ['reserved one-time keys can send', 'if q >= SPENDS && what != CHANGE_KEY {', 'if q >= KEYS && what != CHANGE_KEY {'],
  ['it can be emptied past its rent', 'if left < Rent::get()?.minimum_balance(SIZE) {', 'if left < 1 {'],
  ['the same key can be put back', 'if extra == &state[AT_KEY..AT_KEY + KEY] {', 'if extra.is_empty() {'],
  ['a new key keeps the old count', '            state[AT_NEXT] = 0;\n', ''],
  ['any program can stand in for the token program', 'if token.key() != &TOKEN && token.key() != &TOKEN_2022 {', 'if token.key() == &SYSTEM {'],
  ['it can send SOL to itself', 'if to.key() == vault.key() {', 'if to.key() == &SYSTEM {'],
  ['it can send a coin to where it already is', 'if source.key() == to.key() {', 'if source.key() == &SYSTEM {'],
  ['a vault can be made twice', 'if !vault.is_owned_by(&SYSTEM) || !vault.data_is_empty() {', 'if vault.data_len() > 5000 {'],
  ['the wrong address can be made', 'if vault.key() != &address {', 'if vault.key() == &SYSTEM {'],
]
let missed = 0
try {
  for (const [name, from, to] of bugs) {
    if (good.split(from).length !== 2) { missed++; console.log('  ✗', name, '(its line has changed)'); continue }
    writeFileSync(file, good.replace(from, () => to))
    const built = run(['cargo', 'build-sbf', '--tools-version', 'v1.59', '--arch', 'v3'], dir)
    if (built.code) { missed++; console.log('  ✗', name, '(didn’t compile)', built.out.slice(-400)); continue }
    const r = run(['bun', 'programs/vault/test/attack.ts', `${dir}/target/deploy/solsense_vault.so`], '.'), noticed = r.out.split('\n').filter(l => l.includes('✗')).map(l => l.trim().slice(2, 60))
    if (r.code === 0) missed++
    console.log(r.code ? '  ✓' : '  ✗ NOT NOTICED:', name, r.code ? `→ ${noticed[0] ?? 'the run stopped'}` : '')
  }
} finally { writeFileSync(file, good) }
console.log(missed ? `\n${missed} of ${bugs.length} not noticed` : `\nall ${bugs.length} planted bugs were noticed`)
process.exit(missed ? 1 : 0)
