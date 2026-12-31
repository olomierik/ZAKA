//+------------------------------------------------------------------+
//| SOLSENSE gold scalper. Demo accounts only.                       |
//| Put it on a gold chart, any timeframe, with Algo Trading on.     |
//|                                                                  |
//| It has several strategies and switches between them by the clock |
//| and by what the chart does. A signal opens up to four trades,    |
//| each with the same stop and its own take profit. As a trade      |
//| gains, its stop moves up to lock the profit in. Sizes follow     |
//| the account, so they grow and shrink with it.                    |
//|                                                                  |
//| With a key from arcsense.site/scalper, its settings come from    |
//| that page and its trades are listed there. Allow WebRequest for  |
//| https://arcsense.site in Tools, Options, Expert Advisors.        |
//|                                                                  |
//| Chosen on gold prices from Dec 2025 to Nov 2026. It can lose.    |
//+------------------------------------------------------------------+
#property copyright "SOLSENSE"
#property version   "2.30"
#include <Trade\Trade.mqh>

input string Key            = "";    // Your key from arcsense.site/scalper (empty: use the settings below)
input bool   OpenTrades     = true;  // Open new trades
input double RiskPercent    = 2.0;   // Part of the account a signal may lose, in %
input double MostPercent    = 15.0;  // Most the smallest possible trade may lose, in %
input double DayLossPercent = 10.0;  // No new trades after losing this % in a day
input int    MaxTrades      = 4;     // Trades per signal, 1 to 4
input bool   LockProfit     = true;  // Move the stop up as a trade gains
input bool   UseDip         = true;  // Sharp dip scalp (1 minute, day)
input bool   UseBurst       = true;  // Night burst (5 minutes)
input bool   UseBreakout    = false; // Night breakout (5 minutes)
input bool   UsePullback    = false; // Slow pullback (15 minutes)
input bool   UseQuick       = false; // Snipe: trades at once, small profits (lost money in tests)
input bool   StartNow       = true;  // Snipe opens a trade as soon as it starts

#define HOME  "https://arcsense.site"
#define MAGIC 7074000 // plus the strategy's number
#define COUNT 5
#define DIP 0
#define BURST 1
#define BREAKOUT 2
#define PULLBACK 3
#define QUICK 4

CTrade   trade;
string   NAMES[COUNT] = {"Dip", "Burst", "Breakout", "Pullback", "Snipe"};
ENUM_TIMEFRAMES FRAME[COUNT] = {PERIOD_M1, PERIOD_M5, PERIOD_M5, PERIOD_M15, PERIOD_M1};
datetime seen[COUNT];
bool     use[COUNT];
bool     openNew = true;
bool     lockOn = true;
datetime lockedAt = 0;     // The last 1-minute candle the stops were moved on
double   riskPct = 2, mostPct = 15, dayPct = 10;
int      legsWanted = 4;
string   said = "Watching the gold chart";
ulong    got = 0;          // The last finished trade SOLSENSE has kept
bool     heard = false;    // SOLSENSE has answered at least once
datetime nextCall = 0;
bool     startedNow = false;
datetime startTried = 0;
string   link = "";        // What to show about the connection

int OnInit()
  {
   openNew = OpenTrades;
   lockOn = LockProfit;
   riskPct = RiskPercent;
   mostPct = MostPercent;
   dayPct = DayLossPercent;
   legsWanted = MaxTrades;
   use[DIP] = UseDip;
   use[BURST] = UseBurst;
   use[BREAKOUT] = UseBreakout;
   use[PULLBACK] = UsePullback;
   use[QUICK] = UseQuick;
   Hold();
   for(int i = 0; i < COUNT; i++)
      seen[i] = 0;
   link = StringLen(Key) > 0 ? "Calling SOLSENSE..." : "No key: using the settings in the Inputs tab";
   EventSetTimer(1);
   return INIT_SUCCEEDED;
  }

void OnDeinit(const int reason)
  {
   EventKillTimer();
   Comment("");
  }

void OnTick()  { Work(); }
void OnTimer()
  {
   Work();
   if(StringLen(Key) > 0 && TimeLocal() >= nextCall)
      Call();
  }

// The limits, whatever the page or the inputs say
void Hold()
  {
   riskPct = MathMax(0.5, MathMin(5.0, riskPct));
   mostPct = MathMax(5.0, MathMin(30.0, mostPct));
   dayPct = MathMax(3.0, MathMin(50.0, dayPct));
   legsWanted = (int)MathMax(1, MathMin(4, legsWanted));
  }

bool IsGold()
  {
   string s = _Symbol;
   StringToUpper(s);
   return StringFind(s, "XAU") >= 0 || StringFind(s, "GOLD") >= 0;
  }

bool IsDemo()
  {
   long mode = AccountInfoInteger(ACCOUNT_TRADE_MODE);
   return mode == ACCOUNT_TRADE_MODE_DEMO || mode == ACCOUNT_TRADE_MODE_CONTEST;
  }

bool Hedging() { return AccountInfoInteger(ACCOUNT_MARGIN_MODE) == ACCOUNT_MARGIN_MODE_RETAIL_HEDGING; }
bool Ours(long magic) { return magic >= MAGIC && magic < MAGIC + COUNT; }
// How far the broker's clock is ahead of UTC, to the half hour
int Ahead() { return (int)MathRound((double)(TimeTradeServer() - TimeGMT()) / 1800.0) * 1800; }

//--- The chart -------------------------------------------------------
int Candles(ENUM_TIMEFRAMES tf, int want, MqlRates &r[])
  {
   return CopyRates(_Symbol, tf, 1, want, r); // finished candles, oldest first
  }

double Ema(const MqlRates &r[], int n, int length)
  {
   double e = r[0].close;
   for(int i = 1; i < n; i++)
      e += 2.0 / (length + 1) * (r[i].close - e);
   return e;
  }

// The usual candle size over the first n candles
double Usual(const MqlRates &r[], int n)
  {
   double a = r[0].high - r[0].low;
   for(int i = 1; i < n; i++)
     {
      double p = r[i - 1].close;
      double one = MathMax(r[i].high - r[i].low, MathMax(MathAbs(r[i].high - p), MathAbs(r[i].low - p)));
      a += (one - a) / 14.0;
     }
   return a;
  }

double Rsi(const MqlRates &r[], int n)
  {
   double up = 0, down = 0;
   for(int i = 1; i < n; i++)
     {
      double d = r[i].close - r[i - 1].close;
      up += (MathMax(d, 0.0) - up) / 14.0;
      down += (MathMax(-d, 0.0) - down) / 14.0;
     }
   return up + down > 0 ? 100.0 * up / (up + down) : 50.0;
  }

// The way the finished hours are going: 1 up, -1 down, 0 not known yet
int HourTrend()
  {
   MqlRates r[];
   int n = Candles(PERIOD_H1, 600, r);
   if(n < 120)
      return 0;
   return Ema(r, n, 20) > Ema(r, n, 100) ? 1 : -1;
  }

// The way the last 5-minute candles are going: 1 up, -1 down, 0 not known yet
int FiveTrend()
  {
   MqlRates r[];
   int n = Candles(PERIOD_M5, 200, r);
   if(n < 50)
      return 0;
   return Ema(r, n, 9) > Ema(r, n, 21) ? 1 : -1;
  }

bool Hours(int strategy)
  {
   MqlDateTime d;
   TimeToStruct(TimeGMT(), d);
   if(strategy == DIP)
      return d.hour >= 7 && d.hour < 20;
   if(strategy == QUICK)
      return true;
   return d.hour >= 23 || d.hour < 7;
  }

// Does this strategy see a trade on its last finished candle? side is 1 to buy, -1 to sell; stop is in price.
bool Signal(int s, const MqlRates &r[], int n, int &side, double &stop)
  {
   side = 0;
   int last = n - 1;
   double usual = Usual(r, n);
   if(s == DIP)
     {
      int trend = HourTrend();
      double rsi = Rsi(r, n);
      // Only a really sharp dip. From 15:00 East Africa time (the US session) a slightly smaller one counts too.
      MqlDateTime now;
      TimeToStruct(TimeGMT(), now);
      double deep = now.hour >= 12 ? 25 : 20;
      if(trend > 0 && rsi < deep)
         side = 1;
      if(trend < 0 && rsi > 100 - deep)
         side = -1;
      stop = usual * 3.0;
     }
   else if(s == BURST)
     {
      double range = r[last].high - r[last].low;
      if(range > 2.5 * Usual(r, n - 1) && MathAbs(r[last].close - r[last].open) > range * 0.6)
         side = r[last].close > r[last].open ? 1 : -1;
      if(side != HourTrend())
         side = 0;
      stop = usual * 1.5;
     }
   else if(s == BREAKOUT)
     {
      double high = 0, low = DBL_MAX;
      for(int i = n - 21; i < last; i++)
        {
         high = MathMax(high, r[i].high);
         low = MathMin(low, r[i].low);
        }
      if(r[last].close > high && r[last - 1].close <= high)
         side = 1;
      if(r[last].close < low && r[last - 1].close >= low)
         side = -1;
      stop = usual * 3.0;
     }
   else if(s == QUICK)
     {
      // A small step back against the 5-minute direction
      int way = FiveTrend();
      double rsi = Rsi(r, n);
      if(way > 0 && rsi < 45)
         side = 1;
      if(way < 0 && rsi > 55)
         side = -1;
      stop = usual * 3.0;
     }
   else
     {
      double fast = Ema(r, n, 9), slow = Ema(r, n, 21);
      if(fast > slow && r[last].low <= fast && r[last].close > fast && r[last].close > r[last].open)
         side = 1;
      if(fast < slow && r[last].high >= fast && r[last].close < fast && r[last].close < r[last].open)
         side = -1;
      if(side != HourTrend())
         side = 0;
      stop = usual * 3.0;
     }
   return side != 0;
  }

//--- The trades ------------------------------------------------------
int Count()
  {
   int n = 0;
   for(int i = PositionsTotal() - 1; i >= 0; i--)
      if(PositionGetTicket(i) > 0 && PositionGetString(POSITION_SYMBOL) == _Symbol && Ours(PositionGetInteger(POSITION_MAGIC)))
         n++;
   return n;
  }

double Floating()
  {
   double sum = 0;
   for(int i = PositionsTotal() - 1; i >= 0; i--)
      if(PositionGetTicket(i) > 0 && Ours(PositionGetInteger(POSITION_MAGIC)))
         sum += PositionGetDouble(POSITION_PROFIT) + PositionGetDouble(POSITION_SWAP);
   return sum;
  }

// What these trades made or lost today
double ClosedToday()
  {
   datetime now = TimeTradeServer();
   datetime day = now - now % 86400;
   double sum = 0;
   if(HistorySelect(day, now + 86400))
      for(int i = HistoryDealsTotal() - 1; i >= 0; i--)
        {
         ulong deal = HistoryDealGetTicket(i);
         if(deal == 0 || !Ours(HistoryDealGetInteger(deal, DEAL_MAGIC)))
            continue;
         sum += HistoryDealGetDouble(deal, DEAL_PROFIT) + HistoryDealGetDouble(deal, DEAL_SWAP) + HistoryDealGetDouble(deal, DEAL_COMMISSION);
        }
   return sum;
  }

double ToTick(double price)
  {
   double tick = SymbolInfoDouble(_Symbol, SYMBOL_TRADE_TICK_SIZE);
   if(tick > 0)
      price = MathRound(price / tick) * tick;
   return NormalizeDouble(price, _Digits);
  }

// Take profits, in stops, for one to four trades
double Target(int strategy, int legs, int leg)
  {
   double quick[4] = {0.3333, 0.4333, 0.5333, 0.6667}; // 1 to 2 usual 1-minute candles
   if(strategy == QUICK)
      return quick[leg];
   if(strategy == DIP || strategy == BURST)
     {
      // The first profit is banked early: half a stop
      if(legs == 1)
         return 1.5;
      if(legs == 2)
         return leg == 0 ? 1.0 : 2.0;
      if(legs == 3)
         return leg == 0 ? 0.5 : leg == 1 ? 1.0 : 2.0;
      double scalp[4] = {0.5, 1.0, 1.5, 2.0};
      return scalp[leg];
     }
   if(legs == 1)
      return 2.0;
   if(legs == 2)
      return leg == 0 ? 1.0 : 2.0;
   if(legs == 3)
      return leg == 0 ? 1.0 : leg == 1 ? 1.5 : 2.5;
   double four[4] = {1.0, 1.5, 2.0, 3.0};
   return four[leg];
  }

void Enter(int strategy, int side, double stop)
  {
   string name = NAMES[strategy];
   MqlTick t;
   if(!SymbolInfoTick(_Symbol, t) || t.bid <= 0 || t.ask <= 0 || TimeTradeServer() - t.time > 120)
     { said = name + ": no fresh gold price"; return; }
   if(!TerminalInfoInteger(TERMINAL_TRADE_ALLOWED) || !MQLInfoInteger(MQL_TRADE_ALLOWED)
      || !AccountInfoInteger(ACCOUNT_TRADE_ALLOWED) || !AccountInfoInteger(ACCOUNT_TRADE_EXPERT))
     { said = "Trading is off: press the Algo Trading button, and allow it for this robot"; return; }
   if(!Hedging() && PositionSelect(_Symbol))
     { said = "This netting account already holds a gold position"; return; }
   double closed = ClosedToday();
   if(closed + Floating() <= -(AccountInfoDouble(ACCOUNT_BALANCE) - closed) * dayPct / 100.0)
     { said = "Stopped for today: the daily loss limit is reached"; return; }

   double spread = t.ask - t.bid;
   double least = (double)(SymbolInfoInteger(_Symbol, SYMBOL_TRADE_STOPS_LEVEL) + 1) * _Point + spread;
   stop = MathMax(stop, least);
   if(spread > stop * 0.3)
     { said = name + ": the spread is too wide, " + DoubleToString(spread, _Digits); return; }

   ENUM_ORDER_TYPE kind = side > 0 ? ORDER_TYPE_BUY : ORDER_TYPE_SELL;
   double price = side > 0 ? t.ask : t.bid;
   double step = SymbolInfoDouble(_Symbol, SYMBOL_VOLUME_STEP);
   double small = SymbolInfoDouble(_Symbol, SYMBOL_VOLUME_MIN);
   double big = SymbolInfoDouble(_Symbol, SYMBOL_VOLUME_MAX);
   double lose = 0;
   if(step <= 0 || small <= 0 || !OrderCalcProfit(kind, _Symbol, 1.0, price, price - side * stop, lose) || lose >= 0)
     { said = name + ": the broker gave no contract details"; return; }
   lose = -lose; // what one lot loses at the stop
   double money = AccountInfoDouble(ACCOUNT_EQUITY);
   double total = money * riskPct / 100.0 / lose;
   int most = Hedging() ? legsWanted : 1;
   int legs = (int)MathMin((double)most, MathFloor(total / small + 0.000001));
   double each = small;
   if(legs < 1)
     {
      if(small * lose > money * mostPct / 100.0)
        {
         said = name + ": the smallest trade would risk " + DoubleToString(small * lose, 2) + ", too much for this account. A cent account fits better.";
         return;
        }
      legs = 1;
     }
   else
      each = MathMin(big, MathFloor(total / legs / step + 0.000001) * step);

   // Never more than half of the free margin
   double need = 0;
   while(legs > 0)
     {
      if(OrderCalcMargin(kind, _Symbol, each * legs, price, need) && need <= AccountInfoDouble(ACCOUNT_MARGIN_FREE) * 0.5)
         break;
      if(each - step >= small - 0.000001)
         each = MathFloor((each - step) / step + 0.000001) * step;
      else
         legs--;
     }
   if(legs < 1)
     { said = name + ": not enough free margin"; return; }

   trade.SetExpertMagicNumber(MAGIC + strategy);
   trade.SetTypeFillingBySymbol(_Symbol);
   trade.SetDeviationInPoints(50);
   int opened = 0;
   for(int leg = 0; leg < legs; leg++)
     {
      double sl = ToTick(price - side * stop);
      double aim = MathMax(stop * Target(strategy, legs, leg), strategy == QUICK ? MathMax(least, 2 * spread) : least);
      double tp = ToTick(price + side * aim);
      if(side > 0)
         trade.Buy(NormalizeDouble(each, 8), _Symbol, 0, sl, tp, "SC " + name);
      else
         trade.Sell(NormalizeDouble(each, 8), _Symbol, 0, sl, tp, "SC " + name);
      uint code = trade.ResultRetcode();
      if(code == TRADE_RETCODE_DONE || code == TRADE_RETCODE_PLACED || code == TRADE_RETCODE_DONE_PARTIAL)
         opened++;
      else
        {
         said = name + ": the broker refused: " + trade.ResultRetcodeDescription();
         Print("SOLSENSE scalper: ", said);
         break;
        }
     }
   if(opened > 0)
     {
      said = name + (side > 0 ? ": bought " : ": sold ") + IntegerToString(opened) + " x " + DoubleToString(each, 2) + " lots";
      Print("SOLSENSE scalper: ", said);
     }
  }

// Trades that have had their time are closed
void CloseOld()
  {
   for(int i = PositionsTotal() - 1; i >= 0; i--)
     {
      ulong ticket = PositionGetTicket(i);
      if(ticket == 0 || PositionGetString(POSITION_SYMBOL) != _Symbol || !Ours(PositionGetInteger(POSITION_MAGIC)))
         continue;
      long which = PositionGetInteger(POSITION_MAGIC) - MAGIC;
      int limit = which == QUICK ? 30 * 60 : which == DIP || which == BURST ? 60 * 60 : 720 * 60;
      if(TimeTradeServer() - (datetime)PositionGetInteger(POSITION_TIME) < limit)
         continue;
      trade.SetTypeFillingBySymbol(_Symbol);
      trade.PositionClose(ticket);
     }
  }

// Moves each stop up as its trade gains, once a minute, from the last finished candle. It never moves back.
// "One stop" is the distance the trade started with: past 0.7 of it in profit the stop goes to the entry,
// past 1.5 it locks 0.75, and past 2.5 it locks 1.5.
void LockStops()
  {
   datetime bar = iTime(_Symbol, PERIOD_M1, 0);
   MqlRates b[];
   MqlTick t;
   if(!lockOn || bar == 0 || bar == lockedAt || CopyRates(_Symbol, PERIOD_M1, 1, 1, b) != 1 || !SymbolInfoTick(_Symbol, t))
      return;
   lockedAt = bar;
   double nearest = (double)(SymbolInfoInteger(_Symbol, SYMBOL_TRADE_STOPS_LEVEL) + 1) * _Point;
   double step = SymbolInfoDouble(_Symbol, SYMBOL_TRADE_TICK_SIZE);
   for(int i = PositionsTotal() - 1; i >= 0; i--)
     {
      ulong ticket = PositionGetTicket(i);
      if(ticket == 0 || PositionGetString(POSITION_SYMBOL) != _Symbol || !Ours(PositionGetInteger(POSITION_MAGIC)))
         continue;
      int side = PositionGetInteger(POSITION_TYPE) == POSITION_TYPE_BUY ? 1 : -1;
      double open = PositionGetDouble(POSITION_PRICE_OPEN);
      double sl = PositionGetDouble(POSITION_SL);
      double tp = PositionGetDouble(POSITION_TP);
      // The stop it started with is remembered, also across restarts
      string key = "SCR" + IntegerToString(PositionGetInteger(POSITION_IDENTIFIER));
      if(!GlobalVariableCheck(key))
        {
         if(sl <= 0 || side * (open - sl) <= 0)
            continue;
         GlobalVariableSet(key, MathAbs(open - sl));
        }
      double one = GlobalVariableGet(key);
      // Only a candle that started after the trade counts
      if(one <= 0 || (datetime)PositionGetInteger(POSITION_TIME) > b[0].time + 5)
         continue;
      double best = side > 0 ? (b[0].high - open) / one : (open - (b[0].low + t.ask - t.bid)) / one;
      double lock = best >= 2.5 ? 1.5 : best >= 1.5 ? 0.75 : best >= 0.7 ? 0.1 : -1.0;
      if(lock < 0)
         continue;
      double price = side > 0 ? t.bid : t.ask;
      double gap = MathMax(0.05 * one, nearest);
      double level = open + side * lock * one;
      level = side > 0 ? MathMin(level, price - gap) : MathMax(level, price + gap);
      level = ToTick(level);
      if(sl > 0 && side * (level - sl) <= step)
         continue;
      trade.SetExpertMagicNumber((ulong)PositionGetInteger(POSITION_MAGIC));
      if(!trade.PositionModify(ticket, level, tp))
         Print("SOLSENSE scalper: couldn't move a stop: ", trade.ResultRetcodeDescription());
     }
  }

void Work()
  {
   if(!IsDemo())
     { said = "Demo accounts only: it does nothing on this account"; Show(); return; }
   if(!IsGold())
     { said = "Put me on a gold chart (XAUUSD or GOLD)"; Show(); return; }
   CloseOld();
   LockStops();
   // Snipe doesn't wait for a signal the first time: one trade at once, the way the 5-minute candles are going
   if(StartNow && !startedNow && openNew && use[QUICK] && TimeLocal() - startTried >= 5)
     {
      startTried = TimeLocal();
      MqlRates one[];
      int m = Candles(PERIOD_M1, 300, one);
      int way = FiveTrend();
      if(Count() > 0)
         startedNow = true;
      else if(m >= 60 && way != 0)
        {
         Enter(QUICK, way, Usual(one, m) * 3.0);
         startedNow = Count() > 0;
        }
     }
   for(int s = 0; s < COUNT; s++)
     {
      datetime bar = iTime(_Symbol, FRAME[s], 0);
      if(bar == 0 || bar == seen[s])
         continue;
      bool first = seen[s] == 0;
      MqlRates r[];
      int n = Candles(FRAME[s], 300, r);
      if(n < 60)
         continue; // MetaTrader is still loading them. It's asked again in a second.
      seen[s] = bar;
      // A candle that finished long before the robot started isn't a signal any more
      if(first && TimeTradeServer() - bar > 30)
         continue;
      if(!openNew || !use[s] || !Hours(s) || Count() > 0)
         continue;
      int side = 0;
      double stop = 0;
      if(Signal(s, r, n, side, stop))
         Enter(s, side, stop);
     }
   Show();
  }

void Show()
  {
   string on = "";
   for(int s = 0; s < COUNT; s++)
      if(use[s] && Hours(s))
         on += (on == "" ? "" : ", ") + NAMES[s];
   Comment("SOLSENSE gold scalper (demo)\n",
           "Watching now: ", on == "" ? "nothing until a strategy's hours" : on, openNew ? "" : " (new trades off)", "\n",
           "Trades open: ", IntegerToString(Count()), "\n",
           "Today: ", DoubleToString(ClosedToday() + Floating(), 2), " ", AccountInfoString(ACCOUNT_CURRENCY), "\n",
           said, "\n",
           link);
  }

//--- SOLSENSE --------------------------------------------------------
string Plain(string s)
  {
   StringReplace(s, "|", "/");
   StringReplace(s, "\r", " ");
   StringReplace(s, "\n", " ");
   return s;
  }
string Num(double v, int digits) { return DoubleToString(v, digits); }

// Finished trades SOLSENSE hasn't got yet, oldest first
string Finished()
  {
   ulong deals[];
   long ids[];
   int n = 0;
   datetime now = TimeTradeServer();
   if(!HistorySelect(now - 30 * 86400, now + 86400))
      return "";
   int total = HistoryDealsTotal();
   for(int i = 0; i < total && n < 30; i++)
     {
      ulong deal = HistoryDealGetTicket(i);
      if(deal <= got || HistoryDealGetInteger(deal, DEAL_ENTRY) != DEAL_ENTRY_OUT)
         continue;
      ArrayResize(deals, n + 1);
      ArrayResize(ids, n + 1);
      deals[n] = deal;
      ids[n] = HistoryDealGetInteger(deal, DEAL_POSITION_ID);
      n++;
     }
   string out = "";
   int ahead = Ahead();
   for(int k = 0; k < n; k++)
     {
      if(!HistorySelectByPosition(ids[k]))
         continue;
      double pnl = 0, price = 0, exit = 0, lots = 0;
      long magic = 0, side = 1;
      datetime opened = 0, closed = 0;
      for(int i = 0; i < HistoryDealsTotal(); i++)
        {
         ulong deal = HistoryDealGetTicket(i);
         pnl += HistoryDealGetDouble(deal, DEAL_PROFIT) + HistoryDealGetDouble(deal, DEAL_SWAP) + HistoryDealGetDouble(deal, DEAL_COMMISSION);
         if(HistoryDealGetInteger(deal, DEAL_ENTRY) == DEAL_ENTRY_IN)
           {
            magic = HistoryDealGetInteger(deal, DEAL_MAGIC);
            side = HistoryDealGetInteger(deal, DEAL_TYPE) == DEAL_TYPE_BUY ? 1 : -1;
            price = HistoryDealGetDouble(deal, DEAL_PRICE);
            opened = (datetime)HistoryDealGetInteger(deal, DEAL_TIME);
           }
         if(deal == deals[k])
           {
            exit = HistoryDealGetDouble(deal, DEAL_PRICE);
            lots = HistoryDealGetDouble(deal, DEAL_VOLUME);
            closed = (datetime)HistoryDealGetInteger(deal, DEAL_TIME);
           }
        }
      if(!Ours(magic))
         continue;
      out += "TRADE|" + IntegerToString((long)deals[k]) + "|" + IntegerToString(magic - MAGIC) + "|" + IntegerToString(side) + "|" + Num(lots, 2) + "|" + Num(price, _Digits) + "|" + Num(exit, _Digits)
             + "|" + Num(pnl, 2) + "|" + IntegerToString((long)opened - ahead) + "|" + IntegerToString((long)closed - ahead) + "\n";
     }
   return out;
  }

void Call()
  {
   nextCall = TimeLocal() + 20;
   if(MQLInfoInteger(MQL_TESTER))
      return;
   MqlTick t;
   double spread = SymbolInfoTick(_Symbol, t) ? t.ask - t.bid : 0;
   string report = "HELLO|1\n";
   report += "ACCOUNT|" + (IsDemo() ? "demo" : "real") + "|" + Plain(AccountInfoString(ACCOUNT_CURRENCY)) + "|" + Num(AccountInfoDouble(ACCOUNT_BALANCE), 2) + "|" + Num(AccountInfoDouble(ACCOUNT_EQUITY), 2)
             + "|" + IntegerToString(AccountInfoInteger(ACCOUNT_LOGIN)) + "|" + Plain(AccountInfoString(ACCOUNT_COMPANY)) + "\n";
   report += "NOW|" + IntegerToString(Count()) + "|" + Num(ClosedToday() + Floating(), 2) + "|" + Num(spread, _Digits) + "|" + Plain(said) + "\n";
   if(heard)
      report += Finished();
   char body[], answer[];
   string heads = "";
   int size = StringToCharArray(report, body, 0, WHOLE_ARRAY, CP_UTF8);
   ArrayResize(body, size - 1);
   string key = Key;
   StringTrimLeft(key);
   StringTrimRight(key);
   ResetLastError();
   int status = WebRequest("POST", HOME + "/scalper-ea", "Authorization: Bearer " + key + "\r\nContent-Type: text/plain\r\n", 10000, body, answer, heads);
   if(status == -1)
     {
      link = GetLastError() == 4014 ? "MetaTrader blocks the call: allow WebRequest for https://arcsense.site" : "Can't reach SOLSENSE. Trying again.";
      return;
     }
   Read(CharArrayToString(answer, 0, WHOLE_ARRAY, CP_UTF8), status);
  }

void Read(string text, int status)
  {
   string lines[];
   int n = StringSplit(text, '\n', lines);
   for(int i = 0; i < n; i++)
     {
      string p[];
      int parts = StringSplit(lines[i], '|', p);
      if(parts < 2)
         continue;
      if(p[0] == "STOP")
        {
         link = p[1];
         openNew = false; // A key that doesn't work opens nothing more
         return;
        }
      if(p[0] == "SET" && parts > 10)
        {
         openNew = OpenTrades && p[1] == "1";
         riskPct = StringToDouble(p[2]);
         mostPct = StringToDouble(p[3]);
         dayPct = StringToDouble(p[4]);
         legsWanted = (int)StringToInteger(p[5]);
         for(int s = 0; s < COUNT; s++)
            use[s] = p[6 + s] == "1";
         if(parts > 11)
            lockOn = p[11] == "1";
         Hold();
        }
      if(p[0] == "GOT")
        {
         got = (ulong)StringToInteger(p[1]);
         heard = true;
        }
     }
   link = status == 200 ? "Connected to arcsense.site/scalper" : "SOLSENSE answered " + IntegerToString(status) + ". Trying again.";
  }
