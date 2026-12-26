//+------------------------------------------------------------------+
//| SOLSENSE robot for MetaTrader 5                                  |
//| https://arcsense.site/brokers                                    |
//|                                                                  |
//| What it does: about once a minute it tells SOLSENSE how this     |
//| account stands, and places or closes the trades it's told to.    |
//| It never sends your password (it can't see it) and never touches |
//| a trade you made yourself.                                       |
//| On a real-money account it does nothing until you type an amount |
//| in RealMoney: the most, in dollars, the agents may hold there.   |
//| Everything it knows how to do is in this file.                   |
//+------------------------------------------------------------------+
#property copyright "SOLSENSE"
#property link      "https://arcsense.site/brokers"
#property version   "3.00"
#property description "Follows the seven SOLSENSE agents on your own account."
#property description "Allow https://arcsense.site in Tools > Options > Expert Advisors first."

#include <Trade/Trade.mqh>

input string Key = "";       // Your SOLSENSE key
input double RealMoney = 0;  // Real accounts only: the most dollars the agents may hold (0 = no real trades)

#define HOME     "https://arcsense.site"
#define VERSION  3
#define MAGIC    7072026
#define PART     0.31        // No single trade may be a bigger part of the account than this
#define FAR_STOP 0.25        // On a real account every buy leaves a stop this far below at the broker, in case this computer is off
#define MARK     "SOLSENSE."

CTrade   trade;
string   watched[];          // The agents' markets, by this broker's names
bool     wantNames = false;  // SOLSENSE asked for the broker's list of symbols
string   refused[];          // "tag|code" of buys and sales that didn't happen, until SOLSENSE has heard
ulong    nextAt = 0;         // When to call again, in milliseconds since the computer started
double   me = 0;             // This copy of the robot
bool     stopped = false;
string   shown = "";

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
//+------------------------------------------------------------------+
