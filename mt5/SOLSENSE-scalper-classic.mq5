//+------------------------------------------------------------------+
//| SOLSENSE gold scalper: quick gold trades on 1 and 5 minutes.     |
//| Demo accounts only. It runs by itself: no key, no website.       |
//| Put it on a gold chart, any timeframe, with Algo Trading on.     |
//|                                                                  |
//| The rule, on each finished candle: with the 9 average above the  |
//| 21 average, a candle that dips to the 9 and closes back above    |
//| it, green, is bought. The other way round is sold. A 1-minute    |
//| trade must also agree with the 5-minute direction.               |
//|                                                                  |
//| Each trade's stop moves up as it gains: to the entry once it is  |
//| half way to its target, then to lock part of the profit.         |
//|                                                                  |
//| In tests on 2025-2026 gold prices it LOST money once the         |
//| broker's spread was counted. It's for practice.                  |
//+------------------------------------------------------------------+
#property copyright "SOLSENSE"
#property version   "1.10"
#include <Trade\Trade.mqh>

input double Lots           = 0.01; // Size of each trade, in lots
input int    MaxTrades      = 5;    // Most trades open at once
input double StopATR        = 1.5;  // Stop loss, in average candle ranges
input double TargetATR      = 1.5;  // Take profit, in average candle ranges
input int    MaxCandles     = 15;   // Close a trade after this many of its candles
input double MaxSpreadShare = 0.35; // No trade if the spread is more than this part of the stop
input double DayLossPercent = 5.0;  // No new trades after losing this % of the account in a day
input bool   StartNow       = true; // Open one trade as soon as it starts
input bool   MoveStop       = true; // Move each stop up as its trade gains

#define MAGIC_M1 7073001
#define MAGIC_M5 7073005

CTrade   trade;
datetime seen1 = 0;
datetime seen5 = 0;
datetime movedAt = 0;
datetime startTried = 0;
bool     started = false;
string   said = "Watching for a price";

struct Look
  {
   int      trend;
   int      signal;
   double   range;
   datetime bar;
  };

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

// The last finished candles of one timeframe: direction, signal and the usual candle size
bool Read(ENUM_TIMEFRAMES tf, Look &look)
  {
   MqlRates r[];
   int n = CopyRates(_Symbol, tf, 1, 200, r); // oldest first
   if(n < 50)
      return false;
   double fast = r[0].close, slow = r[0].close, range = r[0].high - r[0].low;
   for(int i = 1; i < n; i++)
     {
      double p = r[i - 1].close;
      fast += 2.0 / 10.0 * (r[i].close - fast);
      slow += 2.0 / 22.0 * (r[i].close - slow);
      double one = MathMax(r[i].high - r[i].low, MathMax(MathAbs(r[i].high - p), MathAbs(r[i].low - p)));
      range += (one - range) / 14.0;
     }
   int last = n - 1;
   look.trend = fast > slow ? 1 : -1;
   look.signal = 0;
   if(look.trend > 0 && r[last].low <= fast && r[last].close > fast && r[last].close > r[last].open)
      look.signal = 1;
   if(look.trend < 0 && r[last].high >= fast && r[last].close < fast && r[last].close < r[last].open)
      look.signal = -1;
   look.range = range;
   look.bar = r[last].time;
   return true;
  }

bool Ours(long magic) { return magic == MAGIC_M1 || magic == MAGIC_M5; }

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

bool Enter(int side, double range, ulong magic, string note)
  {
   MqlTick t;
   if(!SymbolInfoTick(_Symbol, t) || t.bid <= 0 || t.ask <= 0 || TimeTradeServer() - t.time > 120)
     { said = "No fresh gold price: the market may be closed"; return false; }
   if(!TerminalInfoInteger(TERMINAL_TRADE_ALLOWED) || !MQLInfoInteger(MQL_TRADE_ALLOWED)
      || !AccountInfoInteger(ACCOUNT_TRADE_ALLOWED) || !AccountInfoInteger(ACCOUNT_TRADE_EXPERT))
     { said = "Trading is off: press the Algo Trading button, and allow it for this robot"; return false; }
   if(Hedging())
     {
      if(Count() >= MaxTrades)
        { said = "The most trades allowed are already open"; return false; }
     }
   else if(PositionSelect(_Symbol))
     { said = "This account holds one gold position at a time (netting). Open a hedging demo for several."; return false; }
   if(DayProfit() <= -AccountInfoDouble(ACCOUNT_BALANCE) * DayLossPercent / 100.0)
     { said = "Stopped for today: the daily loss limit is reached"; return false; }

   double spread = t.ask - t.bid;
   double least = (double)(SymbolInfoInteger(_Symbol, SYMBOL_TRADE_STOPS_LEVEL) + 1) * _Point + spread;
   double stop = MathMax(range * StopATR, least);
   double aim = MathMax(range * TargetATR, least);
   if(spread > stop * MaxSpreadShare)
     { said = "Spread too wide for a quick trade: " + DoubleToString(spread, _Digits); return false; }

   double step = SymbolInfoDouble(_Symbol, SYMBOL_VOLUME_STEP);
   double small = SymbolInfoDouble(_Symbol, SYMBOL_VOLUME_MIN);
   double big = SymbolInfoDouble(_Symbol, SYMBOL_VOLUME_MAX);
   if(step <= 0 || small <= 0)
      return false;
   double lots = MathMin(big, MathMax(small, MathFloor(Lots / step + 0.000001) * step));

   double price = side > 0 ? t.ask : t.bid;
   double need = 0;
   if(!OrderCalcMargin(side > 0 ? ORDER_TYPE_BUY : ORDER_TYPE_SELL, _Symbol, lots, price, need)
      || need > AccountInfoDouble(ACCOUNT_MARGIN_FREE) * 0.5)
     { said = "Not enough free margin for another trade"; return false; }

   double sl = ToTick(price - side * stop);
   double tp = ToTick(price + side * aim);
   trade.SetExpertMagicNumber(magic);
   trade.SetTypeFillingBySymbol(_Symbol);
   trade.SetDeviationInPoints(50);
   if(side > 0)
      trade.Buy(NormalizeDouble(lots, 8), _Symbol, 0, sl, tp, note);
   else
      trade.Sell(NormalizeDouble(lots, 8), _Symbol, 0, sl, tp, note);
   uint code = trade.ResultRetcode();
   if(code != TRADE_RETCODE_DONE && code != TRADE_RETCODE_PLACED && code != TRADE_RETCODE_DONE_PARTIAL)
     {
      said = "Broker refused the trade: " + trade.ResultRetcodeDescription();
      Print("SOLSENSE scalper: ", said);
      return false;
     }
   said = (side > 0 ? "Bought " : "Sold ") + DoubleToString(lots, 2) + " lots on " + note;
   Print("SOLSENSE scalper: ", said);
   return true;
  }

void CloseOld()
  {
   for(int i = PositionsTotal() - 1; i >= 0; i--)
     {
      ulong ticket = PositionGetTicket(i);
      if(ticket == 0 || PositionGetString(POSITION_SYMBOL) != _Symbol || !Ours(PositionGetInteger(POSITION_MAGIC)))
         continue;
      int seconds = PositionGetInteger(POSITION_MAGIC) == MAGIC_M5 ? 300 : 60;
      if(TimeTradeServer() - (datetime)PositionGetInteger(POSITION_TIME) < MaxCandles * seconds)
         continue;
      trade.SetTypeFillingBySymbol(_Symbol);
      trade.PositionClose(ticket);
     }
  }

// Once a minute, from the last finished candle. "One stop" is the distance the trade started with, which is also
// how far its target is: half way there the stop goes to the entry, three quarters of the way it locks 0.4.
void MoveStops()
  {
   datetime bar = iTime(_Symbol, PERIOD_M1, 0);
   MqlRates b[];
   MqlTick t;
   if(!MoveStop || bar == 0 || bar == movedAt || CopyRates(_Symbol, PERIOD_M1, 1, 1, b) != 1 || !SymbolInfoTick(_Symbol, t))
      return;
   movedAt = bar;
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
      double lock = best >= 0.75 ? 0.4 : best >= 0.5 ? 0.05 : -1.0;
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
     { Comment("SOLSENSE gold scalper\nDemo accounts only. It does nothing on this account."); return; }
   if(!IsGold())
     { Comment("SOLSENSE gold scalper\nPut me on a gold chart (XAUUSD or GOLD)."); return; }
   CloseOld();
   MoveStops();

   Look one, five;
   if(!Read(PERIOD_M1, one) || !Read(PERIOD_M5, five))
     { Comment("SOLSENSE gold scalper\nWaiting for MetaTrader to load the gold candles..."); return; }

   // One trade straight away, the way the 5-minute candles are going
   if(StartNow && !started && TimeCurrent() - startTried >= 10)
     {
      startTried = TimeCurrent();
      if(Count() > 0 || Enter(five.trend, one.range, MAGIC_M1, "M1"))
         started = true;
     }

   if(one.bar != seen1)
     {
      bool first = seen1 == 0;
      seen1 = one.bar;
      if(!first && one.signal != 0 && one.signal == five.trend)
         Enter(one.signal, one.range, MAGIC_M1, "M1");
     }
   if(five.bar != seen5)
     {
      bool first = seen5 == 0;
      seen5 = five.bar;
      if(!first && five.signal != 0)
         Enter(five.signal, five.range, MAGIC_M5, "M5");
     }

   MqlTick t;
   double spread = SymbolInfoTick(_Symbol, t) ? t.ask - t.bid : 0;
   Comment("SOLSENSE gold scalper (demo)\n",
           "Trades open: ", IntegerToString(Count()), " of ", IntegerToString(Hedging() ? MaxTrades : 1), "\n",
           "Today: ", DoubleToString(DayProfit(), 2), " ", AccountInfoString(ACCOUNT_CURRENCY), "\n",
           "Spread: ", DoubleToString(spread, _Digits), "\n",
           "5-minute direction: ", five.trend > 0 ? "up" : "down", "\n",
           said);
  }
