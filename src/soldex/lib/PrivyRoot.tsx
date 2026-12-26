// Privy itself, in its own file: main.tsx loads it beside the page. It draws only Privy's own windows (sign-in, wallet
// approvals, key export) and keeps lib/account.ts up to date.
import { PrivyProvider, useConnectWallet, useLinkAccount, useLogin, useLogout, usePrivy, useSigners, type PrivyClientConfig } from '@privy-io/react-auth'
import { defaultSolanaRpcsPlugin, toSolanaWalletConnectors, useCreateWallet, useExportWallet, useSignTransaction, useWallets } from '@privy-io/react-auth/solana'
import { useEffect, useMemo, useRef } from 'react'
import { PRIVY_APP_ID, setAccount, setActions, type Held } from './account'
import { client } from './session'
import { staySignedIn } from './staySignedIn'

const CONFIG: PrivyClientConfig = {
  appearance: {
    theme: '#191d29',
    accentColor: '#ffc53d',
    logo: `${location.origin}/solsense-mark.png`,
    landingHeader: 'Sign in to SOLSENSE',
    loginMessage: 'New to Solana? Use your email and we’ll make you a wallet.',
    walletChainType: 'solana-only',
    walletList: ['detected_solana_wallets', 'phantom', 'solflare', 'backpack', 'okx_wallet', 'jupiter'],
  },
  legal: { termsAndConditionsUrl: `${location.origin}/terms`, privacyPolicyUrl: `${location.origin}/privacy` },
  // Someone who brings a wallet keeps using it; anyone else gets one. SOLSENSE checks and simulates each trade before
  // it asks for a signature (lib/swap.ts).
  embeddedWallets: { ethereum: { createOnLogin: 'off' }, solana: { createOnLogin: 'users-without-wallets' }, showWalletUIs: false },
  externalWallets: { solana: { connectors: toSolanaWalletConnectors({ shouldAutoConnect: true }) } },
  plugins: [defaultSolanaRpcsPlugin()],
}

export default function PrivyRoot() {
  return <PrivyProvider appId={PRIVY_APP_ID} config={CONFIG}><Bridge /></PrivyProvider>
}

function Bridge() {
  const { ready, authenticated, user, getAccessToken } = usePrivy()
  const { login } = useLogin({
    // A session restored on load isn't a fresh sign-in.
    onComplete: ({ wasAlreadyAuthenticated }) => { if (!wasAlreadyAuthenticated) setAccount({ signedInAt: Date.now() }) },
    onError: e => console.warn('sign-in stopped', e),
  })
  const { logout } = useLogout()
  const { linkWallet } = useLinkAccount({ onError: e => console.warn('wallet not added', e) })
  const { connectWallet } = useConnectWallet()
  const { wallets } = useWallets()
  const { exportWallet } = useExportWallet()
  const { signTransaction } = useSignTransaction()
  const { createWallet } = useCreateWallet()
  const { addSigners, removeSigners } = useSigners()

  // Only wallets that belong to this account: another one open in the browser never trades by itself.
  const mine = useMemo(() => {
    const linked = new Map((user?.linkedAccounts ?? []).flatMap(a => (a.type === 'wallet' && a.chainType === 'solana' ? [[a.address, { made: a.walletClientType === 'privy', trading: a.walletClientType === 'privy' && (a.delegated || (a.walletIndex ?? 0) > 0) }] as const] : [])))
    return authenticated ? wallets.filter(w => linked.has(w.address)).map(w => ({ w, ...linked.get(w.address)! })) : []
  }, [authenticated, user, wallets])

  // Privy hands out new functions and wallet objects as it redraws; a trade in progress always uses the latest.
  const latest = useRef({ mine, signTransaction })
  latest.current = { mine, signTransaction }
  const key = mine.map(m => `${m.w.address}:${m.made}:${m.trading}`).join()
  const held = useMemo<Held[]>(() => latest.current.mine.map(({ w, made, trading }) => ({
    address: w.address, made, trading,
    name: trading ? 'Trading wallet' : made ? 'SOLSENSE wallet' : w.standardWallet.name,
    icon: made ? '/solsense.svg' : w.standardWallet.icon,
    sign: async tx => {
      const wallet = latest.current.mine.find(m => m.w.address === w.address)?.w
      if (!wallet) throw new Error('This wallet is no longer connected')
      return (await latest.current.signTransaction({ transaction: tx, wallet, chain: 'solana:mainnet' })).signedTransaction
    },
    // Phantom blocks several transactions approved together, so only our own wallets get this.
    ...(made && { signAll: async (txs: Uint8Array[]) => {
      const wallet = latest.current.mine.find(m => m.w.address === w.address)?.w
      if (!wallet) throw new Error('This wallet is no longer connected')
      const input = (transaction: Uint8Array) => ({ transaction, wallet, chain: 'solana:mainnet' as const })
      if (txs.length === 1) return [(await latest.current.signTransaction(input(txs[0]))).signedTransaction]
      return (await latest.current.signTransaction(...txs.map(input))).map(s => s.signedTransaction)
    } }),
  })), [key])

  // Signed out, then signed in, in this tab: that's fresh, even if Privy's own word for it (onComplete) never comes.
  const wasOut = useRef(false)
  useEffect(() => {
    if (!ready) return
    if (!authenticated) { wasOut.current = true; setAccount({ signedInAt: 0 }) }
    else if (wasOut.current) { wasOut.current = false; setAccount({ signedInAt: Date.now() }) }
  }, [ready, authenticated])

  useEffect(() => {
    setAccount({ ready, signedIn: ready && authenticated, email: user?.email?.address ?? user?.google?.email ?? '', wallets: held })
  }, [ready, authenticated, user, held])

  const does = useRef({ login, logout, linkWallet, connectWallet, exportWallet, createWallet, addSigners, removeSigners })
  does.current = { login, logout, linkWallet, connectWallet, exportWallet, createWallet, addSigners, removeSigners }
  useEffect(() => {
    setActions({
      login: way => does.current.login(!way ? undefined : way.by === 'email' ? { loginMethods: ['email'], prefill: { type: 'email', value: way.email } } : { loginMethods: ['wallet'], walletChainType: 'solana-only' }),
      logout: () => does.current.logout(),
      linkWallet: () => does.current.linkWallet({ walletChainType: 'solana-only' }),
      connectWallet: () => does.current.connectWallet({ walletChainType: 'solana-only' }),
      makeWallet: async () => (await does.current.createWallet({ createAdditional: true })).wallet.address,
      allow: async (address, signerId, policy) => { await does.current.addSigners({ address, signers: [{ signerId, policyIds: [policy] }] }) },
      disallow: async address => { await does.current.removeSigners({ address }) },
      exportKey: async address => {
        // Right after signing in, Privy may need a moment before it can open the key's window.
        for (let i = 0; ; i++) {
          try { return await does.current.exportWallet({ address }) }
          catch (e) { if (i >= 5 || !/not ready/i.test(String((e as Error)?.message ?? e))) throw e }
          await new Promise(r => setTimeout(r, 1_000))
        }
      },
    })
    return () => setActions(null)
  }, [])

  // Convex checks Privy's token itself (convex/auth.config.ts), so the watchlist belongs to whoever is signed in here.
  const token = useRef(getAccessToken)
  token.current = getAccessToken
  useEffect(() => {
    if (!ready || !client) return
    if (!authenticated) { client.clearAuth(); setAccount({ synced: false }); return }
    return staySignedIn(client, () => token.current(), synced => setAccount({ synced }))
  }, [ready, authenticated, user?.id])

  return null
}
