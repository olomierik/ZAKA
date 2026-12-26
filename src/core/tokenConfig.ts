/** Official ArcSense coin: SOLSENSE ($SENSE). One place to drop in the PONS contract once it launches. */
export const TOKEN = {
  name: 'SOLSENSE',
  chainId: 4663,
  chainName: 'Robinhood Chain',
  rpcUrl: 'https://rpc.mainnet.chain.robinhood.com',
  explorerUrl: 'https://robinhoodchain.blockscout.com',
  launchpad: 'PONS',
  /** Set to the `0x…` PONS token after launch. Null until then: the old Solana coin had no holders and is gone. */
  officialCa: null as string | null,
  symbol: 'SENSE',
  badge: 'SOLSENSE ($SENSE) · Launching on PONS (Robinhood Chain 4663)',
} as const

export const TOKEN_UTILITY =
  'Once Agentic trading passes the Proof Gate, SOLSENSE ($SENSE) will unlock performance-fee discounts, Pro agent slots, and vault access. Until that coin is live, the desk stays on paper.'

export function explorerToken(address: string) {
  return `${TOKEN.explorerUrl}/token/${address}`
}

export function isOfficialCa(value: string | null | undefined) {
  return !!TOKEN.officialCa && !!value && value.toLowerCase() === TOKEN.officialCa.toLowerCase()
}
