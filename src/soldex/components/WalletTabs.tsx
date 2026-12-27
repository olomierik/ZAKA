// The row of tabs above what's left of SENSE Wallet: the ways to get your own money and keys out. It isn't in the menu; the account window opens it.
import { NavLink } from 'react-router-dom'

const PAGES = [{ to: '/withdraw', label: 'Send' }, { to: '/wallet/bridge', label: 'Bridge out' }, { to: '/wallet/backup', label: 'Backup' }, { to: '/quantum', label: 'Quantum key' }]
export const inWallet = (path: string) => PAGES.some(p => p.to === path)

export const WalletTabs = () => (
  <nav className="wallet-tabs" aria-label="SENSE Wallet">
    <b>Your wallet</b>
    <div>{PAGES.map(p => <NavLink key={p.to} to={p.to}>{p.label}</NavLink>)}</div>
  </nav>
)
