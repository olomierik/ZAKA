//+------------------------------------------------------------------+
//| SOLSENSE sharp-move gold scalper. Demo accounts only.            |
//| Put it on a gold chart, any timeframe, with Algo Trading on.     |
//| It runs by itself: no key, no website.                           |
//|                                                                  |
//| It watches every price. When gold jumps or drops sharply within  |
//| a few seconds, it trades the same way. Each trade has a stop.    |
//| Once a trade is 1.50 up, its stop moves to lock 0.50, then       |
//| follows 1.00 behind the best price. Those are dollars of the     |
//| gold price: with 0.01 lot, 1.00 is one US dollar.                |
//|                                                                  |
//| Tested on October and November 2026 gold prices only. A short    |
//| test on another market's prices: it can lose.                    |
//+------------------------------------------------------------------+
#property copyright "SOLSENSE"
#property version   "1.20"
#include <Trade\Trade.mqh>

input double Lots           = 0.01; // Size of each trade, in lots
input int    MaxTrades      = 4;    // Most trades for one sharp move (fewer on a small account)
input double RiskPercent    = 5.0;  // One move may lose about this % of the account (never less than 1 trade)
input int    MoveSeconds    = 5;    // A sharp move happens within this many seconds
input double MoveTimes      = 2.0;  // ...and is this many usual 1-minute candles big
input double StopUSD        = 6.0;  // First stop, in dollars of gold price
input double ArmUSD         = 1.5;  // The stop starts moving once a trade is this far up
input double LockUSD        = 0.5;  // ...and then keeps at least this much
input double TrailUSD       = 1.0;  // ...following this far behind the best price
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

// Opens the trades for one move. side is 1 to buy, -1 to sell.
bool Enter(int side)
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
     { Say("Spread too wide: " + DoubleToString(spread, _Digits) + " (most allowed " + DoubleToString(MaxSpread, 2) + ")"); return false; }

   double step = SymbolInfoDouble(_Symbol, SYMBOL_VOLUME_STEP);
   double small = SymbolInfoDouble(_Symbol, SYMBOL_VOLUME_MIN);
   double big = SymbolInfoDouble(_Symbol, SYMBOL_VOLUME_MAX);
   if(step <= 0 || small <= 0)
      return false;
   double lots = MathMin(big, MathMax(small, MathFloor(Lots / step + 0.000001) * step));
   double price = side > 0 ? t.ask : t.bid;
   double stop = MathMax(StopUSD, spread + (double)(SymbolInfoInteger(_Symbol, SYMBOL_TRADE_STOPS_LEVEL) + 1) * _Point);
   double loses = 0;
   if(!OrderCalcProfit(side > 0 ? ORDER_TYPE_BUY : ORDER_TYPE_SELL, _Symbol, lots, price, price - side * stop, loses) || loses >= 0)
     { Say("The broker gave no contract details"); return false; }
   int many = (int)MathFloor(AccountInfoDouble(ACCOUNT_EQUITY) * RiskPercent / 100.0 / -loses);
   many = (int)MathMax(1, MathMin(many, MathMin(MaxTrades, 4)));
   if(!Hedging())
      many = 1;

   trade.SetExpertMagicNumber(MAGIC);
   trade.SetTypeFillingBySymbol(_Symbol);
   trade.SetDeviationInPoints(50);
   int opened = 0;
   for(int i = 0; i < many; i++)
     {
      double need = 0;
      if(!OrderCalcMargin(side > 0 ? ORDER_TYPE_BUY : ORDER_TYPE_SELL, _Symbol, lots, price, need) || need > AccountInfoDouble(ACCOUNT_MARGIN_FREE) * 0.8)
        {
         if(opened == 0)
            Say("Not enough free margin for one trade: it needs " + DoubleToString(need, 2));
         break;
        }
      double sl = ToTick(price - side * stop);
      if(side > 0)
         trade.Buy(NormalizeDouble(lots, 8), _Symbol, 0, sl, 0, "SH");
      else
         trade.Sell(NormalizeDouble(lots, 8), _Symbol, 0, sl, 0, "SH");
      uint code = trade.ResultRetcode();
      if(code != TRADE_RETCODE_DONE && code != TRADE_RETCODE_PLACED && code != TRADE_RETCODE_DONE_PARTIAL)
        {
         Say("Broker refused the trade: " + trade.ResultRetcodeDescription());
         break;
        }
      opened++;
     }
   if(opened == 0)
      return false;
   Say((side > 0 ? "Bought " : "Sold ") + IntegerToString(opened) + " x " + DoubleToString(lots, 2) + " lots");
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
      double level = open + side * MathMax(LockUSD, best - TrailUSD);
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
int Sharp()
  {
   MqlTick t, past[];
   if(!SymbolInfoTick(_Symbol, t) || t.bid <= 0 || TimeTradeServer() - t.time > 30)
      return 0;
   ulong from = (ulong)t.time_msc - (ulong)MoveSeconds * 1000;
   int n = CopyTicksRange(_Symbol, past, COPY_TICKS_INFO, from, (ulong)t.time_msc);
   double usual = Usual();
   if(n < 2 || usual <= 0 || past[0].bid <= 0)
      return 0;
   lastMove = t.bid - past[0].bid;
   lastNeed = MathMax(MoveTimes * usual, 0.5);
   if(t.time_msc - past[0].time_msc < (long)(MoveSeconds - 2) * 1000 || MathAbs(lastMove) < lastNeed)
      return 0;
   return lastMove > 0 ? 1 : -1;
  }

// The way the last 5-minute candles are going, for the first trade
int FiveWay()
  {
   double c[];
   int n = CopyClose(_Symbol, PERIOD_M5, 1, 60, c);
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

void Work()
  {
   if(!IsDemo())
     { Comment("SOLSENSE sharp scalper\nDemo accounts only. It does nothing on this account."); return; }
   if(!IsGold())
     { Comment("SOLSENSE sharp scalper\nPut me on a gold chart (XAUUSD or GOLD)."); return; }
   Look();

   if(StartNow && !started && TimeLocal() - startTried >= 10)
     {
      startTried = TimeLocal();
      int way = FiveWay();
      if(Count() > 0)
         started = true;
      else if(way != 0)
         started = Enter(way);
     }

   int sharp = Sharp();
   if(sharp != 0 && Count() == 0 && TimeLocal() >= quietUntil)
     {
      Enter(sharp);
      quietUntil = TimeLocal() + 5;
     }
   if(Count() > 0)
      quietUntil = TimeLocal() + 5;

   MqlTick t;
   double spread = SymbolInfoTick(_Symbol, t) ? t.ask - t.bid : 0;
   Comment("SOLSENSE sharp scalper 1.20 (demo)\n",
           "Trades open: ", IntegerToString(Count()), "\n",
           "Today: ", DoubleToString(DayProfit(), 2), " ", AccountInfoString(ACCOUNT_CURRENCY), "\n",
           "Spread: ", DoubleToString(spread, _Digits), "\n",
           "Move in ", IntegerToString(MoveSeconds), "s: ", DoubleToString(lastMove, 2), ", trades at ", DoubleToString(lastNeed, 2), "\n",
           said);
  }
