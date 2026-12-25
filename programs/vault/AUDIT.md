# Audit brief: a hash-based-signature vault for Solana

Status on 2026-12-25: **not audited, not on mainnet, not offered to anyone.** It runs on devnet.

## What it is

A Solana program that holds SOL and SPL tokens in a PDA. They move only when the program itself has checked an LMS
signature, which rests on SHA-256 alone. No Ed25519 signature has any say in moving them: whoever sends the transaction
only pays its fee. The aim is that someone able to forge Ed25519 signatures, with a large quantum computer, still can't
take what's in a vault.

## Scope

Branch `claude/vault-test` of github.com/olomierik/ZAKA, commit `62bb3f2`.

| | |
|---|---|
| Program | `programs/vault/src/lib.rs`: one file, about 310 lines, Rust, Pinocchio 0.8.4 as its only dependency |
| Signer | `src/soldex/lib/vault.ts`: about 110 lines, TypeScript, `@noble/hashes` 1.8.0 for SHA-256 |
| Out of scope | Pinocchio, the token programs, the web app (it has no vault pages yet) |

Two instructions: `create` (permissionless) and `act` (send SOL, send a token, change the key).

## The signature

LMS as in RFC 8554 and NIST SP 800-208, with RFC 9858's parameter sets **LMS_SHA256_M24_H5** and
**LMOTS_SHA256_N24_W8**. One tree, no HSS.

- Public key: 16-byte identifier and 24-byte root. Signature: 768 bytes (`C`, 26 chain values, 5 path nodes). The type
  codes and leaf number are left out of the signature because the program fixes the first and takes the second from the
  instruction; the leaf number is hashed as the standard says.
- 32 one-time keys. Numbers 28 to 31 can only sign a key change.
- Secrets are derived as in RFC 8554, appendix A.

## What's signed

Fixed-length fields, in this order, 162 bytes:

| Bytes | Field |
|---|---|
| 17 | `solsense-vault-v1` |
| 32 | program id |
| 32 | vault address |
| 1 | action: 0 SOL, 1 token, 2 key change |
| 8 | amount, little-endian (0 for a key change) |
| 8 | expiry, unix seconds, signed little-endian |
| 32 | who's paid: a wallet, or a token account. For a key change, the new key's first 32 bytes |
| 32 | the mint. For a key change, the new key's last 8 bytes, then zeros. For SOL, zeros |

The source token account isn't signed for: the token program requires the vault to own it, and any account the vault owns
for that mint is the vault's own money.

## The account

96 bytes at the PDA of `["vault", identifier, root, bump]`, from the **first** key, so the address survives key changes.
It keeps that first key (for the PDA's seeds), the key in force, and the next one-time number. Nothing else is stored.

## What must always hold

1. Nothing leaves a vault without a valid signature, under the key in force, over exactly that action.
2. A one-time number is accepted at most once per key, and only upwards. It's marked used before anything moves.
3. A vault can't be closed or made again. Otherwise its numbers would restart and old signatures would work a second time.
4. A signature for one vault, program, action, amount, recipient or mint is worth nothing for another.
5. A key change needs a signature by the old key, and can't put the same key back.
6. An expired action can't be used.

## What we'd most like checked

1. **The LMS verifier**, against the RFCs: the checksum, chain bounds, the domain separators, and the path's direction. A
   missing checksum made Solana's earlier Winternitz library forgeable (`solana-winternitz` 0.1.x).
2. **One-time use across failures.** A transaction that fails on-chain has still shown its signature, and the number stays
   free until a later one lands. That's why each action expires and why the signer never reuses a number for another
   message. Is anything left?
3. **Direct lamport moves**, and CPI with the vault as PDA signer, Token-2022 included (extensions, transfer hooks).
4. **`create`** on an address that already holds lamports, and its front-running.
5. **Pinocchio's** unchecked parsing with odd, duplicate or missing accounts.
6. **The signer's `choose`**: whether its rules are enough when a key is used on two devices or restored from a backup.

## Known limits, on purpose or still open

- **The program has to be made final on mainnet.** Its upgrade authority would be an ordinary Ed25519 key.
- **A lost key can't be recovered,** and after number 31 without a key change the vault is locked for good.
- **Restoring a backup** skips four numbers, in case another device signed. More than four unsent signatures elsewhere
  would defeat that. The app that will store "used" numbers isn't written yet.
- Changing A to B and back to A restarts A's numbers. Only the owner can sign that; the program refuses only "A to A".
- Token-2022 coins that need extra accounts (transfer hooks) can go in but can't be sent out. The app must refuse them.
- Token accounts can't be closed, so their rent stays, as does the vault's own (Solana's minimum for 96 bytes).
- Hashes are cut to 192 bits. We take that to be NIST's level for this parameter set and ask you to confirm it.
- Whoever submits a transaction can delay it, not change it.

## Building and testing

Linux, with Solana's tools and Bun 1.3.14:

```
cargo build-sbf --tools-version v1.59 --arch v3 -- --locked      (in programs/vault)
bun scripts/test-soldex-vault.ts                                 the signer: RFC 9858's example A.1, byte for byte
bun programs/vault/test/attack.ts <the .so>                      attacks in a local Solana (litesvm 1.6.5)
bun programs/vault/test/planted.ts                               plants 13 bugs, one at a time: each must be noticed
```

`.github/workflows/vault.yml` runs all of them. `programs/vault/test/devnet.ts` puts the program on devnet and attacks it
there: 32 checks, all passed on 2026-12-25, program `HbpxNccD6UobJuEwVX5ZpxQDmro3s1HMTawWAqFS4kWt`.

Measured: up to about 602,000 of 1,400,000 compute units. It varies with the message's hash; we estimate about 1,100,000
for the worst possible one, and ask you to check that. Transactions: up to 1,176 of 1,232 bytes.
