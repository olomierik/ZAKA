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
//| It draws what it sees: the two averages (the thick one is green  |
//| to buy, red to sell, grey to wait), the prices that would set    |
//| it off, and an arrow for every trade. It scans the 1-minute      |
//| candles for entries and the 5-minute ones for the trend.         |
//|                                                                  |
//| Each stop starts 3.00 away. Once a trade is 1.50 up, its stop    |
//| locks most of the gain and follows the best price. These are     |
//| dollars of the gold price: with 0.01 lot, 1.00 is one US dollar. |
//| A trade's size is never more than 0.30 lot.                      |
//|                                                                  |
//| Tested on August to November 2026 gold prices from another       |
//| market. It LOST in August. The sharp-move trades alone           |
//| (TrendTrades off) made money in all four months.                 |
//+------------------------------------------------------------------+
#property copyright "SOLSENSE"
#property version   "1.70"
#include <Trade\Trade.mqh>

input ENUM_TIMEFRAMES EntryFrame = PERIOD_M1; // Candles it reads for entries (put the chart on this)
input ENUM_TIMEFRAMES TrendFrame = PERIOD_M5; // Candles that must agree on the trend
input double RiskPercent    = 0.5;  // A new trade may lose about this % of the account at its stop
input double MaxLots        = 0.30; // Biggest trade (never more than 0.30)
input int    MaxTrades      = 5;    // Most trades open while a trend runs
input double StepUSD        = 1.0;  // Add one only after price moves this far past the last
input int    MoveSeconds    = 5;    // A sharp move happens within this many seconds
input double MoveTimes      = 3.0;  // ...and is this many usual 1-minute candles big
input bool   TrendTrades    = true; // Also trade the trend between sharp moves (more trades; LOST in Aug)
input double TrendFromBalance = 500; // ...but only once the account holds this much (0 = from the start)
input int    QuietMinutes   = 10;   // With nothing open this long, join an agreed trend
input double PushTimes      = 0.8;  // ...once price moves its way by this many usual candles
input int    NeverWaitMinutes = 0;  // 0 = off. Else trade the 1-minute trend after this long (LOST in tests)
input double StopUSD        = 3.0;  // First stop, in dollars of gold price
input double ArmUSD         = 1.5;  // The stop starts moving once a trade is this far up
input double KeepShare      = 0.8;  // ...and keeps at least this share of the best gain
input double TrailUSD       = 0.6;  // ...never more than this far behind it
input double TargetUSD      = 0;    // 0 = off. A fixed take profit (small ones LOST in tests)
input double RsiMax         = 80;   // No buy with RSI above this, no sell below 100 minus it (0 = off)
input bool   Draw           = true; // Draw the lines, the trigger prices and the trades on the chart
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
double   pastPrice = 0, addAt = 0;
int      addSide = 0;
datetime drawnBar = 0;
bool     marksDue = true;

#define PRE "SOL_"
#define SHOWN 120
string   said = "Watching every price for a sharp move";
string   lastPrinted = "";
double   lastMove = 0, lastNeed = 0;

int OnInit()
  {
   drawnBar = 0;
   marksDue = true;
   if(Draw)
      ChartSetInteger(0, CHART_SHIFT, true);
   EventSetTimer(1);
   return INIT_SUCCEEDED;
  }

void OnDeinit(const int reason)
  {
   EventKillTimer();
   ObjectsDeleteAll(0, PRE);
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
   double tp = TargetUSD > 0 ? ToTick(price + side * MathMax(TargetUSD, stop - StopUSD + spread + 0.10)) : 0;
   if(side > 0)
      trade.Buy(NormalizeDouble(lots, 8), _Symbol, 0, sl, tp, "SH");
   else
      trade.Sell(NormalizeDouble(lots, 8), _Symbol, 0, sl, tp, "SH");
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
   pastPrice = past[0].bid;
   lastMove = t.bid - past[0].bid;
   lastNeed = MathMax(MoveTimes * usual, 0.5);
   if(MathAbs(lastMove) < lastNeed)
      return 0;
   return lastMove > 0 ? 1 : -1;
  }

// Trend trades only when switched on and the account is big enough to take their losing spells
bool TrendOn()
  {
   return TrendTrades && AccountInfoDouble(ACCOUNT_BALANCE) >= TrendFromBalance;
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
   int slow = Way(TrendFrame);
   return Way(EntryFrame) == slow ? slow : 0;
  }

// The way to add another trade, or 0: the trend still holds, every open trade has its stop in
// profit, and the price has moved on past the newest one
int AddWay()
  {
   addAt = 0;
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
   if(side == 0 || Trend() != side)
      return 0;
   addAt = newest + side * StepUSD;
   addSide = side;
   if(side * ((side > 0 ? t.bid : t.ask) - newest) < StepUSD)
      return 0;
   return side;
  }

// 0 to 100: how one-sided the last 1-minute candles were
double Rsi()
  {
   double c[];
   int n = CopyClose(_Symbol, PERIOD_M1, 1, 200, c);
   if(n < 30)
      return 50;
   double up = 0, down = 0;
   for(int i = 1; i < n; i++)
     {
      double change = c[i] - c[i - 1];
      up += (MathMax(change, 0.0) - up) / 14.0;
      down += (MathMax(-change, 0.0) - down) / 14.0;
     }
   return up + down > 0 ? 100.0 * up / (up + down) : 50;
  }

void Quiet(string name)
  {
   ObjectSetInteger(0, name, OBJPROP_SELECTABLE, false);
   ObjectSetInteger(0, name, OBJPROP_HIDDEN, true);
  }

void Segment(string name, datetime t1, double p1, datetime t2, double p2, color c, int width)
  {
   if(ObjectFind(0, name) < 0)
     {
      ObjectCreate(0, name, OBJ_TREND, 0, t1, p1, t2, p2);
      ObjectSetInteger(0, name, OBJPROP_RAY_RIGHT, false);
      Quiet(name);
     }
   ObjectMove(0, name, 0, t1, p1);
   ObjectMove(0, name, 1, t2, p2);
   ObjectSetInteger(0, name, OBJPROP_COLOR, c);
   ObjectSetInteger(0, name, OBJPROP_WIDTH, width);
  }

void Words(string name, datetime when, double price, string text, color c, ENUM_ANCHOR_POINT anchor)
  {
   if(ObjectFind(0, name) < 0)
     {
      ObjectCreate(0, name, OBJ_TEXT, 0, when, price);
      ObjectSetString(0, name, OBJPROP_FONT, "Arial");
      ObjectSetInteger(0, name, OBJPROP_FONTSIZE, 8);
      Quiet(name);
     }
   ObjectMove(0, name, 0, when, price);
   ObjectSetString(0, name, OBJPROP_TEXT, text);
   ObjectSetInteger(0, name, OBJPROP_COLOR, c);
   ObjectSetInteger(0, name, OBJPROP_ANCHOR, anchor);
  }

// A dashed price line with words on it. A price of 0 takes it away.
void Level(string name, double price, color c, string text)
  {
   if(price <= 0)
     {
      ObjectDelete(0, name);
      ObjectDelete(0, name + "_t");
      return;
     }
   if(ObjectFind(0, name) < 0)
     {
      ObjectCreate(0, name, OBJ_HLINE, 0, 0, price);
      ObjectSetInteger(0, name, OBJPROP_STYLE, STYLE_DASH);
      Quiet(name);
     }
   ObjectSetDouble(0, name, OBJPROP_PRICE, price);
   ObjectSetInteger(0, name, OBJPROP_COLOR, c);
   Words(name + "_t", iTime(_Symbol, _Period, 0), price, text + " " + DoubleToString(price, _Digits), c, ANCHOR_RIGHT_LOWER);
  }

void Banner(string name, int down, string text, color c, int size)
  {
   if(ObjectFind(0, name) < 0)
     {
      ObjectCreate(0, name, OBJ_LABEL, 0, 0, 0);
      ObjectSetInteger(0, name, OBJPROP_CORNER, CORNER_RIGHT_UPPER);
      ObjectSetInteger(0, name, OBJPROP_ANCHOR, ANCHOR_RIGHT_UPPER);
      ObjectSetInteger(0, name, OBJPROP_XDISTANCE, 12);
      ObjectSetInteger(0, name, OBJPROP_YDISTANCE, down);
      ObjectSetString(0, name, OBJPROP_FONT, "Arial Bold");
      ObjectSetInteger(0, name, OBJPROP_FONTSIZE, size);
      Quiet(name);
     }
   ObjectSetString(0, name, OBJPROP_TEXT, text);
   ObjectSetInteger(0, name, OBJPROP_COLOR, c);
  }

// The two averages of the entry candles. The thick one is coloured by what the bot would do then:
// green to buy, red to sell (both timeframes agree), grey to wait.
void DrawLines()
  {
   datetime bar = iTime(_Symbol, EntryFrame, 0);
   int quick = PeriodSeconds(EntryFrame), wide = PeriodSeconds(TrendFrame);
   if(bar == 0 || bar == drawnBar)
      return;
   MqlRates one[], five[];
   int n = CopyRates(_Symbol, EntryFrame, 1, 320, one);
   int m = CopyRates(_Symbol, TrendFrame, 1, 264, five);
   if(n < 40 || m < 30)
      return;
   int way5[];
   ArrayResize(way5, m);
   double f = five[0].close, s = f;
   for(int i = 0; i < m; i++)
     {
      f += 2.0 / 10.0 * (five[i].close - f);
      s += 2.0 / 22.0 * (five[i].close - s);
      way5[i] = f > s ? 1 : -1;
     }
   double fast = one[0].close, slow = fast;
   int k = 0;
   for(int i = 1; i < n; i++)
     {
      double wasFast = fast, wasSlow = slow;
      fast += 2.0 / 10.0 * (one[i].close - fast);
      slow += 2.0 / 22.0 * (one[i].close - slow);
      while(k + 1 < m && five[k + 1].time + wide <= one[i].time + quick)
         k++;
      if(i < n - SHOWN)
         continue;
      int way = fast > slow ? 1 : -1;
      color c = way != way5[k] ? clrGray : way > 0 ? clrLimeGreen : clrTomato;
      string slot = IntegerToString(n - 1 - i);
      Segment(PRE + "fast" + slot, one[i - 1].time, wasFast, one[i].time, fast, clrGold, 1);
      Segment(PRE + "slow" + slot, one[i - 1].time, wasSlow, one[i].time, slow, c, 3);
     }
   drawnBar = bar;
  }

// An arrow where it bought or sold, and what each trade made where it closed
void DrawMarks()
  {
   datetime now = TimeTradeServer();
   if(!marksDue || !HistorySelect(now - 86400, now + 86400))
      return;
   double away = Usual() * 0.8;
   for(int i = 0; i < HistoryDealsTotal(); i++)
     {
      ulong deal = HistoryDealGetTicket(i);
      if(deal == 0 || HistoryDealGetString(deal, DEAL_SYMBOL) != _Symbol || !Ours(HistoryDealGetInteger(deal, DEAL_MAGIC)))
         continue;
      string name = PRE + "deal" + IntegerToString((long)deal);
      if(ObjectFind(0, name) >= 0)
         continue;
      datetime when = (datetime)HistoryDealGetInteger(deal, DEAL_TIME);
      double price = HistoryDealGetDouble(deal, DEAL_PRICE);
      long entry = HistoryDealGetInteger(deal, DEAL_ENTRY);
      bool buy = HistoryDealGetInteger(deal, DEAL_TYPE) == DEAL_TYPE_BUY;
      if(entry == DEAL_ENTRY_IN)
        {
         color c = buy ? clrDodgerBlue : clrOrangeRed;
         ObjectCreate(0, name, OBJ_ARROW, 0, when, price);
         ObjectSetInteger(0, name, OBJPROP_ARROWCODE, buy ? 233 : 234);
         ObjectSetInteger(0, name, OBJPROP_ANCHOR, buy ? ANCHOR_TOP : ANCHOR_BOTTOM);
         ObjectSetInteger(0, name, OBJPROP_COLOR, c);
         ObjectSetInteger(0, name, OBJPROP_WIDTH, 3);
         Quiet(name);
         Words(name + "_t", when, price + (buy ? -away : away) * 2.0,
               (buy ? "BUY " : "SELL ") + DoubleToString(HistoryDealGetDouble(deal, DEAL_VOLUME), 2), c, buy ? ANCHOR_UPPER : ANCHOR_LOWER);
        }
      else if(entry == DEAL_ENTRY_OUT)
        {
         double made = HistoryDealGetDouble(deal, DEAL_PROFIT) + HistoryDealGetDouble(deal, DEAL_SWAP) + HistoryDealGetDouble(deal, DEAL_COMMISSION);
         Words(name, when, price, (made >= 0 ? "+" : "") + DoubleToString(made, 2), made >= 0 ? clrLimeGreen : clrTomato, ANCHOR_LEFT);
        }
     }
   marksDue = false;
  }

string Frame(ENUM_TIMEFRAMES frame)
  {
   return StringSubstr(EnumToString(frame), 7);
  }

void Picture(int open)
  {
   if(!Draw)
      return;
   DrawLines();
   DrawMarks();
   int trend = Trend();
   Banner(PRE + "way", 20, trend > 0 ? "BUY" : trend < 0 ? "SELL" : "WAIT", trend > 0 ? clrLimeGreen : trend < 0 ? clrTomato : clrGray, 22);
   Banner(PRE + "why", 54, trend > 0 ? "Trend is up" : trend < 0 ? "Trend is down" : "No clear trend: only a sharp move trades", clrSilver, 9);
   Banner(PRE + "tf", 70, "Scans " + Frame(EntryFrame) + " and " + Frame(TrendFrame) + (_Period != EntryFrame ? ": set the chart to " + Frame(EntryFrame) : ""), _Period != EntryFrame ? clrGold : clrSilver, 9);
   // the prices that would set it off right now
   bool ready = open == 0 && moveKnown && lastNeed > 0;
   Level(PRE + "buy", ready ? pastPrice + lastNeed : 0, clrDodgerBlue, "BUY if price jumps to");
   Level(PRE + "sell", ready ? pastPrice - lastNeed : 0, clrOrangeRed, "SELL if price drops to");
   Level(PRE + "add", open > 0 && open < MaxTrades ? addAt : 0, addSide > 0 ? clrDodgerBlue : clrOrangeRed, addSide > 0 ? "Buys more above" : "Sells more below");
   ChartRedraw();
  }

void OnTradeTransaction(const MqlTradeTransaction &what, const MqlTradeRequest &request, const MqlTradeResult &result)
  {
   if(what.type == TRADE_TRANSACTION_DEAL_ADD)
      marksDue = true;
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
      int way = Way(TrendFrame);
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
           {
            // never against a trend that both timeframes agree on
            if(Trend() == -sharp)
               Say("Sharp move skipped: it goes against the trend");
            else
              { way = sharp; why = "sharp move"; }
           }
         else if(TrendOn() && moveKnown && TimeLocal() - flatSince >= QuietMinutes * 60)
           {
            int trend = Trend();
            if(trend != 0 && trend * lastMove >= PushTimes * usual)
              { way = trend; why = "trend"; }
           }
         if(way == 0 && NeverWaitMinutes > 0 && TimeLocal() - flatSince >= NeverWaitMinutes * 60)
           { way = Way(EntryFrame); why = "not waiting"; }
        }
      else if(open < MaxTrades)
        { way = AddWay(); why = "adding to the trend"; }
      // a new run doesn't start at the very top or bottom
      if(way != 0 && open == 0 && RsiMax > 0)
        {
         double rsi = Rsi();
         if(way > 0 ? rsi > RsiMax : rsi < 100 - RsiMax)
           {
            Say("Skipped: RSI says the move has already gone far");
            way = 0;
           }
        }
      if(way != 0)
        {
         Enter(way, why);
         if(quietUntil < TimeLocal() + 2)
            quietUntil = TimeLocal() + 2;
        }
     }

   MqlTick t;
   double spread = SymbolInfoTick(_Symbol, t) ? t.ask - t.bid : 0;
   Comment("SOLSENSE sharp scalper 1.70 (demo)\n",
           "Trades open: ", IntegerToString(Count()), "\n",
           "Trend: ", Trend() > 0 ? "up" : Trend() < 0 ? "down" : "not clear", "\n",
           "Today: ", DoubleToString(DayProfit(), 2), " ", AccountInfoString(ACCOUNT_CURRENCY), "\n",
           "Spread: ", DoubleToString(spread, _Digits), "\n",
           "RSI: ", DoubleToString(Rsi(), 0), "\n",
           "Trades: ", TrendOn() ? "sharp moves and the trend" : "sharp moves only" + (TrendTrades ? ", trend too from " + DoubleToString(TrendFromBalance, 0) : ""), "\n",
           "Move in ", IntegerToString(MoveSeconds), "s: ", DoubleToString(lastMove, 2), ", trades at ", DoubleToString(lastNeed, 2), "\n",
           said);
   Picture(Count());
  }
