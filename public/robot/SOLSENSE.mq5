//+------------------------------------------------------------------+
//| SOLSENSE robot for MetaTrader 5                                  |
//| https://arcsense.site/brokers                                    |
//|                                                                  |
//| What it does: about once a minute it tells SOLSENSE how this     |
//| account stands, and places or closes the trades it's told to.    |
//| On a demo account it can also trade gold by the hour, by three   |
//| rules at the end of this file, if you turn that on at SOLSENSE.  |
//| It never sends your password (it can't see it) and never touches |
//| a trade you made yourself.                                       |
//| On a real-money account it does nothing until you type an amount |
//| in RealMoney: the most, in dollars, the agents may hold there.   |
//| Everything it knows how to do is in this file.                   |
//+------------------------------------------------------------------+
#property copyright "SOLSENSE"
#property link      "https://arcsense.site/brokers"
#property version   "4.00"
#property description "Follows the seven SOLSENSE agents on your own account."
#property description "Allow https://arcsense.site in Tools > Options > Expert Advisors first."

#include <Trade/Trade.mqh>

input string Key = "";       // Your SOLSENSE key
input double RealMoney = 0;  // Real accounts only: the most dollars the agents may hold (0 = no real trades)

#define HOME     "https://arcsense.site"
#define VERSION  4
#define MAGIC    7072026
#define PART     0.31        // No single trade may be a bigger part of the account than this
#define FAR_STOP 0.25        // On a real account every buy leaves a stop this far below at the broker, in case this computer is off
#define MARK     "SOLSENSE."
#define GOLD     7072027     // Gold by the hour: its trades carry their own number, and the agents' other trades never touch them
#define GOLD_MOST 0.04       // The most of the account one gold trade may risk, when the broker's smallest is bigger than asked for
#define GOLD_DAY 0.04        // No new gold trade once the account is down this much on the day
#define GOLD_TIMES 5.0       // A gold trade is never bigger than this many times the account

CTrade   trade;
string   watched[];          // The agents' markets, by this broker's names
bool     wantNames = false;  // SOLSENSE asked for the broker's list of symbols
string   refused[];          // "tag|code" of buys and sales that didn't happen, until SOLSENSE has heard
ulong    nextAt = 0;         // When to call again, in milliseconds since the computer started
double   me = 0;             // This copy of the robot
bool     stopped = false;
string   shown = "";
//--- Gold by the hour. SOLSENSE says whether, how much to risk, and how far to trust each rule. The rest happens here.
string   goldName = "";      // Gold at this broker
double   goldRisk = 0;       // Part of the account a trade may lose at its stop
double   goldTrust[3] = {0, 0, 0};
ulong    goldHeard = 0;      // When SOLSENSE last said so
bool     goldOut = false;    // Told to close them all
string   goldWhy = "";       // Why the last chance wasn't taken

//--- What the chart says -------------------------------------------------
void Show(string text)
  {
   shown = text;
   Comment("SOLSENSE robot\n" + text + "\nLast update " + TimeToString(TimeLocal(), TIME_DATE | TIME_MINUTES));
  }

//--- Only one copy at a time in this MetaTrader --------------------------
bool Mine()
  {
   double owner = 0, at = 0;
   if(GlobalVariableGet(MARK + "owner", owner) && GlobalVariableGet(MARK + "at", at) && owner != me && (double)TimeLocal() - at < 90)
      return false;
   GlobalVariableSet(MARK + "owner", me);
   GlobalVariableSet(MARK + "at", (double)TimeLocal());
   return true;
  }
string RunId()
  {
   double id = 0;
   if(!GlobalVariableGet(MARK + "id", id) || id < 1)
     {
      id = (double)(1 + MathRand()) * 32768.0 + (double)MathRand();
      GlobalVariableSet(MARK + "id", id);
     }
   return DoubleToString(id, 0);
  }

int OnInit()
  {
   MathSrand((int)(GetTickCount64() ^ (ulong)TimeLocal()));
   me = (double)(1 + MathRand()) * 32768.0 + (double)MathRand();
   trade.SetExpertMagicNumber(MAGIC);
   trade.SetDeviationInPoints(100);
   trade.SetAsyncMode(false);
   trade.LogLevel(LOG_LEVEL_ERRORS);
   string key = CleanKey();
   if(StringLen(key) != 43)
     {
      stopped = true;
      Show("Paste your SOLSENSE key: press F7, open Inputs, and put it in Key.\nYou get the key at arcsense.site/brokers");
      return INIT_SUCCEEDED;
     }
   if(IsReal() && RealMoney <= 0)
      Show("This is a real-money account. The robot does nothing here until you type an amount in RealMoney.");
   else
      Show("Starting...");
   nextAt = GetTickCount64() + 2000;
   EventSetTimer(1);
   return INIT_SUCCEEDED;
  }
void OnDeinit(const int reason)
  {
   EventKillTimer();
   double owner = 0;
   if(GlobalVariableGet(MARK + "owner", owner) && owner == me)
      GlobalVariableDel(MARK + "owner");
   Comment("");
  }
void OnTick() { }

void OnTimer()
  {
   if(!stopped && goldName != "" && TerminalInfoInteger(TERMINAL_CONNECTED) && Mine())
      GoldNow();
   if(stopped || GetTickCount64() < nextAt)
      return;
   nextAt = GetTickCount64() + 60000;
   if(!Mine())
     {
      Show("The robot is already running on another chart. Remove it from one of them.");
      return;
     }
   if(!TerminalInfoInteger(TERMINAL_CONNECTED) || AccountInfoInteger(ACCOUNT_LOGIN) == 0)
     {
      Show("Waiting for MetaTrader to connect to your broker.");
      nextAt = GetTickCount64() + 5000;
      return;
     }
   Call();
  }

//--- Real money -----------------------------------------------------------
bool IsDemo() { return AccountInfoInteger(ACCOUNT_TRADE_MODE) == ACCOUNT_TRADE_MODE_DEMO; }
bool IsReal() { return AccountInfoInteger(ACCOUNT_TRADE_MODE) == ACCOUNT_TRADE_MODE_REAL; }
//--- What one lot is worth in dollars. Zero when it can't be told: then nothing is bought.
double LotUsd(string symbol, double price)
  {
   // Priced in dollars: shares, US indexes, coins, gold, EURUSD. Brokers often give those a "base" of USD too, so this comes first.
   if(SymbolInfoString(symbol, SYMBOL_CURRENCY_PROFIT) == "USD")
      return SymbolInfoDouble(symbol, SYMBOL_TRADE_CONTRACT_SIZE) * price;
   // A currency pair that starts with the dollar, like USDJPY: a lot is that many dollars.
   long mode = SymbolInfoInteger(symbol, SYMBOL_TRADE_CALC_MODE);
   if(SymbolInfoString(symbol, SYMBOL_CURRENCY_BASE) == "USD" && (mode == SYMBOL_CALC_MODE_FOREX || mode == SYMBOL_CALC_MODE_FOREX_NO_LEVERAGE))
      return SymbolInfoDouble(symbol, SYMBOL_TRADE_CONTRACT_SIZE);
   // Priced in euros, yen and so on: what the broker says one step in price is worth in this account's dollars.
   double step = SymbolInfoDouble(symbol, SYMBOL_TRADE_TICK_SIZE), worth = SymbolInfoDouble(symbol, SYMBOL_TRADE_TICK_VALUE);
   if(AccountInfoString(ACCOUNT_CURRENCY) == "USD" && step > 0 && worth > 0)
      return worth / step * price;
   return 0;
  }
//--- Everything the robot itself has open, in dollars. Your own trades aren't counted.
int Ours(double &usd)
  {
   int n = 0;
   usd = 0;
   for(int i = PositionsTotal() - 1; i >= 0; i--)
     {
      if(PositionGetTicket(i) == 0 || PositionGetInteger(POSITION_MAGIC) != MAGIC)
         continue;
      n++;
      usd += PositionGetDouble(POSITION_VOLUME) * LotUsd(PositionGetString(POSITION_SYMBOL), PositionGetDouble(POSITION_PRICE_CURRENT));
     }
   return n;
  }
//--- A real account stays private until you've typed an amount, unless the robot still has trades there to look after
bool Private()
  {
   double usd;
   return !IsDemo() && !(IsReal() && (RealMoney > 0 || Ours(usd) > 0));
  }

//--- Small helpers -------------------------------------------------------
string CleanKey()
  {
   string k = Key;
   StringTrimLeft(k);
   StringTrimRight(k);
   return k;
  }
string Plain(string s)
  {
   StringReplace(s, "|", " ");
   StringReplace(s, "\n", " ");
   StringReplace(s, "\r", " ");
   return s;
  }
string Num(double x, int digits = 8) { return DoubleToString(x, digits); }
void Push(string &list[], string s)
  {
   int n = ArraySize(list);
   ArrayResize(list, n + 1);
   list[n] = s;
  }
bool IsTag(string s)
  {
   if(StringLen(s) != 8)
      return false;
   for(int i = 0; i < 8; i++)
     {
      ushort c = StringGetCharacter(s, i);
      if(!((c >= 'a' && c <= 'z') || (c >= '2' && c <= '9')))
         return false;
     }
   return true;
  }
//--- Every trade carries "SS " and its tag as a comment. Some brokers change comments, so the tag is kept here too.
string TagOf(string comment, long position)
  {
   if(StringSubstr(comment, 0, 3) == "SS " && IsTag(StringSubstr(comment, 3, 8)))
      return StringSubstr(comment, 3, 8);
   int from = StringLen(MARK) + 1;
   for(int i = GlobalVariablesTotal() - 1; i >= 0; i--)
     {
      string name = GlobalVariableName(i);
      if(StringFind(name, MARK + "t") == 0 && IsTag(StringSubstr(name, from)) && GlobalVariableGet(name) == (double)position)
         return StringSubstr(name, from);
     }
   return "";
  }
//--- A market this broker lists but doesn't let anyone buy any more
bool Dead(string symbol)
  {
   long mode = SymbolInfoInteger(symbol, SYMBOL_TRADE_MODE);
   return mode != SYMBOL_TRADE_MODE_FULL && mode != SYMBOL_TRADE_MODE_LONGONLY;
  }
bool MarketOpen(string symbol)
  {
   if(Dead(symbol))
      return false;
   datetime now = TimeTradeServer(), from, to;
   MqlDateTime d;
   TimeToStruct(now, d);
   long second = d.hour * 3600 + d.min * 60 + d.sec;
   for(uint i = 0; SymbolInfoSessionTrade(symbol, (ENUM_DAY_OF_WEEK)d.day_of_week, i, from, to); i++)
      if(second >= (long)from && second < (long)to)
         return true;
   return false;
  }

//--- How the account stands ----------------------------------------------
string Report()
  {
   long kind = AccountInfoInteger(ACCOUNT_TRADE_MODE);
   string type = kind == ACCOUNT_TRADE_MODE_DEMO ? "demo" : kind == ACCOUNT_TRADE_MODE_CONTEST ? "contest" : "real";
   bool algo = TerminalInfoInteger(TERMINAL_TRADE_ALLOWED) && MQLInfoInteger(MQL_TRADE_ALLOWED) && AccountInfoInteger(ACCOUNT_TRADE_EXPERT);
   string r = "HELLO|" + IntegerToString(VERSION) + "|" + RunId() + "\n";
   r += "ACCOUNT|" + type + "|" + Plain(AccountInfoString(ACCOUNT_CURRENCY)) + "|" + Num(AccountInfoDouble(ACCOUNT_BALANCE), 2) + "|" + Num(AccountInfoDouble(ACCOUNT_EQUITY), 2)
        + "|" + IntegerToString(AccountInfoInteger(ACCOUNT_LOGIN)) + "|" + Plain(AccountInfoString(ACCOUNT_COMPANY)) + "|" + Plain(AccountInfoString(ACCOUNT_SERVER))
        + "|" + (AccountInfoInteger(ACCOUNT_MARGIN_MODE) == ACCOUNT_MARGIN_MODE_RETAIL_HEDGING ? "hedge" : "net")
        + "|" + (AccountInfoInteger(ACCOUNT_TRADE_ALLOWED) ? "1" : "0") + "|" + (algo ? "1" : "0") + "|" + Num(IsReal() ? MathMax(0, RealMoney) : 0, 2) + "\n";
   if(Private())
      return r; // Nothing about its trades leaves this computer.
   if(wantNames)
     {
      string line = "SYMBOLS";
      int total = SymbolsTotal(false);
      for(int i = 0; i < total && StringLen(line) < 300000; i++)
         line += "|" + Plain(SymbolName(i, false));
      r += line + "\n";
     }
   for(int i = 0; i < ArraySize(watched); i++)
     {
      string s = watched[i];
      MqlTick t;
      if(!SymbolSelect(s, true) || !SymbolInfoTick(s, t))
         continue;
      r += "PRICE|" + s + "|" + Num(t.bid) + "|" + Num(t.ask) + "|" + Num(SymbolInfoDouble(s, SYMBOL_TRADE_CONTRACT_SIZE)) + "|" + Num(SymbolInfoDouble(s, SYMBOL_VOLUME_MIN))
           + "|" + Num(SymbolInfoDouble(s, SYMBOL_VOLUME_STEP)) + "|" + Num(SymbolInfoDouble(s, SYMBOL_VOLUME_MAX)) + "|" + (MarketOpen(s) ? "1" : Dead(s) ? "2" : "0") + "|" + Num(LotUsd(s, t.ask), 4) + "\n";
     }
   for(int i = PositionsTotal() - 1; i >= 0; i--)
     {
      ulong ticket = PositionGetTicket(i);
      if(ticket == 0 || PositionGetInteger(POSITION_MAGIC) != MAGIC || PositionGetInteger(POSITION_TYPE) != POSITION_TYPE_BUY)
         continue;
      string tag = TagOf(PositionGetString(POSITION_COMMENT), PositionGetInteger(POSITION_IDENTIFIER));
      if(tag == "")
         continue;
      r += "HELD|" + IntegerToString((long)ticket) + "|" + Plain(PositionGetString(POSITION_SYMBOL)) + "|" + Num(PositionGetDouble(POSITION_VOLUME)) + "|" + Num(PositionGetDouble(POSITION_PRICE_OPEN))
           + "|" + Num(PositionGetDouble(POSITION_PROFIT) + PositionGetDouble(POSITION_SWAP), 2) + "|" + tag + "\n";
     }
   r += Finished();
   r += GoldReport();
   for(int i = 0; i < ArraySize(refused); i++)
      r += "NO|" + refused[i] + "\n";
   return r;
  }
//--- Our trades that have closed in the last ten days, with everything they cost
string Finished()
  {
   string r = "";
   datetime now = TimeTradeServer();
   if(!HistorySelect(now - 90 * 86400, now + 86400))
      return r;
   int total = HistoryDealsTotal(), said = 0;
   for(int i = total - 1; i >= 0 && said < 60; i--)
     {
      ulong deal = HistoryDealGetTicket(i);
      if(deal == 0 || HistoryDealGetInteger(deal, DEAL_ENTRY) != DEAL_ENTRY_IN || HistoryDealGetInteger(deal, DEAL_MAGIC) != MAGIC)
         continue;
      long id = HistoryDealGetInteger(deal, DEAL_POSITION_ID);
      string tag = TagOf(HistoryDealGetString(deal, DEAL_COMMENT), id);
      if(tag == "")
         continue;
      double in = HistoryDealGetDouble(deal, DEAL_VOLUME), out = 0, price = 0, pnl = 0;
      datetime last = 0;
      for(int j = i; j < total; j++)
        {
         ulong d = HistoryDealGetTicket(j);
         if(d == 0 || HistoryDealGetInteger(d, DEAL_POSITION_ID) != id)
            continue;
         pnl += HistoryDealGetDouble(d, DEAL_PROFIT) + HistoryDealGetDouble(d, DEAL_SWAP) + HistoryDealGetDouble(d, DEAL_COMMISSION) + HistoryDealGetDouble(d, DEAL_FEE);
         if(HistoryDealGetInteger(d, DEAL_ENTRY) == DEAL_ENTRY_IN)
            continue;
         out += HistoryDealGetDouble(d, DEAL_VOLUME);
         price = HistoryDealGetDouble(d, DEAL_PRICE);
         last = (datetime)HistoryDealGetInteger(d, DEAL_TIME);
        }
      if(out < in - 0.00000001 || last < now - 10 * 86400)
         continue;
      r += "DONE|" + tag + "|" + Num(price) + "|" + Num(pnl, 2) + "\n";
      said++;
     }
   return r;
  }

//--- One call: say how things stand, hear what to do ----------------------
void Call()
  {
   char body[], answer[];
   string heads, report = Report();
   int told = ArraySize(refused);
   int size = StringToCharArray(report, body, 0, WHOLE_ARRAY, CP_UTF8);
   if(size > 0)
      ArrayResize(body, size - 1); // Without the closing zero
   ResetLastError();
   int status = WebRequest("POST", HOME + "/ea", "Authorization: Bearer " + CleanKey() + "\r\nContent-Type: text/plain\r\n", 15000, body, answer, heads);
   if(status == -1)
     {
      int e = GetLastError();
      if(e == 4014 || e == 5200)
         Show("MetaTrader is blocking the robot. Open Tools > Options > Expert Advisors, tick\n\"Allow WebRequest for listed URL\", add https://arcsense.site and press OK.");
      else
         Show("SOLSENSE can't be reached (" + IntegerToString(e) + "). Trying again in a minute.");
      nextAt = GetTickCount64() + (e == 4014 || e == 5200 ? 10000 : 60000);
      return;
     }
   string text = CharArrayToString(answer, 0, WHOLE_ARRAY, CP_UTF8), lines[];
   int n = StringSplit(text, '\n', lines);
   if(n < 1 || (StringSubstr(lines[0], 0, 3) != "OK|" && StringSubstr(lines[0], 0, 5) != "STOP|"))
     {
      Show("SOLSENSE gave an answer the robot doesn't know (" + IntegerToString(status) + "). Trying again in a minute.");
      return;
     }
   if(status == 200)
     {
      // Refusals have been heard. Anything added from here on is for the next call.
      if(told > 0)
         ArrayRemove(refused, 0, told);
      wantNames = false;
      goldWhy = "";
     }
   nextAt = GetTickCount64() + 60000;
   for(int i = 0; i < n; i++)
     {
      string p[];
      StringTrimRight(lines[i]);
      int parts = StringSplit(lines[i], '|', p);
      if(parts < 1)
         continue;
      if(p[0] == "OK" && parts > 1)
         nextAt = GetTickCount64() + 1000 * (ulong)MathMax(3, MathMin(3600, (int)StringToInteger(p[1])));
      else if(p[0] == "SAY" && parts > 1)
         Show(p[1]);
      else if(p[0] == "STOP" && parts > 1)
        {
         Show(p[1]);
         nextAt = GetTickCount64() + 600000;
         return;
        }
      else if(status != 200)
         continue;
      else if(p[0] == "NAMES")
         wantNames = true;
      else if(p[0] == "WATCH")
        {
         ArrayResize(watched, 0);
         for(int j = 1; j < parts && j <= 80; j++)
            if(p[j] != "")
               Push(watched, p[j]);
        }
      else if(p[0] == "GOLD" && parts > 5)
        {
         goldName = p[1];
         goldRisk = MathMax(0, MathMin(0.02, StringToDouble(p[2])));
         for(int j = 0; j < 3; j++)
            goldTrust[j] = MathMax(0, MathMin(1, StringToDouble(p[3 + j])));
         goldHeard = GetTickCount64();
         goldOut = false;
        }
      else if(p[0] == "GOLDOUT")
        {
         goldRisk = 0;
         goldOut = true;
         if(goldName == "")
            goldName = "-";
        }
      else if(p[0] == "BUY" && parts > 4)
         Buy(p[1], p[2], StringToDouble(p[3]), StringToDouble(p[4]));
      else if(p[0] == "SELL" && parts > 3)
         Sell(p[1], StringToInteger(p[2]), StringToDouble(p[3]));
     }
  }

void Refuse(string tag, int code) { Push(refused, tag + "|" + IntegerToString(code)); }
bool Allowed()
  {
   return !Private() && TerminalInfoInteger(TERMINAL_TRADE_ALLOWED) && MQLInfoInteger(MQL_TRADE_ALLOWED)
          && AccountInfoInteger(ACCOUNT_TRADE_ALLOWED) && AccountInfoInteger(ACCOUNT_TRADE_EXPERT);
  }
//--- An answer that says for certain nothing was bought or sold
bool Certain(uint code)
  {
   return code != TRADE_RETCODE_TIMEOUT && code != TRADE_RETCODE_CONNECTION && code != TRADE_RETCODE_ERROR && code != 0;
  }
bool Went(uint code) { return code == TRADE_RETCODE_DONE || code == TRADE_RETCODE_DONE_PARTIAL || code == TRADE_RETCODE_PLACED; }

void Buy(string tag, string symbol, double lots, double most)
  {
   if(!IsTag(tag) || !(lots > 0) || !(most > 0))
      return;
   string mark = MARK + "t" + tag;
   if(GlobalVariableCheck(mark))
      return; // Tried before. Whatever became of it, it isn't bought a second time.
   if(!Allowed())
     { Refuse(tag, 4); return; }
   MqlTick t;
   if(!SymbolSelect(symbol, true) || !SymbolInfoTick(symbol, t) || t.ask <= 0)
     { Refuse(tag, 10021); return; }
   if(t.ask > most)
     { Refuse(tag, 2); return; }
   // Our own check of the size, whatever SOLSENSE says. Nothing is bought that can't be put in dollars.
   double each = LotUsd(symbol, t.ask), money = AccountInfoDouble(ACCOUNT_EQUITY), stop = 0;
   if(!IsDemo())
     {
      // Real money: never more than you typed in RealMoney, in one trade or in all of them together.
      double held = 0;
      Ours(held);
      money = MathMin(money, RealMoney);
      if(money <= 0 || held + lots * each > money)
        { Refuse(tag, 5); return; }
      stop = NormalizeDouble(t.ask * (1 - FAR_STOP), (int)SymbolInfoInteger(symbol, SYMBOL_DIGITS));
     }
   if(each <= 0 || lots * each > PART * money)
     { Refuse(tag, 1); return; }
   // Where MetaTrader keeps one position a symbol, ours would melt into yours.
   if(AccountInfoInteger(ACCOUNT_MARGIN_MODE) != ACCOUNT_MARGIN_MODE_RETAIL_HEDGING && PositionSelect(symbol))
     { Refuse(tag, 3); return; }
   // Written down before it's sent. If it can't be, it isn't sent.
   if(GlobalVariableSet(mark, 1) == 0)
      return;
   GlobalVariablesFlush();
   trade.SetTypeFillingBySymbol(symbol);
   trade.Buy(lots, symbol, 0, stop, 0, "SS " + tag);
   uint code = trade.ResultRetcode();
   if(Went(code))
     {
      ulong deal = trade.ResultDeal();
      if(deal > 0 && HistoryDealSelect(deal))
         GlobalVariableSet(mark, (double)HistoryDealGetInteger(deal, DEAL_POSITION_ID));
      GlobalVariablesFlush();
      Print("SOLSENSE bought ", DoubleToString(lots, 2), " ", symbol);
     }
   else if(Certain(code))
     {
      GlobalVariableDel(mark);
      Refuse(tag, (int)code);
      Print("SOLSENSE couldn't buy ", symbol, ": ", trade.ResultRetcodeDescription());
     }
  }

void Sell(string tag, long ticket, double lots)
  {
   if(!IsTag(tag) || ticket <= 0 || !PositionSelectByTicket((ulong)ticket))
      return;
   // Only ever a trade the robot opened.
   if(PositionGetInteger(POSITION_MAGIC) != MAGIC || PositionGetInteger(POSITION_TYPE) != POSITION_TYPE_BUY || TagOf(PositionGetString(POSITION_COMMENT), PositionGetInteger(POSITION_IDENTIFIER)) != tag)
      return;
   if(!Allowed())
     { Refuse(tag, 4); return; }
   string symbol = PositionGetString(POSITION_SYMBOL);
   double held = PositionGetDouble(POSITION_VOLUME);
   trade.SetTypeFillingBySymbol(symbol);
   if(AccountInfoInteger(ACCOUNT_MARGIN_MODE) != ACCOUNT_MARGIN_MODE_RETAIL_HEDGING && lots > 0 && lots < held - 0.00000001)
     {
      // You've added to it since. Only our part is sold.
      MqlTick t;
      if(!SymbolInfoTick(symbol, t))
         return;
      trade.Sell(lots, symbol, 0, 0, 0, "SS " + tag);
     }
   else
      trade.PositionClose((ulong)ticket);
   uint code = trade.ResultRetcode();
   if(Went(code))
      Print("SOLSENSE sold ", symbol);
   else if(Certain(code))
     {
      Refuse(tag, (int)code);
      Print("SOLSENSE couldn't sell ", symbol, ": ", trade.ResultRetcodeDescription());
     }
  }

//--- Gold by the hour ---------------------------------------------------
//    Three rules on this broker's own candles, on demo accounts only:
//    0  New York open: the range from 9:00 to 9:30 there. Out of it, that way. Target twice the stop.
//    1  Asian range: midnight to 7:00 UTC. Out of it, if the hourly chart is going that way too.
//    2  Four-hour trend: past the highest or lowest of the last 20 candles, with a stop that follows.
//    Every trade leaves with its stop at the broker, so it's there even if this computer goes off.
datetime Sunday(int year, int month, int nth)
  {
   MqlDateTime d;
   datetime first = StringToTime(StringFormat("%04d.%02d.01 00:00", year, month));
   TimeToStruct(first, d);
   return first + (((7 - d.day_of_week) % 7) + (nth - 1) * 7) * 86400;
  }
int NewYork(datetime utc) // Hours it's behind UTC
  {
   MqlDateTime d;
   TimeToStruct(utc, d);
   return utc >= Sunday(d.year, 3, 2) + 7 * 3600 && utc < Sunday(d.year, 11, 1) + 6 * 3600 ? 4 : 5;
  }
//--- How far the broker's clock is ahead of UTC, to the half hour
int Ahead() { return (int)MathRound((double)(TimeTradeServer() - TimeGMT()) / 1800.0) * 1800; }
double Worth(string s, double price) // What one lot gains, in the account's money, when gold rises a dollar
  {
   double p = 0;
   return OrderCalcProfit(ORDER_TYPE_BUY, s, 1.0, price, price + 1.0, p) && p > 0 ? p : 0;
  }
string GoldTried(int rule) { return MARK + "g" + IntegerToString(rule); }
void GoldSay(int code, double a = 0, double b = 0) { goldWhy = IntegerToString(code) + "|" + Num(a, 2) + "|" + Num(b, 2); }
//--- Which rule opened it, and the dollars between its price and its first stop
bool GoldKept(long id, int &rule, double &risk)
  {
   string name = MARK + "p" + IntegerToString(id);
   if(!GlobalVariableCheck(name))
      return false;
   double v = GlobalVariableGet(name);
   rule = (int)MathFloor(v / 1000000.0);
   risk = v - rule * 1000000.0;
   return rule >= 0 && rule < 3 && risk > 0;
  }
bool GoldHolds(int rule)
  {
   for(int i = PositionsTotal() - 1; i >= 0; i--)
     {
      int r;
      double risk;
      if(PositionGetTicket(i) > 0 && PositionGetInteger(POSITION_MAGIC) == GOLD && GoldKept(PositionGetInteger(POSITION_IDENTIFIER), r, risk) && r == rule)
         return true;
     }
   return false;
  }

void GoldNow()
  {
   datetime utc = TimeTradeServer() - Ahead(), day = utc - utc % 86400;
   GoldLook(utc);
   // New trades only on a demo account, and only while SOLSENSE keeps saying so.
   if(!IsDemo() || goldRisk <= 0 || goldName == "-" || GetTickCount64() - goldHeard > 900000 || !MarketOpen(goldName))
      return;
   if((datetime)(long)GlobalVariableGet(MARK + "gday") != day)
     {
      GlobalVariableSet(MARK + "gday", (double)(long)day);
      GlobalVariableSet(MARK + "gmoney", AccountInfoDouble(ACCOUNT_EQUITY));
     }
   int ny = NewYork(day + 43200) * 3600;
   GoldRange(0, utc, day, day + ny + 9 * 3600, day + ny + 34200, day + ny + 48600);
   GoldRange(1, utc, day, day, day + 7 * 3600, day + 16 * 3600);
   GoldTrend();
  }

void GoldRange(int rule, datetime utc, datetime day, datetime from, datetime to, datetime until)
  {
   if(utc < to || utc >= until || (datetime)(long)GlobalVariableGet(GoldTried(rule)) == day)
      return;
   int ahead = Ahead();
   MqlRates b[];
   int n = CopyRates(goldName, PERIOD_M5, from + ahead, to + ahead - 1, b);
   if(n < 0)
      return; // MetaTrader is still fetching them. It's asked again in a second.
   double high = 0, low = DBL_MAX;
   for(int i = 0; i < n; i++)
     {
      high = MathMax(high, b[i].high);
      low = MathMin(low, b[i].low);
     }
   MqlTick t;
   if(!SymbolInfoTick(goldName, t) || t.bid <= 0)
      return;
   bool few = n * 300 < (to - from) * 0.9 || high <= low;
   if(few && utc < to + 300)
      return;
   // It broke out while the robot was off: that trade has gone.
   MqlRates after[];
   int m = CopyRates(goldName, PERIOD_M5, to + ahead, TimeTradeServer(), after);
   bool late = false;
   for(int i = 0; i < m - 1; i++)
      if(after[i].high > high || after[i].low < low)
         late = true;
   int side = t.bid > high ? 1 : t.bid < low ? -1 : 0;
   if(!few && !late && side == 0)
      return;
   if(GlobalVariableSet(GoldTried(rule), (double)(long)day) == 0)
      return;
   GlobalVariablesFlush();
   if(few || late || (rule == 1 && LongRun() != side))
      return;
   double stop = side > 0 ? low : high, price = side > 0 ? t.ask : t.bid;
   GoldOpen(rule, side, stop, rule == 0 ? price + side * 2 * MathAbs(price - stop) : 0);
  }

int LongRun() // The last finished hour against its 200-hour average
  {
   double c[];
   int n = CopyClose(goldName, PERIOD_H1, 1, 800, c);
   if(n < 200)
      return 0;
   double e = c[0];
   for(int i = 0; i < n; i++)
      e += 2.0 / 201.0 * (c[i] - e);
   return c[n - 1] > e ? 1 : -1;
  }

void GoldTrend()
  {
   datetime bar = iTime(goldName, PERIOD_H4, 0);
   if(bar == 0 || (datetime)(long)GlobalVariableGet(GoldTried(2)) == bar)
      return;
   MqlRates b[];
   int n = CopyRates(goldName, PERIOD_H4, 1, 160, b);
   if(n < 60)
      return;
   if(GlobalVariableSet(GoldTried(2), (double)(long)bar) == 0)
      return;
   GlobalVariablesFlush();
   if(TimeTradeServer() - bar > 600)
      return; // The robot has just started: this candle opened a while ago.
   double high = 0, low = DBL_MAX, usual = 0;
   for(int i = 0; i < n; i++)
     {
      double p = i > 0 ? b[i - 1].close : b[i].open, r = MathMax(b[i].high - b[i].low, MathMax(MathAbs(b[i].high - p), MathAbs(b[i].low - p)));
      usual = i < 14 ? (usual * i + r) / (i + 1) : (usual * 13 + r) / 14;
      if(i >= n - 21 && i < n - 1)
        {
         high = MathMax(high, b[i].high);
         low = MathMin(low, b[i].low);
        }
     }
   int side = b[n - 1].close > high ? 1 : b[n - 1].close < low ? -1 : 0;
   MqlTick t;
   if(side == 0 || GoldHolds(2) || !SymbolInfoTick(goldName, t))
      return;
   GoldOpen(2, side, (side > 0 ? t.ask : t.bid) - side * usual * 4, 0);
  }

void GoldOpen(int rule, int side, double stop, double target)
  {
   MqlTick t;
   if(GoldHolds(rule) || goldTrust[rule] <= 0 || !SymbolInfoTick(goldName, t) || t.ask <= 0)
      return;
   if(!Allowed())
     { GoldSay(4); return; }
   if(AccountInfoInteger(ACCOUNT_MARGIN_MODE) != ACCOUNT_MARGIN_MODE_RETAIL_HEDGING && PositionSelect(goldName))
     { GoldSay(6); return; }
   double money = AccountInfoDouble(ACCOUNT_EQUITY), price = side > 0 ? t.ask : t.bid, risk = side * (price - stop), worth = Worth(goldName, price);
   if(risk <= 0 || worth <= 0 || money <= 0)
      return;
   if(money <= GlobalVariableGet(MARK + "gmoney") * (1 - GOLD_DAY))
     { GoldSay(3); return; }
   if(t.ask - t.bid > risk * 0.1)
     { GoldSay(2); return; }
   double step = SymbolInfoDouble(goldName, SYMBOL_VOLUME_STEP), min = SymbolInfoDouble(goldName, SYMBOL_VOLUME_MIN), room = MathMin(money * GOLD_TIMES / (price * worth), SymbolInfoDouble(goldName, SYMBOL_VOLUME_MAX));
   if(step <= 0 || min <= 0)
      return;
   double lots = MathFloor(MathMin(money * goldRisk * goldTrust[rule] / (risk * worth), room) / step + 0.000001) * step;
   if(lots < min - 0.00000001)
     {
      // The smallest trade there is, if it doesn't risk too much.
      if(min * risk * worth > money * GOLD_MOST || min > room)
        { GoldSay(1, min * risk * worth, min * risk * worth / goldRisk); return; }
      lots = min;
     }
   double need = 0;
   if(!OrderCalcMargin(side > 0 ? ORDER_TYPE_BUY : ORDER_TYPE_SELL, goldName, lots, price, need) || need > AccountInfoDouble(ACCOUNT_MARGIN_FREE) * 0.5)
     { GoldSay(5); return; }
   int digits = (int)SymbolInfoInteger(goldName, SYMBOL_DIGITS);
   stop = NormalizeDouble(stop, digits);
   target = NormalizeDouble(target, digits);
   trade.SetExpertMagicNumber(GOLD);
   trade.SetTypeFillingBySymbol(goldName);
   string note = "SG " + IntegerToString(rule);
   if(side > 0)
      trade.Buy(NormalizeDouble(lots, 8), goldName, 0, stop, target, note);
   else
      trade.Sell(NormalizeDouble(lots, 8), goldName, 0, stop, target, note);
   uint code = trade.ResultRetcode();
   ulong deal = trade.ResultDeal();
   trade.SetExpertMagicNumber(MAGIC);
   if(Went(code) && deal > 0 && HistoryDealSelect(deal))
     {
      GlobalVariableSet(MARK + "p" + IntegerToString(HistoryDealGetInteger(deal, DEAL_POSITION_ID)), rule * 1000000.0 + risk);
      GlobalVariablesFlush();
      Print("SOLSENSE gold: ", side > 0 ? "bought " : "sold ", DoubleToString(lots, 2), " lots");
     }
   else if(!Went(code))
     {
      GoldSay(5);
      Print("SOLSENSE gold: refused, ", trade.ResultRetcodeDescription());
     }
  }

//--- Looks after what's open: closes the day's trades at 16:45 in New York, and moves the trend's stop along behind it
void GoldLook(datetime utc)
  {
   int ahead = Ahead();
   for(int i = PositionsTotal() - 1; i >= 0; i--)
     {
      ulong ticket = PositionGetTicket(i);
      if(ticket == 0 || PositionGetInteger(POSITION_MAGIC) != GOLD)
         continue;
      string s = PositionGetString(POSITION_SYMBOL);
      if(!MarketOpen(s))
         continue;
      int rule = 0;
      double risk = 0;
      bool kept = GoldKept(PositionGetInteger(POSITION_IDENTIFIER), rule, risk);
      if(!kept) // Its note was lost with the broker's answer. The comment still says which rule it was.
        {
         string note = PositionGetString(POSITION_COMMENT);
         rule = StringSubstr(note, 0, 3) == "SG " ? (int)StringToInteger(StringSubstr(note, 3, 1)) : 0;
         risk = MathAbs(PositionGetDouble(POSITION_PRICE_OPEN) - PositionGetDouble(POSITION_SL));
         if(risk > 0 && rule >= 0 && rule < 3)
            GlobalVariableSet(MARK + "p" + IntegerToString(PositionGetInteger(POSITION_IDENTIFIER)), rule * 1000000.0 + risk);
        }
      datetime began = (datetime)PositionGetInteger(POSITION_TIME) - ahead, day = began - began % 86400;
      bool over = rule < 2 && utc >= day + NewYork(day + 43200) * 3600 + 60300;
      double stop = PositionGetDouble(POSITION_SL);
      trade.SetExpertMagicNumber(GOLD);
      if(goldOut || over || stop <= 0)
        {
         // Once every ten seconds is enough when the broker says no.
         static ulong again = 0;
         if(Allowed() && GetTickCount64() >= again)
           {
            again = GetTickCount64() + 10000;
            trade.SetTypeFillingBySymbol(s);
            if(trade.PositionClose(ticket))
               again = 0;
           }
        }
      else if(rule == 2)
        {
         int side = PositionGetInteger(POSITION_TYPE) == POSITION_TYPE_BUY ? 1 : -1;
         double next = PositionGetDouble(POSITION_PRICE_CURRENT) - side * risk;
         // Moved in steps, so the broker isn't asked at every tick.
         if(side * (next - stop) > risk * 0.05 && Allowed())
            trade.PositionModify(ticket, NormalizeDouble(next, (int)SymbolInfoInteger(s, SYMBOL_DIGITS)), PositionGetDouble(POSITION_TP));
        }
      trade.SetExpertMagicNumber(MAGIC);
     }
  }

//--- What gold holds, what finished in the last ten days, and why a chance wasn't taken
string GoldReport()
  {
   string r = "";
   if(goldName == "" || !IsDemo())
      return r;
   int rule;
   double risk;
   for(int i = PositionsTotal() - 1; i >= 0; i--)
     {
      if(PositionGetTicket(i) == 0 || PositionGetInteger(POSITION_MAGIC) != GOLD || !GoldKept(PositionGetInteger(POSITION_IDENTIFIER), rule, risk))
         continue;
      r += "GHELD|" + IntegerToString(PositionGetInteger(POSITION_IDENTIFIER)) + "|" + IntegerToString(rule) + "|" + (PositionGetInteger(POSITION_TYPE) == POSITION_TYPE_BUY ? "1" : "-1") + "|" + Num(PositionGetDouble(POSITION_VOLUME))
           + "|" + Num(PositionGetDouble(POSITION_PRICE_OPEN)) + "|" + Num(PositionGetDouble(POSITION_PROFIT) + PositionGetDouble(POSITION_SWAP), 2) + "\n";
     }
   datetime now = TimeTradeServer();
   int ahead = Ahead(), said = 0;
   if(HistorySelect(now - 50 * 86400, now + 86400))
     {
      int total = HistoryDealsTotal();
      for(int i = total - 1; i >= 0 && said < 20; i--)
        {
         ulong deal = HistoryDealGetTicket(i);
         if(deal == 0 || HistoryDealGetInteger(deal, DEAL_ENTRY) != DEAL_ENTRY_IN || HistoryDealGetInteger(deal, DEAL_MAGIC) != GOLD)
            continue;
         long id = HistoryDealGetInteger(deal, DEAL_POSITION_ID);
         if(!GoldKept(id, rule, risk))
            continue;
         double in = HistoryDealGetDouble(deal, DEAL_VOLUME), out = 0, price = 0, pnl = 0;
         datetime last = 0;
         for(int j = i; j < total; j++)
           {
            ulong d = HistoryDealGetTicket(j);
            if(d == 0 || HistoryDealGetInteger(d, DEAL_POSITION_ID) != id)
               continue;
            pnl += HistoryDealGetDouble(d, DEAL_PROFIT) + HistoryDealGetDouble(d, DEAL_SWAP) + HistoryDealGetDouble(d, DEAL_COMMISSION) + HistoryDealGetDouble(d, DEAL_FEE);
            if(HistoryDealGetInteger(d, DEAL_ENTRY) == DEAL_ENTRY_IN)
               continue;
            out += HistoryDealGetDouble(d, DEAL_VOLUME);
            price = HistoryDealGetDouble(d, DEAL_PRICE);
            last = (datetime)HistoryDealGetInteger(d, DEAL_TIME);
           }
         if(out < in - 0.00000001 || last < now - 10 * 86400)
            continue;
         r += "GDONE|" + IntegerToString(id) + "|" + IntegerToString(rule) + "|" + (HistoryDealGetInteger(deal, DEAL_TYPE) == DEAL_TYPE_BUY ? "1" : "-1") + "|" + Num(in) + "|" + Num(HistoryDealGetDouble(deal, DEAL_PRICE)) + "|" + Num(price)
              + "|" + Num(pnl, 2) + "|" + IntegerToString((long)(last - ahead)) + "\n";
         said++;
        }
     }
   if(goldWhy != "")
      r += "GWHY|" + goldWhy + "\n";
   return r;
  }
//+------------------------------------------------------------------+
