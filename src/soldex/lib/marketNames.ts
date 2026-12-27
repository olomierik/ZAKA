/** Market names people know. Currency pairs keep their own: EUR/JPY says it best. */
const NAMES: Record<string, string> = {
  'BTC/USD': 'Bitcoin', 'ETH/USD': 'Ether', 'SOL/USD': 'Solana', 'BNB/USD': 'BNB', 'XRP/USD': 'XRP', 'DOGE/USD': 'Dogecoin', 'ADA/USD': 'Cardano', 'LTC/USD': 'Litecoin', 'BCH/USD': 'Bitcoin Cash',
  'LINK/USD': 'Chainlink', 'DOT/USD': 'Polkadot', 'AAVE/USD': 'Aave', 'AVAX/USD': 'Avalanche', 'UNI/USD': 'Uniswap',
  US500: 'US 500 stocks', USTEC: 'US tech 100', US30: 'US 30 stocks', DE30: 'Germany 30', FR40: 'France 40', STOXX50: 'Europe 50', UK100: 'UK 100', JP225: 'Japan 225', AUS200: 'Australia 200', HK50: 'Hong Kong 50',
  USOIL: 'US oil', UKOIL: 'UK oil', 'XAG/USD': 'Silver', 'XAU/USD': 'Gold',
}
export const nameOf = (symbol: string) => NAMES[symbol] ?? symbol
