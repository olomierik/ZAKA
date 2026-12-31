//+------------------------------------------------------------------+
//| SOLSENSE sharp-move gold scalper. Demo accounts only.            |
//| Put it on a gold chart, any timeframe, with Algo Trading on.     |
//| It runs by itself: no key, no website.                           |
//|                                                                  |
//| It opens a trade when gold moves sharply, or, after a quiet      |
//| spell, when the 1 and 5 minute trends agree and price pushes     |
//| their way. It adds more trades only while that trend holds and   |
//| every open trade already has its stop in profit.                 |
//|                                                                  |
//| Each stop starts 3.00 away. Once a trade is 1.50 up, its stop    |
//| locks most of the gain and follows the best price. These are     |
//| dollars of the gold price: with 0.01 lot, 1.00 is one US dollar. |
//| A trade's size is never more than 0.30 lot.                      |
//|                                                                  |
//| Tested on September to November 2026 gold prices from another    |
//| market. It can lose, above all with a wide spread.               |
//+------------------------------------------------------------------+
#property copyright "SOLSENSE"
#property version   "1.30"
#include <Trade\Trade.mqh>

input double RiskPercent    = 1.0;  // A new trade may lose about this % of the account at its stop
input double MaxLots        = 0.30; // Biggest trade (never more than 0.30)
input int    MaxTrades      = 5;    // Most trades open while a trend runs
input double StepUSD        = 1.0;  // Add one only after price moves this far past the last
input int    MoveSeconds    = 5;    // A sharp move happens within this many seconds
input double MoveTimes      = 2.5;  // ...and is this many usual 1-minute candles big
input int    QuietMinutes   = 10;   // With nothing open this long, join an agreed trend
input double PushTimes      = 0.8;  // ...once price moves its way by this many usual candles
input int    NeverWaitMinutes = 0;  // 0 = off. Else trade the 1-minute trend after this long (LOST in tests)
input double StopUSD        = 3.0;  // First stop, in dollars of gold price
input double ArmUSD         = 1.5;  // The stop starts moving once a trade is this far up
input double KeepShare      = 0.7;  // ...and keeps at least this share of the best gain
input double TrailUSD       = 1.0;  // ...never more than this far behind it
input int    MaxMinutes     = 10;   // Close a trade after this many minutes
input double MaxSpread      = 0.40; // No new trade if the spread is wider than this
input double DayLossPercent = 20.0; // No new trades after losing this % of the account in a day
input bool   StartNow       = true; // Open one trade as soon as it starts, to see it working

#define MAGIC    7075001
#define OLD_M1   7073001 // trades the first version left open: their stops are moved too
#define OLD_M5   7073005

CTrade   trade;
bool     started = false;
datetime startTried = 0;
datetime quietUntil = 0;
datetime flatSince = 0; // 0 lets the first quiet-spell trade happen at once
bool     hadTrades = false;
bool     moveKnown = false;
string   said = "Watching every price for a sharp move";
string   lastPrinted = "";
double   lastMove = 0, lastNeed = 0;

int OnInit()
  {
   EventSetTimer(1);
   return INIT_SUCCEEDED;
  }

void OnDeinit(const int reason)
  {
   EventKillTimer();
   Comment("");
  }

void OnTick()  { Work(); }
void OnTimer() { Work(); }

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
bool Ours(long magic) { return magic == MAGIC || magic == OLD_M1 || magic == OLD_M5; }

// The usual size of a finished 1-minute candle
double Usual()
  {
   MqlRates r[];
   int n = CopyRates(_Symbol, PERIOD_M1, 1, 200, r); // oldest first
   if(n < 50)
      return 0;
   double a = r[0].high - r[0].low;
   for(int i = 1; i < n; i++)
     {
      double p = r[i - 1].close;
      double one = MathMax(r[i].high - r[i].low, MathMax(MathAbs(r[i].high - p), MathAbs(r[i].low - p)));
      a += (one - a) / 14.0;
     }
   return a;
  }

int Count()
  {
   int n = 0;
   for(int i = PositionsTotal() - 1; i >= 0; i--)
      if(PositionGetTicket(i) > 0 && PositionGetString(POSITION_SYMBOL) == _Symbol && Ours(PositionGetInteger(POSITION_MAGIC)))
         n++;
   return n;
  }

// What these trades made or lost today, open ones included
double DayProfit()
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
   for(int i = PositionsTotal() - 1; i >= 0; i--)
      if(PositionGetTicket(i) > 0 && Ours(PositionGetInteger(POSITION_MAGIC)))
         sum += PositionGetDouble(POSITION_PROFIT) + PositionGetDouble(POSITION_SWAP);
   return sum;
  }

double ToTick(double price)
  {
   double tick = SymbolInfoDouble(_Symbol, SYMBOL_TRADE_TICK_SIZE);
   if(tick > 0)
      price = MathRound(price / tick) * tick;
   return NormalizeDouble(price, _Digits);
  }

void Say(string what)
  {
   said = what;
   if(what != lastPrinted)
     {
      Print("SOLSENSE sharp scalper: ", what);
      lastPrinted = what;
     }
  }

// Opens one trade. side is 1 to buy, -1 to sell.
bool Enter(int side, string why)
  {
   MqlTick t;
   if(!SymbolInfoTick(_Symbol, t) || t.bid <= 0 || t.ask <= 0 || TimeTradeServer() - t.time > 120)
     { Say("No fresh gold price: the market may be closed"); return false; }
   if(!TerminalInfoInteger(TERMINAL_TRADE_ALLOWED) || !MQLInfoInteger(MQL_TRADE_ALLOWED)
      || !AccountInfoInteger(ACCOUNT_TRADE_ALLOWED) || !AccountInfoInteger(ACCOUNT_TRADE_EXPERT))
     { Say("Trading is off: press the Algo Trading button, and allow it for this robot"); return false; }
   if(!Hedging() && PositionSelect(_Symbol))
     { Say("This netting account already holds a gold position"); return false; }
   if(DayProfit() <= -AccountInfoDouble(ACCOUNT_BALANCE) * DayLossPercent / 100.0)
     { Say("Stopped for today: the daily loss limit is reached"); return false; }
   double spread = t.ask - t.bid;
   if(spread > MaxSpread)
     { Say("Spread too wide for a new trade (most allowed " + DoubleToString(MaxSpread, 2) + ")"); return false; }

   double step = SymbolInfoDouble(_Symbol, SYMBOL_VOLUME_STEP);
   double small = SymbolInfoDouble(_Symbol, SYMBOL_VOLUME_MIN);
   double big = MathMin(SymbolInfoDouble(_Symbol, SYMBOL_VOLUME_MAX), MathMin(MaxLots, 0.30));
   if(step <= 0 || small <= 0 || small > big + 0.000001)
     { Say("The smallest trade here is above the biggest allowed"); return false; }
   ENUM_ORDER_TYPE type = side > 0 ? ORDER_TYPE_BUY : ORDER_TYPE_SELL;
   double price = side > 0 ? t.ask : t.bid;
   double stop = MathMax(StopUSD, spread + (double)(SymbolInfoInteger(_Symbol, SYMBOL_TRADE_STOPS_LEVEL) + 1) * _Point);
   double loses = 0; // by one whole lot, if the stop is hit
   if(!OrderCalcProfit(type, _Symbol, 1.0, price, price - side * stop, loses) || loses >= 0)
     { Say("The broker gave no contract details"); return false; }
   // The size grows with the account, between the broker's smallest and the cap
   double lots = AccountInfoDouble(ACCOUNT_EQUITY) * RiskPercent / 100.0 / -loses;
   lots = MathMax(small, MathMin(big, MathFloor(lots / step + 0.000001) * step));
   double need = 0;
   if(!OrderCalcMargin(type, _Symbol, lots, price, need) || need > AccountInfoDouble(ACCOUNT_MARGIN_FREE) * 0.8)
     { Say("Not enough free margin for another trade"); return false; }

   trade.SetExpertMagicNumber(MAGIC);
   trade.SetTypeFillingBySymbol(_Symbol);
   trade.SetDeviationInPoints(50);
   double sl = ToTick(price - side * stop);
   if(side > 0)
      trade.Buy(NormalizeDouble(lots, 8), _Symbol, 0, sl, 0, "SH");
   else
      trade.Sell(NormalizeDouble(lots, 8), _Symbol, 0, sl, 0, "SH");
   uint code = trade.ResultRetcode();
   if(code != TRADE_RETCODE_DONE && code != TRADE_RETCODE_PLACED && code != TRADE_RETCODE_DONE_PARTIAL)
     {
      Say("Broker refused the trade: " + trade.ResultRetcodeDescription());
      quietUntil = TimeLocal() + 30;
      return false;
     }
   Say((side > 0 ? "Bought " : "Sold ") + DoubleToString(lots, 2) + " lots: " + why);
   return true;
  }

// On every price: move each stop up once its trade is far enough ahead, and close the old ones
void Look()
  {
   MqlTick t;
   if(!SymbolInfoTick(_Symbol, t) || t.bid <= 0 || t.ask <= 0)
      return;
   double nearest = (double)(SymbolInfoInteger(_Symbol, SYMBOL_TRADE_STOPS_LEVEL) + 1) * _Point;
   for(int i = PositionsTotal() - 1; i >= 0; i--)
     {
      ulong ticket = PositionGetTicket(i);
      if(ticket == 0 || PositionGetString(POSITION_SYMBOL) != _Symbol || !Ours(PositionGetInteger(POSITION_MAGIC)))
         continue;
      if(PositionGetInteger(POSITION_MAGIC) == MAGIC && TimeTradeServer() - (datetime)PositionGetInteger(POSITION_TIME) >= MaxMinutes * 60)
        {
         trade.SetTypeFillingBySymbol(_Symbol);
         trade.PositionClose(ticket);
         quietUntil = TimeLocal() + 5;
         continue;
        }
      int side = PositionGetInteger(POSITION_TYPE) == POSITION_TYPE_BUY ? 1 : -1;
      double open = PositionGetDouble(POSITION_PRICE_OPEN);
      double sl = PositionGetDouble(POSITION_SL);
      double tp = PositionGetDouble(POSITION_TP);
      double price = side > 0 ? t.bid : t.ask;
      double up = side * (price - open);
      // The best it has been is remembered, also across restarts
      string key = "SCB" + IntegerToString(PositionGetInteger(POSITION_IDENTIFIER));
      double best = GlobalVariableCheck(key) ? GlobalVariableGet(key) : 0;
      if(up > best)
        {
         best = up;
         GlobalVariableSet(key, best);
        }
      if(best < ArmUSD)
         continue;
      double level = open + side * MathMax(MathMax(best * KeepShare, best - TrailUSD), 0.10);
      double gap = MathMax(0.05, nearest);
      level = side > 0 ? MathMin(level, price - gap) : MathMax(level, price + gap);
      level = ToTick(level);
      // Only ever forward, and in steps of at least 0.10 so the broker isn't asked for every tick
      if(sl > 0 && side * (level - sl) < 0.10)
         continue;
      trade.SetExpertMagicNumber((ulong)PositionGetInteger(POSITION_MAGIC));
      if(!trade.PositionModify(ticket, level, tp))
         Print("SOLSENSE sharp scalper: couldn't move a stop: ", trade.ResultRetcodeDescription());
     }
  }

// How far the price has moved within the last few seconds: 1 sharp up, -1 sharp down, 0 nothing
int Sharp(double usual)
  {
   moveKnown = false;
   lastMove = 0;
   MqlTick t, past[];
   if(!SymbolInfoTick(_Symbol, t) || t.bid <= 0 || TimeTradeServer() - t.time > 30)
      return 0;
   ulong from = (ulong)t.time_msc - (ulong)MoveSeconds * 1000;
   int n = CopyTicksRange(_Symbol, past, COPY_TICKS_INFO, from, (ulong)t.time_msc);
   if(n < 2 || usual <= 0 || past[0].bid <= 0 || t.time_msc - past[0].time_msc < (long)(MoveSeconds - 2) * 1000)
      return 0;
   moveKnown = true;
   lastMove = t.bid - past[0].bid;
   lastNeed = MathMax(MoveTimes * usual, 0.5);
   if(MathAbs(lastMove) < lastNeed)
      return 0;
   return lastMove > 0 ? 1 : -1;
  }

// The way the finished candles of one timeframe are going
int Way(ENUM_TIMEFRAMES frame)
  {
   double c[];
   int n = CopyClose(_Symbol, frame, 1, 200, c);
   if(n < 30)
      return 0;
   double fast = c[0], slow = c[0];
   for(int i = 1; i < n; i++)
     {
      fast += 2.0 / 10.0 * (c[i] - fast);
      slow += 2.0 / 22.0 * (c[i] - slow);
     }
   return fast > slow ? 1 : -1;
  }

// The trend both timeframes agree on, or 0
int Trend()
  {
   int five = Way(PERIOD_M5);
   return Way(PERIOD_M1) == five ? five : 0;
  }

// The way to add another trade, or 0: the trend still holds, every open trade has its stop in
// profit, and the price has moved on past the newest one
int AddWay()
  {
   MqlTick t;
   if(!Hedging() || !SymbolInfoTick(_Symbol, t))
      return 0;
   int side = 0;
   long newestAt = 0;
   double newest = 0;
   for(int i = PositionsTotal() - 1; i >= 0; i--)
     {
      if(PositionGetTicket(i) == 0 || PositionGetString(POSITION_SYMBOL) != _Symbol || !Ours(PositionGetInteger(POSITION_MAGIC)))
         continue;
      int one = PositionGetInteger(POSITION_TYPE) == POSITION_TYPE_BUY ? 1 : -1;
      double open = PositionGetDouble(POSITION_PRICE_OPEN);
      double sl = PositionGetDouble(POSITION_SL);
      if((side != 0 && one != side) || sl <= 0 || one * (sl - open) <= 0)
         return 0;
      side = one;
      if(PositionGetInteger(POSITION_TIME_MSC) >= newestAt)
        {
         newestAt = PositionGetInteger(POSITION_TIME_MSC);
         newest = open;
        }
     }
   if(side == 0 || side * ((side > 0 ? t.bid : t.ask) - newest) < StepUSD || Trend() != side)
      return 0;
   return side;
  }

void Work()
  {
   if(!IsDemo())
     { Comment("SOLSENSE sharp scalper\nDemo accounts only. It does nothing on this account."); return; }
   if(!IsGold())
     { Comment("SOLSENSE sharp scalper\nPut me on a gold chart (XAUUSD or GOLD)."); return; }
   Look();

   // Note when the last trade closed: the quiet spell is counted from then
   int open = Count();
   if(open == 0 && hadTrades)
     {
      flatSince = TimeLocal();
      if(quietUntil < TimeLocal() + 5)
         quietUntil = TimeLocal() + 5;
     }
   hadTrades = open > 0;

   if(StartNow && !started && TimeLocal() - startTried >= 10)
     {
      startTried = TimeLocal();
      int way = Way(PERIOD_M5);
      if(open > 0)
         started = true;
      else if(way != 0)
        {
         started = Enter(way, "starting");
         if(started)
            open = Count();
        }
     }

   double usual = Usual();
   int sharp = Sharp(usual);
   if(TimeLocal() >= quietUntil)
     {
      int way = 0;
      string why = "";
      if(open == 0)
        {
         if(sharp != 0)
           { way = sharp; why = "sharp move"; }
         else if(moveKnown && TimeLocal() - flatSince >= QuietMinutes * 60)
           {
            int trend = Trend();
            if(trend != 0 && trend * lastMove >= PushTimes * usual)
              { way = trend; why = "trend"; }
           }
         if(way == 0 && NeverWaitMinutes > 0 && TimeLocal() - flatSince >= NeverWaitMinutes * 60)
           { way = Way(PERIOD_M1); why = "not waiting"; }
        }
      else if(open < MaxTrades)
        { way = AddWay(); why = "adding to the trend"; }
      if(way != 0)
        {
         Enter(way, why);
         if(quietUntil < TimeLocal() + 2)
            quietUntil = TimeLocal() + 2;
        }
     }

   MqlTick t;
   double spread = SymbolInfoTick(_Symbol, t) ? t.ask - t.bid : 0;
   Comment("SOLSENSE sharp scalper 1.30 (demo)\n",
           "Trades open: ", IntegerToString(Count()), "\n",
           "Trend: ", Trend() > 0 ? "up" : Trend() < 0 ? "down" : "not clear", "\n",
           "Today: ", DoubleToString(DayProfit(), 2), " ", AccountInfoString(ACCOUNT_CURRENCY), "\n",
           "Spread: ", DoubleToString(spread, _Digits), "\n",
           "Move in ", IntegerToString(MoveSeconds), "s: ", DoubleToString(lastMove, 2), ", trades at ", DoubleToString(lastNeed, 2), "\n",
           said);
  }
