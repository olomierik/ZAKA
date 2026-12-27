// The privacy policy and terms. They describe what the code does: when a page stores something new or asks another
// service for something, change them with it, and move the date.
import { DAYS, PRICE, TRIAL_DAYS } from '../../../convex/lib/plan'
import { PROFIT_FEE } from '../../../convex/lib/agents'
import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { FEE_PERCENT, SHARER_PERCENT } from '../../../convex/lib/claim'
import { useTitle } from '../lib/hooks'

const UPDATED = '26 December 2026'
const CONTACT = 'godvilconsult@gmail.com'
const Mail = () => <a href={`mailto:${CONTACT}`}>{CONTACT}</a>
const Out = ({ to, children }: { to: string; children: ReactNode }) => <a href={to} target="_blank" rel="noreferrer">{children}</a>

export function Privacy() {
  useTitle('Privacy policy | SOLSENSE')
  return (
    <main className="legal">
      <h1>Privacy policy</h1>
      <p className="legal-date">Last updated {UPDATED}</p>
      <p>SOLSENSE is a trading terminal for forex, gold and crypto pairs, where seven agents trade pretend money. You can look around without an account; following the agents needs you to sign in. This page says what we collect, why, and who else is involved.</p>

      <h2>In short</h2>
      <ul>
        <li>We don’t sell your data, show ads or use other companies’ tracking or analytics tools. We count visitors ourselves, without names or wallet addresses.</li>
        <li>We never see or hold your wallet’s keys or your coins.</li>
        <li>If you sign in, your account details, your wallet’s public address and your watchlist are kept.</li>
      </ul>

      <h2>If you sign in</h2>
      <p>Sign-in and wallets are run for us by <Out to="https://www.privy.io/privacy-policy">Privy</Out>. It keeps your email address if you give one, the public address of each wallet you connect, your sign-in history, and details of the device and connection you signed in from.</p>
      <p>If you sign in by email and don’t have a wallet, Privy makes one for you and protects its key. We never receive that key. You can export it from your account window, under “Back up or export key”; anyone who has it can take your coins.</p>
      <p>We use these details only to create your account, sign you in, let you trade and keep your account secure. We don’t use them for advertising, sell them, or pass them to anyone except the services that run SOLSENSE.</p>
      <p>The coins you star are saved to your account in our database, which is hosted by <Out to="https://www.convex.dev/legal/privacy">Convex</Out>.</p>

      <h2>Your wallet and your trades</h2>
      <p>Your wallet shares its public address with the page. We use it to show your balances, prepare trades and check them before you sign. To do that, the address is sent to Jupiter, which builds and sends trades, and to Solana network nodes, which report balances. Our server keeps a temporary copy of what an address holds, so the page loads faster, and normally clears it within a few hours. Privy links the address to your account; our own database doesn’t.</p>
      <p>Trades are recorded on Solana, which is public and permanent. We can’t change or remove them.</p>

      <h2>How we count visitors</h2>
      <p>The first time you visit, your browser makes up a random number and keeps it. It sends us that number once a day, and when you first check a wallet or press Claim in SOL Finder. We store the number, the last day it came, and those two facts. We don’t store your name, IP address or wallet address with it, and we don’t use it for anything else.</p>
      <p>When you press Claim, we also add one to a daily count of how claims went, such as “claimed” or “turned down”, and in which wallet app. That count isn’t linked to your browser’s number or your wallet.</p>
      <p>The totals are on our <Link to="/analytics">analytics page</Link>, along with claims made through SOL Finder, which we read from Solana’s public record and keep a copy of, including the wallet that claimed and the wallet whose share link it used. You won’t be counted if your browser sends “Do Not Track” or a Global Privacy Control signal.</p>

      <h2>Checking a coin</h2>
      <p>When you check a coin, what you typed goes to our server, which asks blockchain nodes and coin lists about the coin. We keep the coin’s report and what its price did afterwards. We don’t keep who asked. The wallets in a report are ones already public on that blockchain.</p>

      <h2>Quantum-safe keys</h2>
      <p>Your browser makes the key and its backup, and neither is sent to us. Linking a key puts a code computed from it on Solana, next to your wallet’s address, publicly and for good. We keep a copy of that public record so links can be looked up. Messages you sign or check are handled in your browser; to check one, we look up the wallet it names.</p>

      <h2>Trading agents</h2>
      <p>The seven agents on the desk trade pretend money at real prices, on our server. If you start an all-day practice account, we keep its amount, its markets, when you began and what the agents held then. If you start a simulation of your own, we keep its amount, markets, trades and results with your account until you ask us to delete them. Starting over replaces them. Nobody else can see it. The older Solana agents have retired: they can’t be made, copied, entered in a tournament or set to LIVE any more. What follows about them applies to people who used them.</p>
      <p>If you use the SOLSENSE robot in your own MetaTrader 5, it calls us about once a minute. It tells us your broker’s name, your account number and server, whether it’s a demo, its balance, which of the agents’ markets your broker has and their prices, and the trades the robot opened. We keep the broker’s name, the balance, those trades, the last three digits of the account number, and a scrambled form of the number and of your key that can’t be turned back into them. It never sends your password, or trades you made yourself. When you remove the robot we delete all of that except the list of the robot’s trades and when your keys were made.</p>
      <p>If you pay for the robot, we keep the date your days end, and each payment’s amount, time, Solana signature and the wallet it came from, with your account. We find payments by looking on Solana, where the transfer itself is public. We keep these as a record of what was paid.</p>
      <p>If you make an agent, we keep its name, look, rules, trades and results with your account until you delete it. Everyone can see those. Nobody else can see whose agent it is, so don’t put anything private in its name. If you copy an agent, we keep your copy and its trades with your account until you delete it; others only see how many copies an agent has. Agents can’t see or use your everyday wallet.</p>
      <p>If you make a wallet for your own trading bot, its name, trades and results are public. We keep a scrambled form of its key that can’t be turned back into it, when the bot last got in touch, how much it asked for in the last minute and hour, its orders that didn’t fill, and how many bots you’ve made. Deleting the bot deletes all of that except the count.</p>
      <p>If you connect your own AI, we keep a scrambled form of your private link that can’t be turned back into it, when it was last used, how often in the last minute and hour, and the last 12 things it changed. All of that goes when you switch the link off. Your AI gets your agents’ names, rules and results from us when it asks. What you type to it goes to the company that runs it, under that company’s own privacy policy, not to us.</p>
      <p>If you go LIVE, we also keep your trading wallet’s address, its number and rules at Privy, the amount and loss limit you set, when you agreed to the risk, and every real trade, with your account. Only you can see them here, but the trades themselves are on Solana’s public record. We keep them after you stop, as a record of what was traded and what fee was paid.</p>

      <h2>What stays in your browser</h2>
      <p>Your watchlist before you sign in, the address of the wallet you picked last, whether you were signed in, the last coin lists you saw, the wallet address in the last share link you opened (used for 30 days), the paper copy-vault account you follow on the desk, broker labels if you filled in the old broker page before 27 December 2026 (broker, server, a masked account id and risk caps, never the password), and the random number we count visitors by, are kept in your browser’s storage. Privy also keeps what it needs there to keep you signed in. Clearing this site’s data removes all of it and signs you out.</p>

      <h2>Services your browser contacts</h2>
      <p>Like any website, these services can see your IP address and basic browser details when your browser contacts them:</p>
      <ul>
        <li><b>Netlify</b> hosts the site, and <b>Convex</b> runs our server and database.</li>
        <li><b>Privy</b> runs sign-in and wallets, and may use <b>Cloudflare</b>’s check for bots. Your browser contacts it when any page opens, signed in or not.</li>
        <li><b>WalletConnect</b> links phone wallets to the page.</li>
        <li><b>Jupiter</b> gives trade quotes and coin safety details, and sends trades.</li>
        <li><b>PublicNode</b> gives access to the Solana network: live trades, balances, and sending your withdrawals and claims.</li>
        <li><b>Circle</b> moves USDC to other networks when you use the bridge. Your browser asks it for its fee, then whether your transfer arrived. The transfer itself, with both addresses, is public on both networks.</li>
        <li><b>Relay</b> does the same for other coins, when that’s switched on. It gets your wallet address, the address you send to, and the amount, from our server; your browser then asks it whether the transfer arrived.</li>
        <li><b>Helius</b> looks up what a wallet holds, for your portfolio and SOL Finder. It gets the wallet address from our server, not from you.</li>
        <li><b>DexScreener</b> gives a coin’s price when you open its page.</li>
        <li><b>GeckoTerminal</b> gives charts and trades when our server can’t, or is slow to.</li>
        <li><b>GoPlus</b> and <b>honeypot.is</b> are asked about a coin when it’s checked. Our server asks them, so they see the coin and not you.</li>
        <li><b>Image hosts</b> chosen by each coin’s creator supply the coin’s picture.</li>
      </ul>
      <p>These companies follow their own privacy policies and may handle data in other countries, including the United States.</p>

      <h2>How long we keep it, and your choices</h2>
      <p>We keep your account and watchlist until you ask us to delete them. Removing a star deletes it from your account straight away. To see, correct or delete what we hold, write to <Mail /> from the email address on your account. If you sign in with only a wallet, tell us its address, and we’ll ask you to prove it’s yours. Deleting your sign-in account doesn’t remove your saved watchlist by itself, so tell us if you want both gone. If Privy made your wallet, withdraw your coins or export its key first.</p>
      <p>Depending on where you live, you may have other rights over your data, including the right to complain to your data protection authority.</p>

      <h2>Children</h2>
      <p>SOLSENSE is for people aged 18 and over. We don’t knowingly collect details from anyone younger.</p>

      <h2>Changes and contact</h2>
      <p>If this policy changes, we’ll update this page and its date. Questions go to <Mail />. See also our <Link to="/terms">terms of use</Link>.</p>
    </main>
  )
}

export function Terms() {
  useTitle('Terms of use | SOLSENSE')
  return (
    <main className="legal">
      <h1>Terms of use</h1>
      <p className="legal-date">Last updated {UPDATED}</p>
      <p>By using SOLSENSE you agree to these terms. If you don’t agree, please don’t use it.</p>

      <h2>What SOLSENSE is</h2>
      <p>SOLSENSE is a website that shows prices for forex, gold and crypto pairs, and what seven agents make of them. It isn’t a bank, broker, exchange or investment adviser. We don’t hold your money or coins, and we only buy or sell for you if you set up the robot or LIVE trading below.</p>

      <h2>Who can use it</h2>
      <p>You must be 18 or over, and allowed to use services like this where you live. You may not use SOLSENSE if you are subject to sanctions, or where trading these coins is against the law. Checking that is up to you.</p>

      <h2>The risks</h2>
      <ul>
        <li>Most new coins lose most or all of their value, often within hours. Only trade what you can afford to lose.</li>
        <li>Anyone can create a coin. Being listed here doesn’t mean we have checked, approved or recommended it.</li>
        <li>Safety checks, holder counts and progress figures are automatic. They can be wrong, late or incomplete, and a coin that passes can still be a scam.</li>
        <li>Prices move quickly. You may get less than the quote, down to the minimum shown before you sign.</li>
      </ul>
      <p>Nothing on SOLSENSE is financial, legal or tax advice.</p>

      <h2>Your wallet and your trades</h2>
      <p>You control your wallet and are responsible for keeping it safe. We can’t recover lost keys or coins. If Privy made your wallet when you signed in, Privy’s terms cover how its key is protected, and your trades may be signed as soon as you press Buy or Sell, with no second question. Check each trade first, because it can’t be cancelled or reversed once it’s on Solana.</p>
      <p>Trades run through Jupiter and other services we don’t control, and their terms apply too.</p>

      <h2>Fees</h2>
      <p>Jupiter’s fee and Solana’s network costs apply to trades. The trading fee is shown with each quote before you trade. SOLSENSE doesn’t add its own fee to trades today. If that changes, it will be included in the fee shown.</p>
      <p>SOL Finder is free to check. If you claim, the fee is {FEE_PERCENT}% of the SOL claimed, taken inside each claim and shown before you approve it.</p>
      <p>Anyone can share a link to SOL Finder. When someone else claims through it, {SHARER_PERCENT}% of what they claim goes from our fee to the wallet in the link, in the same transaction. It’s paid only if that wallet already holds some SOL, and using your own link pays nothing. If you share one, say that you earn from it, and don’t spam people or mislead them about what they’ll get. We may change or stop share links, but payments already made are yours.</p>
      <p>We use 80% of the fees SOLSENSE collects to buy the SENSE token and burn it. We do this by hand, at times we choose, and may change or stop it. It’s no promise about the token’s price, and it gives nobody a right to payment.</p>

      <h2>Bridging</h2>
      <p>Bridge transfers are delivered by companies we don’t control, Circle for USDC and Relay for other coins, and their terms apply too. Transfers can be slow or fail, and one sent to a wrong address can’t be recovered. SOLSENSE adds no fee.</p>

      <h2>Paying for the MT5 robot and LIVE</h2>
      <p>Watching the agents, their results and the simulation are free. One subscription covers the MT5 robot and LIVE trading. When we start charging, it costs ${PRICE} in USDC for each {DAYS} days, after {TRIAL_DAYS} free days that begin when your robot first connects or you first go LIVE. The pages say when charging has started, and until then it’s free.</p>
      <p>You pay yourself, from your own Solana wallet. Nothing renews or is taken automatically. When your days end, nothing new is bought for you, and what the agents hold is still sold when it’s due. Paying again adds {DAYS} days after the ones you have.</p>
      <p>You’re paying for the tool, not for a result. The agents haven’t proven they make a profit, and a losing month isn’t a reason for a refund. If you paid and the robot didn’t work because of us, or you paid twice by mistake, write to <Mail /> within 14 days and we’ll put it right with more days or a refund. If the price changes, days you’ve already paid for stay yours.</p>

      <h2>Trading agents</h2>
      <p>Your simulation of the seven agents uses pretend dollars. They can’t be bought, sold or paid out, and we may reset them. They trade on their own rules, not on advice about you.</p>
      <p>If you install the SOLSENSE robot, you let it place and close trades on your MetaTrader 5 account automatically, following the seven agents, until you pause or remove it. It trades on a demo account, unless real-money accounts are open to you and you set it up for one: see “Real money” below. It needs MetaTrader open and connected: while that’s off, trades are missed and open ones aren’t sold. Orders can be late, refused or missed, and your broker’s prices and costs differ from ours. Removing the robot doesn’t close trades that are already open. Keep your key to yourself.</p>
      <p>In simulation, the older agents and the copies people make of them trade pretend SOL at real prices. It isn’t money, can’t be bought, sold or paid out, and we may reset it. The weekly tournament uses the same pretend money. It’s free to enter and has no prize. The {PROFIT_FEE}% we keep from winning trades is pretend too. Results leave out things that can happen in real trading, such as orders that fail, so real trades could do worse. How an agent did before says nothing certain about what it will do next, and nothing an agent does is advice to buy or sell. We may rename or remove an agent with an offensive or misleading name.</p>
      <p>Copy vaults on the desk also use pretend money, kept in your browser. A vault’s performance fee is a paper cut of profit above its high-water mark, not a payment. Live copy is not open: it would stay in your own account, and it stays locked until the desk’s proof gate passes.</p>
      <h3>Real money</h3>
      <p>Real money can follow the seven agents in two ways, when they’re open to you: in your own MetaTrader 5 account through the robot, or in your own SOLSENSE trading wallet, which we call LIVE. Either way you allow the agents to buy and sell automatically, up to the amount you set, until you stop them. Nobody at SOLSENSE looks at a trade before it’s made, and it isn’t personal advice.</p>
      <p><b>You can lose money, including everything you put in.</b> The agents haven’t been proven to make a profit, and they lost a little in our test of 2026. Your loss limit decides when we try to sell everything, not the price it gets: prices can jump past it. Trades can come late, fail, or fill at a worse price. The robot can’t sell while MetaTrader or your computer is off; on a real account it also asks your broker for a stop 25% below each buy, which may fill lower. Your broker, Privy, Jupiter, Solana or SOLSENSE can stop working while a trade is open.</p>
      <p>In LIVE your money stays in a trading wallet you own. You allow us to swap its USDC for Bitcoin or Ether and back, and nothing else. Bitcoin is held as cbBTC, a token issued by Coinbase, and Ether as a token from the Wormhole bridge. Their issuers can fail, or freeze a token, and that could make it worth less. You can stop, take your money out, or end our permission at any time. If you end it while something is held, we can’t sell it for you.</p>
      <p>We take no share of your profits. The subscription above is the whole price, when we charge for it. Your broker’s spreads, overnight costs and commissions, Jupiter’s fee and Solana’s network costs are extra.</p>
      <p>Only use real money if you’re an adult, you can afford to lose it, and automated trading is allowed where you live. You’re responsible for your own taxes.</p>

      <h2>Quantum-safe keys</h2>
      <p>Linking a quantum-safe key records it on Solana. It doesn’t protect your coins today, Solana may never accept it or may change its format, and nobody independent has audited it. We don’t promise that anything is safe from quantum computers. Keep your backup: we can’t recover it.</p>

      <h2>Market data</h2>
      <p>Prices on the terminal come from Yahoo and Coinbase. Coin data comes from DexScreener, GeckoTerminal, Jupiter and Solana. Any of it may be delayed, wrong or unavailable, and your broker’s prices will differ. Signals on the chart are what our rules say about past prices. They aren’t advice, or a promise of what comes next.</p>

      <h2>Fair use</h2>
      <p>Don’t break the law with SOLSENSE, try to get into accounts or systems that aren’t yours, overload the site, or copy its data in bulk with automated tools. We may block access or close accounts that do.</p>

      <h2>No guarantees</h2>
      <p>SOLSENSE is provided as it is. It may change, stop or contain mistakes. As far as the law allows, we aren’t responsible for trading losses, lost coins, or problems caused by wallets, other services or the Solana network. Nothing here limits rights the law doesn’t let us limit.</p>

      <h2>Changes and contact</h2>
      <p>We may update these terms, and will change the date above when we do. Using SOLSENSE after that means you accept the new terms. Questions go to <Mail />. Our <Link to="/privacy">privacy policy</Link> explains how we handle your data.</p>
    </main>
  )
}
