//+------------------------------------------------------------------+
//|                                          GoldCycleEA_Scalper.mq5 |
//|   Gold Cycle Combo — Cyclic Lines + Time Cycles + 4H Trend       |
//|   MT5 Expert Advisor port of the TradingView script.             |
//|   SCALPER build for XAUUSD on 5-minute candles (not yet tested). |
//|   Not financial advice. Run it on a DEMO account first.          |
//+------------------------------------------------------------------+
#property copyright   "Gold Cycle Combo"
#property version     "2.00"
#property description "Cyclic Lines + Time Cycles + 4H trend filter for XAUUSD (M5) - SCALPER."
#property description "Places BUY/SELL with stop loss and take profit automatically."
#property description "Test on a demo account first. Not financial advice."

#include <Trade\Trade.mqh>

//--------------------------- Inputs ---------------------------------
input group "Risk"
input double RiskPercent      = 0.5;   // [SCALP] was 1.0
//   // Risk per trade (% of equity)
input double RewardRisk       = 1.6;   // [SCALP v2] was 1.3 (v1), 2.0 (original)
//   // Take profit = this many times the risk
input double MaxStopDistance  = 4.0;   // [SCALP] was 0 (off): skip if stop is wider than $4
//   // Skip trade if stop is wider than this many $ (0 = off)
input double MaxRiskPctHard   = 3.0;   // Skip trade if even the smallest lot risks more than this % (0 = off)
input double CommissionPerLot = 0.0;   // [FIX] Round-trip commission per 1.0 lot in account currency (added to risk sizing)

input group "Strategy (as backtested)"
input double MajorSwingATR    = 1.5;   // [SCALP] was 2.0
//   // Major swing size (x ATR)
input double MinorSwingATR    = 0.7;   // [SCALP] was 1.0
//   // Minor swing size (x ATR)
input int    CyclicCount      = 5;     // Cyclic Lines: number of cycles
input double TolerancePct     = 15;    // Cycle window tolerance (%)
input double SignalHours      = 1;     // [SCALP] was 10
//    // Signal stays active (hours)
input int    StopLookback     = 8;     // [SCALP] was 12: 8 x 5-min = 40 minutes
//    // Stop look-back (15-minute candles = 3 hours; scaled to any timeframe) [FIX-TIME]
input int    StartHourUTC     = 1;     // Entries from (UTC hour)
input int    EndHourUTC       = 20;    // Entries until (UTC hour)
input int    FridayCloseUTC   = 20;    // Close all trades on Friday at (UTC hour)
input int    FridayNoEntryHrs = 2;     // [FIX] No new entries this many hours before the Friday close (0 = off)
input int    MaxTradeDays     = 5;     // Max trade length (days)
input double MaxTradeHours    = 3;     // [SCALP] Close a trade after this many hours (replaces MaxTradeDays)
input double StopBufferATR    = 0.2;   // [SCALP] Stop placed this many ATR beyond the recent high/low (was fixed 0.3)
input bool   RequireBothCycles= false; // [SCALP] false = Time Cycles alone can trigger; true = also need Cyclic Lines (original)
input double BreakEvenR       = 1.0;   // [SCALP v2] was 0.7. Move stop to entry once profit reaches this many x risk (0 = off)
input bool   AllowBuys        = true;  // Allow BUYS
input bool   AllowSells       = true;  // Allow SELLS
input double MinCycleBars     = 3;     // [SCALP v2] was 9. Skip choppy markets: cycle shorter than this many 15-minute candles = 45 minutes (0 = off) [FIX-TIME]

enum ENUM_NEWS_OPEN
{
   NEWS_KEEP         = 0,   // Keep the trade open
   NEWS_CLOSE_PROFIT = 1,   // Close the trade if it is in profit
   NEWS_CLOSE_ALL    = 2    // Close the trade (profit or loss)
};

input group "Scalper risk limits"
input double DailyLossPct     = 2.0;   // [SCALP] Stop new trades for the day after losing this % of the day's starting balance (0 = off)
input int    MaxTradesPerDay  = 8;     // [SCALP] Max new trades per day (0 = off)
input int    MinMinutesBetween= 20;    // [SCALP] Minimum minutes between new trades (0 = off)
input double MaxSpreadUSD     = 0.30;  // [SCALP] Skip entry if spread is wider than this many $ (0 = off)

input group "News filter (FundedNext high-impact news rule)"
input bool           NewsFilter         = true;       // Use the news filter
input string         NewsCurrencies     = "USD";      // News currencies to watch (comma separated)
input int            NewsBlockBeforeMin = 30;         // No new trades this many minutes BEFORE news
input int            NewsBlockAfterMin  = 30;         // No new trades this many minutes AFTER news
input ENUM_NEWS_OPEN NewsOpenTrade      = NEWS_KEEP;  // What to do with an open trade before news
input int            NewsCloseBeforeMin = 6;          // ...do it this many minutes before the news

input group "Broker / EA"
input int    ServerUTCOffsetTester = 2;      // Broker server time minus UTC, hours (Strategy Tester only)
input long   MagicNumber      = 260118;  // [SCALP] different from GoldCycleEA (260117)
//      // Magic number (ID for this EA's trades) - use a DIFFERENT number for each copy on the same symbol
input int    WarmupBars       = 5000;        // History used to learn the cycles, in 15-minute candles (~52 days; scaled to any timeframe) [FIX-TIME]
input int    MaxSlippagePts   = 50;          // Max slippage (points) - used only when MaxSlippageUSD = 0
input double MaxSlippageUSD   = 0.50;        // [FIX] Max slippage in price ($), same on 2- or 3-digit brokers (0 = use points)
input bool   TesterUSDST      = true;        // [FIX] Strategy Tester: add 1 hour to the server offset during US daylight saving
input bool   PushNotify       = true;        // Send trades to the MT5 phone app
input bool   ShowPanel        = true;        // Show status panel on the chart

//--------------------------- Constants ------------------------------
const ENUM_TIMEFRAMES TF = PERIOD_M5;        // strategy candles (independent of chart)

//--------------------------- Zigzag ---------------------------------
struct Piv
{
   int    idx;     // bar number of the swing
   double price;
   int    typ;     // +1 swing high, -1 swing low
   int    conf;    // bar number where it was confirmed
};

class ZZ
{
public:
   double k;
   int    d;
   double ext;
   int    ei;
   double lo;
   int    li;
   bool   ready;
   Piv    pivs[];
   int    n;

   void Setup(double kk)
   {
      k = kk; d = 0; ext = 0; ei = 0; lo = 0; li = 0; ready = false; n = 0;
      ArrayResize(pivs, 0, 400);
   }

   void Push(const Piv &p)
   {
      if(n >= 300) { ArrayRemove(pivs, 0, 1); n--; }
      ArrayResize(pivs, n + 1, 400);
      pivs[n] = p;
      n++;
   }

   // returns true when a new swing was confirmed on this bar
   bool Update(double a, double high, double low, int bi, Piv &np)
   {
      if(a <= 0) return false;                       // ATR not ready yet
      if(!ready) { ext = high; ei = bi; lo = low; li = bi; ready = true; return false; }

      bool got = false, done = false;
      if(d >= 0)
      {
         if(high > ext) { ext = high; ei = bi; }
         if(d == 0 && low < lo) { lo = low; li = bi; }
         if(ext - low >= k * a && (d == 1 || ei > li))
         {
            np.idx = ei; np.price = ext; np.typ = 1; np.conf = bi; got = true;
            d = -1; lo = low; li = bi; done = true;
         }
         else if(d == 0 && high - lo >= k * a && li > ei)
         {
            np.idx = li; np.price = lo; np.typ = -1; np.conf = bi; got = true;
            d = 1; ext = high; ei = bi; done = true;
         }
      }
      if(!done && d == -1)
      {
         if(low < lo) { lo = low; li = bi; }
         if(high - lo >= k * a)
         {
            np.idx = li; np.price = lo; np.typ = -1; np.conf = bi; got = true;
            d = 1; ext = high; ei = bi;
         }
      }
      if(got) Push(np);
      return got;
   }
};

//--------------------------- Globals --------------------------------
CTrade   trade;
ZZ       bigZ, smallZ;
int      hE50 = INVALID_HANDLE, hE200 = INVALID_HANDLE;

double   tol;
int      WIN, maxHold;
bool     warmed = false;
datetime lastBarTime = 0;
int      barNo = -1;              // running bar number

// Wilder ATR(14), same as TradingView ta.atr
double   atrVal = 0, trSum = 0, prevClose = 0;
int      atrCount = 0;
// [FIX-TIME] candle-count settings are defined on 15-minute candles and scaled to TF
const int BASE_SEC = 300;             // [SCALP] design timeframe = 5 minutes (was 15)
int      tfMult = 1;                  // TF candles per 15-minute block (M1 = 15, M5 = 3, M15 = 1)
int      stopLB = 12;                 // StopLookback in TF candles
int      warmLB = 5000;               // WarmupBars in TF candles
int      aggN = 0;                    // TF candles in the current 30-minute ATR block
double   aggH = 0, aggL = 0;          // high / low of that block
bool     havePrev = false;

// rolling high / low for the stop
double   ringH[], ringL[];
int      ringN = 0, ringPos = 0;

// cycle signal memory
int      lastCyc = 0, ageCyc = 100000, lastTim = 0, ageTim = 100000;
double   lastCycPer = 0;          // cycle length (candles) of the last Cyclic Lines signal

// values of the last closed candle
double   g_atr = 0, g_close = 0, g_stopL = 0, g_stopS = 0;
datetime g_time = 0;
int      g_recCyc = 0, g_recTim = 0;
bool     g_fresh = false;

// for the panel
datetime lastSigTime = 0;
string   lastSigDir  = "none yet";
string   lastMsg     = "";

//--------------------------- News calendar --------------------------
// High-impact events from the MT5 economic calendar (times are server time).
// The calendar is not available in the Strategy Tester, so there the filter is off.
datetime newsT[];
string   newsN[];
int      newsCount   = 0;
bool     newsOK      = false;
datetime newsRefresh = 0;
string   newsStatus  = "not loaded yet";

void RefreshNews()
{
   if(!NewsFilter) { newsOK = false; newsStatus = "OFF"; return; }
   if(MQLInfoInteger(MQL_TESTER)) { newsOK = false; newsStatus = "not available in Strategy Tester"; return; }
   datetime now = TimeTradeServer();
   if(newsRefresh != 0 && now - newsRefresh < 900) return;      // refresh every 15 minutes
   newsRefresh = now;

   string cur[];
   int nc = StringSplit(NewsCurrencies, ',', cur);
   ArrayResize(newsT, 0, 64);
   ArrayResize(newsN, 0, 64);
   newsCount = 0;
   bool anyOK = false;

   for(int c = 0; c < nc; c++)
   {
      string cc = cur[c];
      StringTrimLeft(cc); StringTrimRight(cc); StringToUpper(cc);
      if(cc == "") continue;
      MqlCalendarValue vals[];
      ResetLastError();
      int got = CalendarValueHistory(vals, now - 3600, now + 3 * 86400, NULL, cc);
      if(got < 0 || (got == 0 && GetLastError() != 0)) continue;
      anyOK = true;
      for(int i = 0; i < ArraySize(vals); i++)
      {
         MqlCalendarEvent ev;
         if(!CalendarEventById(vals[i].event_id, ev)) continue;
         if(ev.importance != CALENDAR_IMPORTANCE_HIGH) continue;
         ArrayResize(newsT, newsCount + 1, 64);
         ArrayResize(newsN, newsCount + 1, 64);
         newsT[newsCount] = vals[i].time;
         newsN[newsCount] = cc + " " + ev.name;
         newsCount++;
      }
   }
   newsOK = anyOK;
   newsStatus = anyOK ? StringFormat("ON (%d high-impact events in the next 3 days)", newsCount)
                      : "calendar not available - check internet / MT5 connection";
   if(!anyOK) Print("GoldCycle EA: economic calendar could not be loaded, news filter inactive");
}

// is time t inside [news - before, news + after] for any event?
bool NewsWindow(datetime t, int beforeMin, int afterMin, string &name)
{
   if(!newsOK) return false;
   for(int i = 0; i < newsCount; i++)
      if(t >= newsT[i] - beforeMin * 60 && t <= newsT[i] + afterMin * 60)
      { name = newsN[i] + " at " + TimeToString(newsT[i], TIME_MINUTES); return true; }
   return false;
}

string NextNewsText()
{
   if(!newsOK) return newsStatus;
   datetime now = TimeTradeServer(), best = 0;
   string   nm = "";
   for(int i = 0; i < newsCount; i++)
      if(newsT[i] + NewsBlockAfterMin * 60 >= now && (best == 0 || newsT[i] < best)) { best = newsT[i]; nm = newsN[i]; }
   if(best == 0) return "no high-impact news in the next 3 days";
   long mins = (long)(best - now) / 60;
   string when = mins <= 0 ? "NOW" : mins < 60 ? StringFormat("in %d min", mins) : StringFormat("in %dh %02dm", mins / 60, mins % 60);
   return nm + "  " + when;
}

//--------------------------- Helpers --------------------------------
// [FIX] US daylight saving: 2nd Sunday of March to 1st Sunday of November (most gold brokers follow it)
bool InUSDST(datetime t)
{
   MqlDateTime d; TimeToStruct(t, d);
   if(d.mon < 3 || d.mon > 11) return false;
   if(d.mon > 3 && d.mon < 11) return true;
   int dow1 = ((d.day_of_week - (d.day - 1) % 7) % 7 + 7) % 7;   // weekday of the 1st
   int firstSun = 1 + (7 - dow1) % 7;
   return d.mon == 3 ? d.day >= firstSun + 7 : d.day < firstSun;
}

int OffsetSec()
{
   if(MQLInfoInteger(MQL_TESTER))
      return (ServerUTCOffsetTester + ((TesterUSDST && InUSDST(TimeCurrent())) ? 1 : 0)) * 3600;
   long d = (long)(TimeTradeServer() - TimeGMT());
   return (int)(MathRound(d / 1800.0) * 1800);
}

double UpdateATR(double h, double l, double c)
{
   // [FIX-TIME] ATR(14) is measured on 15-minute blocks built from TF candles, so swing sizes
   // (MajorSwingATR / MinorSwingATR) and the stop buffer match the 15-minute build.
   if(aggN == 0) { aggH = h; aggL = l; } else { aggH = MathMax(aggH, h); aggL = MathMin(aggL, l); }
   aggN++;
   if(aggN < tfMult) return atrVal;    // 15-min block not finished: keep the last value
   aggN = 0;
   double bh = aggH, bl = aggL;
   double tr = havePrev ? MathMax(bh, prevClose) - MathMin(bl, prevClose) : bh - bl;
   prevClose = c; havePrev = true;
   atrCount++;
   if(atrCount < 14) { trSum += tr; return 0; }
   if(atrCount == 14) { trSum += tr; atrVal = trSum / 14.0; return atrVal; }
   atrVal = (atrVal * 13.0 + tr) / 14.0;
   return atrVal;
}

void PushRing(double h, double l)
{
   ringH[ringPos] = h; ringL[ringPos] = l;
   ringPos = (ringPos + 1) % stopLB;     // [FIX-TIME]
   if(ringN < stopLB) ringN++;
}
double RingLow()  { double m = DBL_MAX;  for(int i = 0; i < ringN; i++) m = MathMin(m, ringL[i]); return m; }
double RingHigh() { double m = -DBL_MAX; for(int i = 0; i < ringN; i++) m = MathMax(m, ringH[i]); return m; }

// cycle length (median spacing) and next projected swing of a type
bool CycleInfo(ZZ &z, int typ, int nper, int beforeIdx, double &per, double &pred)
{
   int ids[];
   ArrayResize(ids, nper + 1);
   int cnt = 0;
   for(int j = z.n - 1; j >= 0 && cnt < nper + 1; j--)
      if(z.pivs[j].typ == typ && z.pivs[j].idx < beforeIdx)
      {
         ids[nper - cnt] = z.pivs[j].idx;
         cnt++;
      }
   if(cnt < nper + 1) return false;

   double diffs[];
   ArrayResize(diffs, nper);
   for(int j = 1; j <= nper; j++) diffs[j - 1] = ids[j] - ids[j - 1];
   ArraySort(diffs);
   per  = (nper % 2 == 1) ? diffs[nper / 2] : (diffs[nper / 2 - 1] + diffs[nper / 2]) / 2.0;
   pred = ids[nper] + per;
   return true;
}

int CycleSignal(int nper, bool gotSmall, const Piv &ns)
{
   if(!gotSmall) return 0;
   double per, pred;
   if(!CycleInfo(bigZ, ns.typ, nper, ns.idx, per, pred)) return 0;
   if(per > 0 && MathAbs(ns.idx - pred) <= tol * per)
   {
      if(nper == CyclicCount) lastCycPer = per;   // remember the cycle length for the choppy-market filter
      return -ns.typ;  // low -> +1 buy, high -> -1 sell
   }
   return 0;
}

// 4H trend from the last COMPLETED 4H candle before time t
int TrendAt(datetime t)
{
   int s = iBarShift(_Symbol, PERIOD_H4, t, false);
   if(s < 0) return 0;
   s += 1;
   double c = iClose(_Symbol, PERIOD_H4, s);
   double e50[1], e200[1];
   if(c <= 0) return 0;
   if(CopyBuffer(hE50, 0, s, 1, e50) != 1 || CopyBuffer(hE200, 0, s, 1, e200) != 1) return 0;
   if(c > e50[0] && e50[0] > e200[0]) return 1;
   if(c < e50[0] && e50[0] < e200[0]) return -1;
   return 0;
}

//--------------------------- Per-candle engine ----------------------
void ProcessBar(const MqlRates &r)
{
   barNo++;
   double a = UpdateATR(r.high, r.low, r.close);

   Piv nb, ns;
   ZeroMemory(nb); ZeroMemory(ns);
   bigZ.Update(a, r.high, r.low, barNo, nb);              // major swings first
   bool gotS = smallZ.Update(a, r.high, r.low, barNo, ns);

   int sc = CycleSignal(CyclicCount, gotS, ns);           // Cyclic Lines
   int st = CycleSignal(1, gotS, ns);                     // Time Cycles

   if(sc != 0) { lastCyc = sc; ageCyc = 0; } else ageCyc++;
   if(st != 0) { lastTim = st; ageTim = 0; } else ageTim++;

   g_recCyc = ageCyc <= WIN ? lastCyc : 0;
   g_recTim = ageTim <= WIN ? lastTim : 0;
   g_fresh  = (sc != 0 || st != 0);

   PushRing(r.high, r.low);
   g_stopL = RingLow()  - StopBufferATR * a;   // [SCALP]
   g_stopS = RingHigh() + StopBufferATR * a;   // [SCALP]
   g_atr = a; g_close = r.close; g_time = r.time;
}

//--------------------------- Trading --------------------------------
bool HasPosition(ulong &ticket)
{
   for(int i = PositionsTotal() - 1; i >= 0; i--)
   {
      ulong t = PositionGetTicket(i);
      if(t > 0 && PositionGetString(POSITION_SYMBOL) == _Symbol && PositionGetInteger(POSITION_MAGIC) == MagicNumber)
      { ticket = t; return true; }
   }
   return false;
}

bool ExitedSince(datetime t)
{
   if(!HistorySelect(t, TimeCurrent() + 60)) return false;
   for(int i = HistoryDealsTotal() - 1; i >= 0; i--)
   {
      ulong d = HistoryDealGetTicket(i);
      if(d == 0) continue;
      if(HistoryDealGetString(d, DEAL_SYMBOL) == _Symbol &&
         HistoryDealGetInteger(d, DEAL_MAGIC) == MagicNumber &&
         HistoryDealGetInteger(d, DEAL_ENTRY) == DEAL_ENTRY_OUT)
         return true;
   }
   return false;
}

double RoundToTick(double p)
{
   double ts = SymbolInfoDouble(_Symbol, SYMBOL_TRADE_TICK_SIZE);
   if(ts <= 0) return NormalizeDouble(p, _Digits);
   return NormalizeDouble(MathRound(p / ts) * ts, _Digits);
}

// lot size so that hitting the stop loses RiskPercent of equity
double CalcLots(double riskPrice)
{
   double tickSize = SymbolInfoDouble(_Symbol, SYMBOL_TRADE_TICK_SIZE);
   double tickVal  = SymbolInfoDouble(_Symbol, SYMBOL_TRADE_TICK_VALUE_LOSS);
   if(tickVal <= 0) tickVal = SymbolInfoDouble(_Symbol, SYMBOL_TRADE_TICK_VALUE);
   double step = SymbolInfoDouble(_Symbol, SYMBOL_VOLUME_STEP);
   double minL = SymbolInfoDouble(_Symbol, SYMBOL_VOLUME_MIN);
   double maxL = SymbolInfoDouble(_Symbol, SYMBOL_VOLUME_MAX);
   if(tickSize <= 0 || tickVal <= 0 || step <= 0) return 0;

   double equity     = AccountInfoDouble(ACCOUNT_EQUITY);
   double lossPerLot = riskPrice / tickSize * tickVal + MathMax(0.0, CommissionPerLot);   // [FIX] include commission
   double riskMoney  = equity * RiskPercent / 100.0;

   double lots = MathFloor(riskMoney / lossPerLot / step) * step;
   if(lots < minL)
   {
      // [FIX] never silently risk more than RiskPercent when the hard cap is switched off
      if(MaxRiskPctHard <= 0)
      {
         lastMsg = StringFormat("Skipped signal: smallest lot would risk $%.2f, more than %.1f%%", minL * lossPerLot, RiskPercent);
         Print(lastMsg);
         return 0;
      }
      lots = minL;
   }
   if(MaxRiskPctHard > 0 && lots * lossPerLot > equity * MaxRiskPctHard / 100.0)
   {
      lastMsg = StringFormat("Skipped signal: smallest lot would risk $%.2f (more than %.1f%%)",
                             lots * lossPerLot, MaxRiskPctHard);
      Print(lastMsg);
      return 0;
   }
   lots = MathMin(lots, maxL);
   int ld = (int)MathMax(0, MathCeil(-MathLog10(step)));
   return NormalizeDouble(lots, ld);
}

void Notify(string msg)
{
   Print(msg);
   lastMsg = msg;
   if(PushNotify && !MQLInfoInteger(MQL_TESTER)) SendNotification(msg);
}

void OpenTrade(int dir, double sl)
{
   double price = dir == 1 ? SymbolInfoDouble(_Symbol, SYMBOL_ASK) : SymbolInfoDouble(_Symbol, SYMBOL_BID);
   double risk  = dir * (price - sl);
   if(risk <= 0) { lastMsg = "Skipped signal: price already past the stop"; Print(lastMsg); return; }

   double minDist = SymbolInfoInteger(_Symbol, SYMBOL_TRADE_STOPS_LEVEL) * _Point;
   if(risk < minDist) { lastMsg = "Skipped signal: stop closer than broker allows"; Print(lastMsg); return; }

   double tp   = price + dir * RewardRisk * risk;
   double minTP = MathMax(minDist, SymbolInfoInteger(_Symbol, SYMBOL_TRADE_FREEZE_LEVEL) * _Point);
   if(RewardRisk * risk < minTP) { lastMsg = "Skipped signal: take profit closer than broker allows"; Print(lastMsg); return; }   // [FIX]
   double lots = CalcLots(risk);
   if(lots <= 0) return;

   double needMargin = 0;   // [FIX] check free margin before sending
   if(!OrderCalcMargin(dir == 1 ? ORDER_TYPE_BUY : ORDER_TYPE_SELL, _Symbol, lots, price, needMargin) ||
      needMargin > AccountInfoDouble(ACCOUNT_MARGIN_FREE))
   {
      lastMsg = StringFormat("Skipped signal: not enough free margin (needs %.2f, free %.2f)", needMargin, AccountInfoDouble(ACCOUNT_MARGIN_FREE));
      Print(lastMsg);
      return;
   }

   sl = RoundToTick(sl);
   tp = RoundToTick(tp);
   bool ok = dir == 1 ? trade.Buy(lots, _Symbol, 0, sl, tp, "GoldCycle BUY")
                      : trade.Sell(lots, _Symbol, 0, sl, tp, "GoldCycle SELL");
   if(!ok || (trade.ResultRetcode() != TRADE_RETCODE_DONE && trade.ResultRetcode() != TRADE_RETCODE_PLACED &&
               trade.ResultRetcode() != TRADE_RETCODE_DONE_PARTIAL))   // [FIX] partial fill still opens a position
   {
      lastMsg = "Order failed: " + trade.ResultRetcodeDescription();
      Print(lastMsg);
      return;
   }
   double fill = trade.ResultPrice();
   if(fill <= 0)
   {
      ulong tk;
      if(HasPosition(tk) && PositionSelectByTicket(tk)) fill = PositionGetDouble(POSITION_PRICE_OPEN);
      else fill = price;
   }
   Notify(StringFormat("GOLD CYCLE %s %.2f lots @ %s | SL %s | TP %s",
          dir == 1 ? "BUY" : "SELL", lots,
          DoubleToString(fill, _Digits), DoubleToString(sl, _Digits), DoubleToString(tp, _Digits)));
}

//--------------------------- [SCALP] risk limits ----------------------
datetime dayStart = 0;
double   dayStartBal = 0;

void UpdateDay()
{
   MqlDateTime t; TimeToStruct(TimeCurrent(), t);
   t.hour = 0; t.min = 0; t.sec = 0;
   datetime d0 = StructToTime(t);
   if(d0 != dayStart) { dayStart = d0; dayStartBal = AccountInfoDouble(ACCOUNT_BALANCE); }
}

bool ScalpLimitsOK(string &why)
{
   UpdateDay();
   if(DailyLossPct > 0 && dayStartBal > 0 &&
      AccountInfoDouble(ACCOUNT_EQUITY) <= dayStartBal * (1.0 - DailyLossPct / 100.0))
   { why = StringFormat("daily loss cap reached (%.1f%%)", DailyLossPct); return false; }

   if(MaxTradesPerDay > 0 || MinMinutesBetween > 0)
   {
      int cnt = 0; datetime lastIn = 0;
      if(HistorySelect(dayStart - 86400, TimeCurrent() + 60))
         for(int i = HistoryDealsTotal() - 1; i >= 0; i--)
         {
            ulong dl = HistoryDealGetTicket(i);
            if(dl == 0) continue;
            if(HistoryDealGetString(dl, DEAL_SYMBOL) != _Symbol || HistoryDealGetInteger(dl, DEAL_MAGIC) != MagicNumber ||
               HistoryDealGetInteger(dl, DEAL_ENTRY) != DEAL_ENTRY_IN) continue;
            datetime tt = (datetime)HistoryDealGetInteger(dl, DEAL_TIME);
            if(tt >= dayStart) cnt++;
            if(tt > lastIn) lastIn = tt;
         }
      if(MaxTradesPerDay > 0 && cnt >= MaxTradesPerDay) { why = StringFormat("max %d trades today reached", MaxTradesPerDay); return false; }
      if(MinMinutesBetween > 0 && lastIn > 0 && TimeCurrent() - lastIn < MinMinutesBetween * 60)
      { why = StringFormat("less than %d minutes since the last trade", MinMinutesBetween); return false; }
   }
   double spr = SymbolInfoDouble(_Symbol, SYMBOL_ASK) - SymbolInfoDouble(_Symbol, SYMBOL_BID);
   if(MaxSpreadUSD > 0 && spr > MaxSpreadUSD) { why = StringFormat("spread $%.2f is above $%.2f", spr, MaxSpreadUSD); return false; }
   return true;
}

// [SCALP] move the stop to entry once the trade is up BreakEvenR x its risk
void BreakEven(ulong tk)
{
   if(BreakEvenR <= 0 || !PositionSelectByTicket(tk)) return;
   double op = PositionGetDouble(POSITION_PRICE_OPEN), sl = PositionGetDouble(POSITION_SL), tp = PositionGetDouble(POSITION_TP);
   if(tp <= 0 || RewardRisk <= 0) return;
   double risk = MathAbs(tp - op) / RewardRisk;
   if(risk <= 0) return;
   bool isBuy = PositionGetInteger(POSITION_TYPE) == POSITION_TYPE_BUY;
   double px  = isBuy ? SymbolInfoDouble(_Symbol, SYMBOL_BID) : SymbolInfoDouble(_Symbol, SYMBOL_ASK);
   double gain = isBuy ? px - op : op - px;
   if(gain < BreakEvenR * risk) return;
   if(isBuy ? (sl >= op) : (sl > 0 && sl <= op)) return;   // already at break-even or better
   double minDist = SymbolInfoInteger(_Symbol, SYMBOL_TRADE_STOPS_LEVEL) * _Point;
   if(MathAbs(px - op) <= minDist) return;
   if(trade.PositionModify(tk, RoundToTick(op), tp))
      Notify("GOLD CYCLE SCALPER stop moved to break-even");
}

void TryEntry()
{
   if(g_atr <= 0) return;

   int trend = TrendAt(g_time);
   MqlDateTime u;
   TimeToStruct(g_time - OffsetSec(), u);
   bool sessOK = u.hour >= StartHourUTC && u.hour < EndHourUTC;
   if(FridayNoEntryHrs > 0 && u.day_of_week == 5 && u.hour >= FridayCloseUTC - FridayNoEntryHrs) sessOK = false;   // [FIX]

   double riskL = g_close - g_stopL;
   double riskS = g_stopS - g_close;
   bool okL = riskL > 0.5 * g_atr && riskL < 5 * g_atr && (MaxStopDistance == 0 || riskL <= MaxStopDistance);
   bool okS = riskS > 0.5 * g_atr && riskS < 5 * g_atr && (MaxStopDistance == 0 || riskS <= MaxStopDistance);

   bool longSig  = AllowBuys  && (!RequireBothCycles || g_recCyc == 1)  && g_recTim == 1  && g_fresh   /* [SCALP] */ && trend == 1  && sessOK && okL;
   bool shortSig = AllowSells && (!RequireBothCycles || g_recCyc == -1) && g_recTim == -1 && g_fresh   /* [SCALP] */ && trend == -1 && sessOK && okS;
   if(!longSig && !shortSig) return;

   lastSigTime = g_time;
   lastSigDir  = longSig ? "BUY" : "SELL";

   if(MinCycleBars > 0 && lastCycPer > 0 && lastCycPer < MinCycleBars * tfMult)   // [FIX-TIME]
   {
      lastMsg = StringFormat("%s signal skipped - choppy market (cycle %.0f candles, minimum %.0f)",
                             lastSigDir, lastCycPer, MinCycleBars * tfMult);
      Print(lastMsg);
      return;
   }

   ulong tk;
   if(HasPosition(tk) || ExitedSince(g_time))
   {
      lastMsg = lastSigDir + " signal ignored (a trade is already open or just closed)";
      Print(lastMsg);
      return;
   }
   string why;
   if(!ScalpLimitsOK(why))   // [SCALP] daily loss cap, trades per day, spacing, spread
   {
      lastMsg = lastSigDir + " signal skipped - " + why;
      Print(lastMsg);
      return;
   }
   string nn;
   if(NewsWindow(TimeTradeServer(), NewsBlockBeforeMin, NewsBlockAfterMin, nn))
   {
      Notify(lastSigDir + " signal skipped - high-impact news: " + nn);
      return;
   }
   // [FIX - critical] news filter is on but the calendar could not be loaded: do NOT trade blind (live only;
   // the calendar never exists in the Strategy Tester, so backtests keep the old behaviour)
   if(NewsFilter && !newsOK && !MQLInfoInteger(MQL_TESTER))
   {
      Notify(lastSigDir + " signal skipped - WARNING: economic calendar not loaded, news filter cannot protect this trade");
      return;
   }
   if(!TerminalInfoInteger(TERMINAL_TRADE_ALLOWED) || !MQLInfoInteger(MQL_TRADE_ALLOWED))
   {
      Notify(lastSigDir + " signal, but Algo Trading is OFF - no order sent");
      return;
   }
   if(longSig) OpenTrade(1, g_stopL);
   else        OpenTrade(-1, g_stopS);
}

// close before the weekend, or after MaxTradeDays
void ManageOpen()
{
   ulong tk;
   if(!HasPosition(tk)) return;
   if(!PositionSelectByTicket(tk)) return;

   MqlDateTime u;
   TimeToStruct(TimeCurrent() - OffsetSec(), u);
   bool fri = (u.day_of_week == 5 && u.hour >= FridayCloseUTC);
   int  held = iBarShift(_Symbol, TF, (datetime)PositionGetInteger(POSITION_TIME), false);

   if(fri || held >= maxHold)
   {
      if(trade.PositionClose(tk))
         Notify(fri ? "GOLD CYCLE trade closed before the weekend" : "GOLD CYCLE trade closed (time limit)");
      else   // [FIX] report failed closes (retried on the next tick)
         Notify("GOLD CYCLE close FAILED, will retry: " + trade.ResultRetcodeDescription());
      return;
   }

   BreakEven(tk);   // [SCALP]
   if(!PositionSelectByTicket(tk)) return;

   // high-impact news coming: optionally close (all, or only if in profit)
   string nn;
   if(NewsOpenTrade != NEWS_KEEP && NewsWindow(TimeTradeServer(), NewsCloseBeforeMin, 0, nn))
   {
      double pl = PositionGetDouble(POSITION_PROFIT) + PositionGetDouble(POSITION_SWAP);
      if(NewsOpenTrade == NEWS_CLOSE_ALL || pl > 0)
         if(trade.PositionClose(tk))
            Notify(StringFormat("GOLD CYCLE trade closed before news (%s), result %.2f", nn, pl));
         else   // [FIX]
            Notify("GOLD CYCLE news close FAILED, will retry: " + trade.ResultRetcodeDescription());
   }
}

//--------------------------- Panel ----------------------------------
string ZoneText(bool ok, double per, double pred, int cur)
{
   if(!ok) return "not enough data yet";
   double hrs = (pred - cur) * PeriodSeconds(TF) / 3600.0;
   if(MathAbs(cur - pred) <= tol * per) return "NOW - watch closely";
   if(hrs < 0) return "passed, waiting for the next one";
   if(hrs < 1) return "in less than 1 hour";
   return StringFormat("in about %.0f hours", hrs);
}

void DrawPanel()
{
   if(!ShowPanel) return;
   static datetime lastDraw = 0;
   if(TimeLocal() == lastDraw) return;
   lastDraw = TimeLocal();

   int    cur   = barNo + 1;                     // the candle that is forming now
   int    trend = TrendAt(TimeCurrent());
   double perL, predL, perH, predH;
   bool   okL = CycleInfo(bigZ, -1, CyclicCount, cur + 1, perL, predL);
   bool   okH = CycleInfo(bigZ,  1, CyclicCount, cur + 1, perH, predH);

   ulong tk;
   bool  inPos = HasPosition(tk) && PositionSelectByTicket(tk);
   long  ptype = inPos ? PositionGetInteger(POSITION_TYPE) : -1;

   string head = !warmed ? "LOADING history..." :
                 inPos ? (ptype == POSITION_TYPE_BUY ? "BUY TRADE OPEN - hold it" : "SELL TRADE OPEN - hold it") :
                 trend == 1 ? "WAITING - looking for a BUY" :
                 trend == -1 ? "WAITING - looking for a SELL" : "STAY OUT - no clear direction";

   string algo = (TerminalInfoInteger(TERMINAL_TRADE_ALLOWED) && MQLInfoInteger(MQL_TRADE_ALLOWED))
                 ? "ON" : "OFF  <-- click 'Algo Trading' to turn it on";

   string pos = "none";
   if(inPos)
      pos = StringFormat("%s %.2f lots @ %s | SL %s | TP %s | P/L %.2f",
            ptype == POSITION_TYPE_BUY ? "BUY" : "SELL", PositionGetDouble(POSITION_VOLUME),
            DoubleToString(PositionGetDouble(POSITION_PRICE_OPEN), _Digits),
            DoubleToString(PositionGetDouble(POSITION_SL), _Digits),
            DoubleToString(PositionGetDouble(POSITION_TP), _Digits),
            PositionGetDouble(POSITION_PROFIT));

   string txt =
      "GOLD CYCLE BOT   (" + _Symbol + ", 5-minute candles)\n" +
      "--------------------------------------------\n" +
      "STATUS:            " + head + "\n" +
      "Algo Trading:      " + algo + "\n" +
      "Market direction:  " + (trend == 1 ? "UP - buys only" : trend == -1 ? "DOWN - sells only" : "Unclear - no trades") + "\n" +
      "Next buy zone:     " + ZoneText(okL, perL, predL, cur) + "\n" +
      "Next sell zone:    " + ZoneText(okH, perH, predH, cur) + "\n" +
      "Open trade:        " + pos + "\n" +
      "News filter:       " + newsStatus + "\n" +
      "Next big news:     " + NextNewsText() + "\n" +
      "Risk per trade:    " + StringFormat("$%.2f (%.1f%% of equity)", AccountInfoDouble(ACCOUNT_EQUITY) * RiskPercent / 100.0, RiskPercent) + "\n" +
      "Last signal:       " + (lastSigTime == 0 ? "none yet" : lastSigDir + "  " + TimeToString(lastSigTime, TIME_DATE | TIME_MINUTES) + " (server)") + "\n" +
      "Last message:      " + (lastMsg == "" ? "-" : lastMsg);
   Comment(txt);
}

//--------------------------- Warm-up --------------------------------
bool Warmup()
{
   int avail = Bars(_Symbol, TF);
   if(avail < 100) return false;
   int n = MathMin(warmLB, avail - 1);   // [FIX-TIME]
   MqlRates r[];
   ArraySetAsSeries(r, false);
   int got = CopyRates(_Symbol, TF, 1, n, r);      // oldest first, up to the last CLOSED candle
   if(got < 100) return false;
   for(int i = 0; i < got; i++) ProcessBar(r[i]);
   lastBarTime = r[got - 1].time;
   Print(StringFormat("GoldCycle EA: learned from %d candles, %d major swings found", got, bigZ.n));
   return true;
}

//--------------------------- Events ---------------------------------
int OnInit()
{
   if(StopLookback < 2 || CyclicCount < 2) return INIT_PARAMETERS_INCORRECT;
   // [FIX] reject settings that would break sizing, timing or swing logic
   if(RiskPercent <= 0 || RiskPercent > 10 || RewardRisk <= 0 || MaxRiskPctHard < 0 || MaxStopDistance < 0 ||
      MajorSwingATR <= 0 || MinorSwingATR <= 0 || MinorSwingATR > MajorSwingATR ||
      TolerancePct <= 0 || TolerancePct > 50 || SignalHours <= 0 || MaxTradeDays < 1 || MaxTradeHours <= 0 || StopBufferATR < 0 || BreakEvenR < 0 || DailyLossPct < 0 || MaxTradesPerDay < 0 || MinMinutesBetween < 0 || MaxSpreadUSD < 0 || MinCycleBars < 0 ||
      StartHourUTC < 0 || StartHourUTC > 23 || EndHourUTC < 1 || EndHourUTC > 24 || StartHourUTC >= EndHourUTC ||
      FridayCloseUTC < 0 || FridayCloseUTC > 24 || FridayNoEntryHrs < 0 || NewsBlockBeforeMin < 0 || NewsBlockAfterMin < 0 ||
      NewsCloseBeforeMin < 0 || WarmupBars < 500 || MaxSlippagePts < 0 || MaxSlippageUSD < 0 || CommissionPerLot < 0)
   {
      Print("GoldCycle EA: invalid input settings - check the Inputs tab");
      return INIT_PARAMETERS_INCORRECT;
   }

   tol     = TolerancePct / 100.0;
   int tfSec = PeriodSeconds(TF);
   tfMult  = (int)MathMax(1, MathRound((double)BASE_SEC / tfSec));   // [FIX-TIME]
   stopLB  = StopLookback * tfMult;
   warmLB  = WarmupBars * tfMult;
   WIN     = (int)MathMax(1, MathRound(SignalHours * 3600.0 / tfSec));
   maxHold = (int)MathMax(1, MathRound(MaxTradeHours * 3600.0 / tfSec));   // [SCALP] hours instead of days

   bigZ.Setup(MajorSwingATR);
   smallZ.Setup(MinorSwingATR);
   ArrayResize(ringH, stopLB);   // [FIX-TIME]
   ArrayResize(ringL, stopLB);

   hE50  = iMA(_Symbol, PERIOD_H4, 50,  0, MODE_EMA, PRICE_CLOSE);
   hE200 = iMA(_Symbol, PERIOD_H4, 200, 0, MODE_EMA, PRICE_CLOSE);
   if(hE50 == INVALID_HANDLE || hE200 == INVALID_HANDLE) return INIT_FAILED;

   trade.SetExpertMagicNumber(MagicNumber);
   trade.SetDeviationInPoints(MaxSlippageUSD > 0 ? (ulong)MathRound(MaxSlippageUSD / _Point) : (ulong)MaxSlippagePts);   // [FIX]
   trade.SetTypeFillingBySymbol(_Symbol);

   if(StringFind(_Symbol, "XAU") < 0 && StringFind(_Symbol, "GOLD") < 0)
      Print("Warning: this EA was built and tested for XAUUSD (gold) only.");

   warmed = Warmup();          // if history is not loaded yet, OnTick retries
   RefreshNews();
   DrawPanel();
   return INIT_SUCCEEDED;
}

void OnDeinit(const int reason)
{
   Comment("");
   if(hE50  != INVALID_HANDLE) IndicatorRelease(hE50);
   if(hE200 != INVALID_HANDLE) IndicatorRelease(hE200);
}

void OnTick()
{
   if(!warmed)
   {
      warmed = Warmup();
      if(!warmed) { DrawPanel(); return; }
   }

   RefreshNews();
   ManageOpen();

   datetime t1 = iTime(_Symbol, TF, 1);
   if(t1 > 0 && t1 != lastBarTime)
   {
      MqlRates r[];
      ArraySetAsSeries(r, false);
      int missed = Bars(_Symbol, TF, lastBarTime, t1);   // [FIX] catch up on every candle missed, not just 20
      int got = CopyRates(_Symbol, TF, 1, (int)MathMin(MathMax(20, missed + 1), warmLB), r);
      bool any = false;
      for(int i = 0; i < got; i++)
         if(r[i].time > lastBarTime)
         {
            ProcessBar(r[i]);
            lastBarTime = r[i].time;
            any = true;
         }
      if(any) TryEntry();      // decide on the candle that just closed
   }

   DrawPanel();
}
//+------------------------------------------------------------------+
