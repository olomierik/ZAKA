// The row of tabs above SOLSENSE Wallet's pages.
import { NavLink } from 'react-router-dom'

const PAGES = [{ to: '/portfolio', label: 'Coins' }, { to: '/wallet/receive', label: 'Receive' }, { to: '/withdraw', label: 'Send' }, { to: '/wallet/swap', label: 'Swap' }, { to: '/wallet/bridge', label: 'Bridge' }, { to: '/wallet/backup', label: 'Backup' }, { to: '/quantum', label: 'Quantum key' }]
export const inWallet = (path: string) => PAGES.some(p => p.to === path)

export const WalletTabs = () => (
  <nav className="wallet-tabs" aria-label="SOLSENSE Wallet">
    <b>SOLSENSE Wallet</b>
    <div>{PAGES.map(p => <NavLink key={p.to} to={p.to}>{p.label}</NavLink>)}</div>
  </nav>
)
