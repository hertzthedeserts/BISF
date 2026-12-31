//+------------------------------------------------------------------+
//|                                          GoldCycleEA_Basket.mq5 |   // [BASKET]
//|   Gold Cycle Combo — Cyclic Lines + Time Cycles + 4H Trend       |
//|   MT5 Expert Advisor port of the TradingView script.             |
//|   BASKET build for XAUUSD on 5-minute candles (UNTESTED).        |   // [BASKET]
//|   Same signals as the halved-swings M5 build; trades as a basket: |
//|   tight stops, scale-in while in profit, close all together.      |
//|   Not financial advice. Run it on a DEMO account first.          |
//+------------------------------------------------------------------+
#property copyright   "Gold Cycle Combo"
#property version     "3.00"   // [BASKET]
#property description "Cyclic Lines + Time Cycles + 4H trend filter for XAUUSD (M5) - BASKET build."   // [BASKET]
#property description "Opens a basket: tight stop per leg, scale-in only while in profit, closes ALL legs at the basket target or basket stop."   // [BASKET]
#property description "Needs a HEDGING account. Uncompiled / untested - backtest and demo first."   // [BASKET]
#property description "Test on a demo account first. Not financial advice."

#include <Trade\Trade.mqh>

//--------------------------- Inputs ---------------------------------
input group "Risk"
// [BASKET] RiskPercent -> BasketRiskPercent (first leg); RewardRisk/fixed TP removed - the basket target governs
input double MaxStopDistance  = 0.0;   // Skip trade if stop is wider than this many $ (0 = off)
input double MaxRiskPctHard   = 3.0;   // Skip trade if even the smallest lot risks more than this % (0 = off)
input double CommissionPerLot = 0.0;   // [FIX] Round-trip commission per 1.0 lot in account currency (added to risk sizing)

input group "Basket (scale-in basket strategy)"   // [BASKET]
input double BasketRiskPercent = 0.5;   // [BASKET] First leg risks this % of equity if its own stop is hit
input double PosStopATR        = 0.8;   // [BASKET] Tight stop for EVERY leg = this many x ATR (15-minute ATR)
input double MaxPosStopUSD     = 4.0;   // [BASKET] Hard cap on a leg's stop distance in $ (0 = off)
input int    MaxAdds           = 3;     // [BASKET] Max extra legs added to a basket (0 = no scale-in)
input double AddStepATR        = 0.5;   // [BASKET] Add only after price moved this many x ATR further in favour since the last leg
input double AddLotFactor      = 1.0;   // [BASKET] Add lot = first-leg lot x this
input bool   TrailOnAdd        = true;  // [BASKET] On every add, move the earlier legs' stops to break-even (if price allows)
input double BELockUSD         = 0.0;   // [BASKET] Break-even stop is placed this many $ beyond the leg's entry price
input double BasketTargetPct   = 1.0;   // [BASKET] Close ALL legs when basket profit >= this % of the balance at basket start (0 = off)
input double BasketTargetUSD   = 0.0;   // [BASKET] ...or when basket profit >= this many $ (0 = off). If both are on, the smaller one counts
input double BasketMaxLossPct  = 0.75;  // [BASKET] Close ALL legs when basket loss >= this % of the balance at basket start
input double MaxBasketHours    = 6.0;   // [BASKET] Close ALL legs after this many hours (0 = off)
input double MaxSpreadUSD      = 0.40;  // [BASKET] No new leg when spread is wider than this many $ (0 = off)

input group "Strategy (as backtested)"
input double MajorSwingATR    = 2.0;   // Major swing size (x ATR)
input double MinorSwingATR    = 1.0;   // Minor swing size (x ATR)
input int    CyclicCount      = 5;     // Cyclic Lines: number of cycles
input double TolerancePct     = 15;    // Cycle window tolerance (%)
input double SignalHours      = 10;    // Signal stays active (hours)
input int    StopLookback     = 12;    // Stop look-back (15-minute candles = 3 hours; scaled to any timeframe) [FIX-TIME]
input int    StartHourUTC     = 1;     // Entries from (UTC hour)
input int    EndHourUTC       = 20;    // Entries until (UTC hour)
input int    FridayCloseUTC   = 20;    // Close all trades on Friday at (UTC hour)
input int    FridayNoEntryHrs = 2;     // [FIX] No new entries this many hours before the Friday close (0 = off)
input int    MaxTradeDays     = 5;     // Max trade length (days)
input bool   AllowBuys        = true;  // Allow BUYS
input bool   AllowSells       = true;  // Allow SELLS
input double MinCycleBars     = 9;     // Skip choppy markets: cycle shorter than this many 15-minute candles = 2.25 hours (0 = off) [FIX-TIME]

enum ENUM_NEWS_OPEN
{
   NEWS_KEEP         = 0,   // Keep the trade open
   NEWS_CLOSE_PROFIT = 1,   // Close the trade if it is in profit
   NEWS_CLOSE_ALL    = 2    // Close the trade (profit or loss)
};

input group "News filter (FundedNext high-impact news rule)"
input bool           NewsFilter         = true;       // Use the news filter
input string         NewsCurrencies     = "USD";      // News currencies to watch (comma separated)
input int            NewsBlockBeforeMin = 30;         // No new trades this many minutes BEFORE news
input int            NewsBlockAfterMin  = 5;          // No new trades this many minutes AFTER news
input ENUM_NEWS_OPEN NewsOpenTrade      = NEWS_KEEP;  // What to do with an open trade before news
input int            NewsCloseBeforeMin = 6;          // ...do it this many minutes before the news

input group "Broker / EA"
input int    ServerUTCOffsetTester = 2;      // Broker server time minus UTC, hours (Strategy Tester only)
input long   MagicNumber      = 260119;      // [BASKET] unique (GoldCycleEA 260117, Scalper 260118)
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
const int BASE_SEC = 900;             // design timeframe = 15 minutes (halved swings, like the 15-minute build)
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

// [BASKET] state of the current basket (all legs share symbol + MagicNumber)
int      bkDir        = 0;       // +1 buy basket, -1 sell basket, 0 = no basket
datetime bkStart      = 0;       // server time the first leg was sent
double   bkBal        = 0;       // balance when the basket started (basis for % target / % stop)
double   bkATR        = 0;       // ATR when the basket started (used for stops and add steps)
double   bkLots       = 0;       // first-leg lots
int      bkAdds       = 0;       // extra legs added so far
double   bkLastAddPx  = 0;       // entry price of the newest leg
bool     bkClosing    = false;   // a close-all is in progress (retried every tick until flat)
double   bkRealized   = 0;       // realized P/L (profit+swap+commission) of legs already closed in this basket
bool     bkRealDirty  = true;    // recompute bkRealized from history
int      bkCachedN    = -1;      // leg count when bkRealized was last computed
int      bkN          = 0;       // open legs now
double   bkVol        = 0;       // open volume now
double   bkFloat      = 0;       // floating profit+swap of open legs
double   bkPL         = 0;       // basket P/L = floating + realized
datetime bkFailMsgAt  = 0;       // throttle for failure messages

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
   g_stopL = RingLow()  - 0.3 * a;
   g_stopS = RingHigh() + 0.3 * a;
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
double CalcLots(double riskPrice, double riskPct)   // [BASKET] risk % passed in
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
   double riskMoney  = equity * riskPct / 100.0;   // [BASKET]

   double lots = MathFloor(riskMoney / lossPerLot / step) * step;
   if(lots < minL)
   {
      // [FIX] never silently risk more than RiskPercent when the hard cap is switched off
      if(MaxRiskPctHard <= 0)
      {
         lastMsg = StringFormat("Skipped signal: smallest lot would risk $%.2f, more than %.1f%%", minL * lossPerLot, riskPct);   // [BASKET]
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

// [BASKET] ===================== Basket machinery ===========================
// true if the currently selected position belongs to this EA (symbol + magic)
bool IsBasketPos()   // [BASKET]
{
   return PositionGetString(POSITION_SYMBOL) == _Symbol && PositionGetInteger(POSITION_MAGIC) == MagicNumber;
}

int CountBasket()   // [BASKET]
{
   int n = 0;
   for(int i = PositionsTotal() - 1; i >= 0; i--)
   {
      ulong t = PositionGetTicket(i);
      if(t == 0 || !IsBasketPos()) continue;
      n++;
   }
   return n;
}

// tickets of all open basket legs
int BasketTickets(ulong &arr[])   // [BASKET]
{
   ArrayResize(arr, 0);
   for(int i = PositionsTotal() - 1; i >= 0; i--)
   {
      ulong t = PositionGetTicket(i);
      if(t == 0 || !IsBasketPos()) continue;
      int k = ArraySize(arr);
      ArrayResize(arr, k + 1);
      arr[k] = t;
   }
   return ArraySize(arr);
}

// realized P/L (profit + swap + commission + fee) of every deal of this basket since it started
double BasketRealized()   // [BASKET]
{
   if(bkStart <= 0) return 0.0;
   if(!HistorySelect(bkStart, TimeCurrent() + 60)) return 0.0;
   double sum = 0.0;
   for(int i = HistoryDealsTotal() - 1; i >= 0; i--)
   {
      ulong d = HistoryDealGetTicket(i);
      if(d == 0) continue;
      if(HistoryDealGetString(d, DEAL_SYMBOL) != _Symbol || HistoryDealGetInteger(d, DEAL_MAGIC) != MagicNumber) continue;
      long dt = HistoryDealGetInteger(d, DEAL_TYPE);
      if(dt != DEAL_TYPE_BUY && dt != DEAL_TYPE_SELL) continue;
      sum += HistoryDealGetDouble(d, DEAL_PROFIT) + HistoryDealGetDouble(d, DEAL_SWAP) +
             HistoryDealGetDouble(d, DEAL_COMMISSION) + HistoryDealGetDouble(d, DEAL_FEE);
   }
   return sum;
}

// refresh bkN / bkVol / bkFloat / bkPL
void BasketScan()   // [BASKET]
{
   bkN = 0; bkVol = 0; bkFloat = 0;
   for(int i = PositionsTotal() - 1; i >= 0; i--)
   {
      ulong t = PositionGetTicket(i);
      if(t == 0 || !IsBasketPos()) continue;
      bkN++;
      bkVol   += PositionGetDouble(POSITION_VOLUME);
      bkFloat += PositionGetDouble(POSITION_PROFIT) + PositionGetDouble(POSITION_SWAP);
   }
   // history is only re-read when the leg count changed (a leg was added or stopped out)
   if(bkN != bkCachedN || bkRealDirty)
   {
      bkRealized  = BasketRealized();
      bkCachedN   = bkN;
      bkRealDirty = false;
   }
   bkPL = bkFloat + (bkStart > 0 ? bkRealized : 0.0);
}

double BasketBalanceBasis()   // [BASKET]
{
   return bkBal > 0 ? bkBal : AccountInfoDouble(ACCOUNT_BALANCE);
}

// profit (in account currency) at which the whole basket is closed; the smaller of the % and $ targets
double BasketTargetMoney()   // [BASKET]
{
   double tgt = 0.0;
   if(BasketTargetUSD > 0) tgt = BasketTargetUSD;
   if(BasketTargetPct > 0)
   {
      double p = BasketBalanceBasis() * BasketTargetPct / 100.0;
      tgt = (tgt > 0) ? MathMin(tgt, p) : p;
   }
   return tgt;
}

// basket loss (positive number) at which the whole basket is closed
double BasketLossMoney()   // [BASKET]
{
   return BasketBalanceBasis() * BasketMaxLossPct / 100.0;
}

void ResetBasket()   // [BASKET]
{
   bkDir = 0; bkStart = 0; bkBal = 0; bkATR = 0; bkLots = 0; bkAdds = 0; bkLastAddPx = 0;
   bkClosing = false; bkRealized = 0; bkRealDirty = true; bkCachedN = -1;
}

// the EA was restarted (or the basket state was lost) with legs still open: rebuild the state from the positions
void AdoptBasket()   // [BASKET]
{
   datetime first = 0, latest = 0;
   double   lastPx = 0, firstVol = 0;
   int      dir = 0, n = 0;
   for(int i = PositionsTotal() - 1; i >= 0; i--)
   {
      ulong t = PositionGetTicket(i);
      if(t == 0 || !IsBasketPos()) continue;
      datetime tm = (datetime)PositionGetInteger(POSITION_TIME);
      if(first == 0 || tm < first) { first = tm; firstVol = PositionGetDouble(POSITION_VOLUME); }
      if(tm >= latest) { latest = tm; lastPx = PositionGetDouble(POSITION_PRICE_OPEN); }
      dir = (PositionGetInteger(POSITION_TYPE) == POSITION_TYPE_BUY) ? 1 : -1;
      n++;
   }
   if(n == 0) return;
   bkDir = dir; bkStart = first; bkBal = AccountInfoDouble(ACCOUNT_BALANCE);
   bkATR = g_atr; bkLots = firstVol; bkAdds = MathMax(0, n - 1); bkLastAddPx = lastPx;
   bkClosing = false; bkRealDirty = true; bkCachedN = -1;
   Print(StringFormat("GoldCycle BASKET: adopted %d open leg(s) after restart", n));
   BasketScan();
}

// tight stop distance for a leg: PosStopATR x ATR, capped, never closer than the broker allows
double PosStopDist(double atr)   // [BASKET]
{
   double d = PosStopATR * atr;
   if(MaxPosStopUSD > 0) d = MathMin(d, MaxPosStopUSD);
   double minDist = (double)MathMax(SymbolInfoInteger(_Symbol, SYMBOL_TRADE_STOPS_LEVEL),
                                    SymbolInfoInteger(_Symbol, SYMBOL_TRADE_FREEZE_LEVEL)) * _Point;
   return MathMax(d, minDist + 2 * _Point);
}

// round a lot size to the broker's step and limits
double NormLots(double lots)   // [BASKET]
{
   double step = SymbolInfoDouble(_Symbol, SYMBOL_VOLUME_STEP);
   double minL = SymbolInfoDouble(_Symbol, SYMBOL_VOLUME_MIN);
   double maxL = SymbolInfoDouble(_Symbol, SYMBOL_VOLUME_MAX);
   if(step <= 0 || lots <= 0) return 0;
   lots = MathFloor(lots / step + 1e-9) * step;
   if(lots < minL) lots = minL;
   lots = MathMin(lots, maxL);
   int ld = (int)MathMax(0, MathCeil(-MathLog10(step)));
   return NormalizeDouble(lots, ld);
}

bool SpreadOK()   // [BASKET]
{
   if(MaxSpreadUSD <= 0) return true;
   return (SymbolInfoDouble(_Symbol, SYMBOL_ASK) - SymbolInfoDouble(_Symbol, SYMBOL_BID)) <= MaxSpreadUSD;
}

// send one leg with its own stop loss and NO take profit (the basket target closes everything)
bool OpenLeg(int dir, double lots, double stopDist, string cmt, double &fill)   // [BASKET]
{
   double price = dir == 1 ? SymbolInfoDouble(_Symbol, SYMBOL_ASK) : SymbolInfoDouble(_Symbol, SYMBOL_BID);
   if(price <= 0 || lots <= 0) return false;
   double sl = RoundToTick(price - dir * stopDist);

   double needMargin = 0;
   if(!OrderCalcMargin(dir == 1 ? ORDER_TYPE_BUY : ORDER_TYPE_SELL, _Symbol, lots, price, needMargin) ||
      needMargin > AccountInfoDouble(ACCOUNT_MARGIN_FREE))
   {
      lastMsg = StringFormat("Skipped leg: not enough free margin (needs %.2f, free %.2f)", needMargin, AccountInfoDouble(ACCOUNT_MARGIN_FREE));
      Print(lastMsg);
      return false;
   }

   bool ok = dir == 1 ? trade.Buy(lots, _Symbol, 0, sl, 0.0, cmt)
                      : trade.Sell(lots, _Symbol, 0, sl, 0.0, cmt);
   uint rc = trade.ResultRetcode();
   if(!ok || (rc != TRADE_RETCODE_DONE && rc != TRADE_RETCODE_PLACED && rc != TRADE_RETCODE_DONE_PARTIAL))
   {
      lastMsg = "Order failed: " + trade.ResultRetcodeDescription();
      Print(lastMsg);
      return false;
   }
   fill = trade.ResultPrice();
   if(fill <= 0) fill = price;
   return true;
}

// first leg of a new basket (called from TryEntry when the signal is confirmed)
void OpenBasket(int dir)   // [BASKET]
{
   if(!SpreadOK()) { lastMsg = "Skipped signal: spread too wide"; Print(lastMsg); return; }
   if(g_atr <= 0) return;
   double sd   = PosStopDist(g_atr);
   double lots = CalcLots(sd, BasketRiskPercent);
   if(lots <= 0) return;

   double   bal = AccountInfoDouble(ACCOUNT_BALANCE);
   datetime t0  = TimeCurrent();
   double   fill = 0;
   if(!OpenLeg(dir, lots, sd, dir == 1 ? "GoldCycle BASKET BUY" : "GoldCycle BASKET SELL", fill)) return;

   bkDir = dir; bkStart = t0; bkBal = bal; bkATR = g_atr; bkLots = lots; bkAdds = 0; bkLastAddPx = fill;
   bkClosing = false; bkRealized = 0; bkRealDirty = true; bkCachedN = -1;
   Notify(StringFormat("GOLD CYCLE BASKET %s leg 1: %.2f lots @ %s | SL %s | target %.2f | stop -%.2f",
          dir == 1 ? "BUY" : "SELL", lots, DoubleToString(fill, _Digits),
          DoubleToString(RoundToTick(fill - dir * sd), _Digits), BasketTargetMoney(), BasketLossMoney()));
}

// move the given legs' stops to break-even (entry price +/- BELockUSD), only if that tightens the stop and price allows it
void MoveToBreakEven(ulong &tk[])   // [BASKET]
{
   double minDist = (double)MathMax(SymbolInfoInteger(_Symbol, SYMBOL_TRADE_STOPS_LEVEL),
                                    SymbolInfoInteger(_Symbol, SYMBOL_TRADE_FREEZE_LEVEL)) * _Point;
   minDist = MathMax(minDist, _Point);
   double bid = SymbolInfoDouble(_Symbol, SYMBOL_BID);
   double ask = SymbolInfoDouble(_Symbol, SYMBOL_ASK);
   for(int i = ArraySize(tk) - 1; i >= 0; i--)
   {
      if(!PositionSelectByTicket(tk[i])) continue;
      bool   buy  = (PositionGetInteger(POSITION_TYPE) == POSITION_TYPE_BUY);
      double open = PositionGetDouble(POSITION_PRICE_OPEN);
      double sl   = PositionGetDouble(POSITION_SL);
      double tp   = PositionGetDouble(POSITION_TP);
      double newSL = RoundToTick(open + (buy ? 1.0 : -1.0) * BELockUSD);
      if(buy)
      {
         if(sl > 0 && sl >= newSL) continue;       // already at or beyond break-even
         if(bid - newSL < minDist) continue;       // price too close to place it
      }
      else
      {
         if(sl > 0 && sl <= newSL) continue;
         if(newSL - ask < minDist) continue;
      }
      if(!trade.PositionModify(tk[i], newSL, tp))
         Print(StringFormat("GoldCycle BASKET: could not move #%I64u to break-even: %s", tk[i], trade.ResultRetcodeDescription()));
   }
}

// scale in: one more leg, only while the whole basket is in profit and price ran AddStepATR further
void TryScaleIn()   // [BASKET]
{
   if(bkClosing || bkDir == 0 || bkN <= 0 || bkAdds >= MaxAdds) return;
   if(bkPL <= 0) return;                                        // basket must be in profit

   double bid = SymbolInfoDouble(_Symbol, SYMBOL_BID);
   double ask = SymbolInfoDouble(_Symbol, SYMBOL_ASK);
   double moved = (bkDir == 1) ? bid - bkLastAddPx : bkLastAddPx - ask;   // progress since the newest leg (closing side)
   if(moved < AddStepATR * bkATR) return;

   // same entry filters as a first leg: spread, session, Friday, news, algo trading
   if(!SpreadOK()) return;
   if(!TerminalInfoInteger(TERMINAL_TRADE_ALLOWED) || !MQLInfoInteger(MQL_TRADE_ALLOWED)) return;
   MqlDateTime u;
   TimeToStruct(TimeCurrent() - OffsetSec(), u);
   if(u.hour < StartHourUTC || u.hour >= EndHourUTC) return;
   if(FridayNoEntryHrs > 0 && u.day_of_week == 5 && u.hour >= FridayCloseUTC - FridayNoEntryHrs) return;
   string nn;
   if(NewsWindow(TimeTradeServer(), NewsBlockBeforeMin, NewsBlockAfterMin, nn)) return;
   if(NewsFilter && !newsOK && !MQLInfoInteger(MQL_TESTER)) return;

   static datetime lastTry = 0;                                 // do not hammer the server if an add keeps failing
   if(TimeCurrent() - lastTry < 5) return;
   lastTry = TimeCurrent();

   double lots = NormLots(bkLots * AddLotFactor);
   if(lots <= 0) return;
   double sd = PosStopDist(bkATR);

   ulong prev[];
   BasketTickets(prev);                                         // legs that exist BEFORE this add
   double fill = 0;
   if(!OpenLeg(bkDir, lots, sd, bkDir == 1 ? "GoldCycle BASKET ADD BUY" : "GoldCycle BASKET ADD SELL", fill)) return;

   bkAdds++;
   bkLastAddPx = fill;
   bkRealDirty = true;
   if(TrailOnAdd) MoveToBreakEven(prev);
   Notify(StringFormat("GOLD CYCLE BASKET %s add %d/%d: %.2f lots @ %s | basket P/L %.2f",
          bkDir == 1 ? "BUY" : "SELL", bkAdds, MaxAdds, lots, DoubleToString(fill, _Digits), bkPL));
}

// close EVERY leg of the basket; retries, and keeps retrying on later ticks until the basket is flat
bool CloseBasket(string why)   // [BASKET]
{
   BasketScan();
   double plNow = bkPL;
   int    adds  = bkAdds;
   bkClosing = true;
   for(int attempt = 0; attempt < 5; attempt++)
   {
      for(int i = PositionsTotal() - 1; i >= 0; i--)
      {
         ulong t = PositionGetTicket(i);
         if(t == 0 || !IsBasketPos()) continue;
         if(!trade.PositionClose(t))
            Print(StringFormat("GoldCycle BASKET: close of #%I64u failed (try %d): %s", t, attempt + 1, trade.ResultRetcodeDescription()));
      }
      if(CountBasket() == 0) break;
      Sleep(200);
   }
   if(CountBasket() == 0)
   {
      BasketScan();                       // final realized result of the whole basket
      Notify(StringFormat("GOLD CYCLE BASKET closed (%s): %d legs, result %.2f (before-close estimate %.2f)",
                          why, adds + 1, bkPL, plNow));
      ResetBasket();
      return true;
   }
   if(TimeCurrent() - bkFailMsgAt >= 60)
   {
      bkFailMsgAt = TimeCurrent();
      Notify("GOLD CYCLE BASKET close-all FAILED for some legs, will retry: " + trade.ResultRetcodeDescription());
   }
   return false;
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

   bool longSig  = AllowBuys  && g_recCyc == 1  && g_recTim == 1  && g_fresh && trend == 1  && sessOK && okL;
   bool shortSig = AllowSells && g_recCyc == -1 && g_recTim == -1 && g_fresh && trend == -1 && sessOK && okS;
   if(!longSig && !shortSig) return;

   lastSigTime = g_time;
   lastSigDir  = longSig ? "BUY" : "SELL";

   if(MinCycleBars > 0 && lastCycPer < MinCycleBars * tfMult)   // [FIX-TIME]
   {
      lastMsg = StringFormat("%s signal skipped - choppy market (cycle %.0f candles, minimum %.0f)",
                             lastSigDir, lastCycPer, MinCycleBars * tfMult);
      Print(lastMsg);
      return;
   }

   ulong tk;
   if(HasPosition(tk) || ExitedSince(g_time))
   {
      lastMsg = lastSigDir + " signal ignored (a basket is already open or just closed)";   // [BASKET] no new first leg while a basket is open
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
   if(longSig) OpenBasket(1);    // [BASKET] first leg of a new basket (own tight stop, no fixed TP)
   else        OpenBasket(-1);
}

// [BASKET] manage the whole basket on every tick: basket stop, basket target, weekend / time exits, news, scale-in
void ManageBasket()
{
   BasketScan();
   if(bkN == 0)
   {
      if(bkStart != 0)   // every leg is gone (all stopped out) - report and reset
      {
         Notify(StringFormat("GOLD CYCLE BASKET ended - all legs stopped out, result %.2f", bkPL));
         ResetBasket();
      }
      return;
   }
   if(bkStart == 0) AdoptBasket();
   if(bkClosing) { CloseBasket("retry"); return; }

   // 1) basket drawdown stop: combined loss too big -> close everything
   if(bkPL <= -BasketLossMoney())
   {
      CloseBasket(StringFormat("basket stop, P/L %.2f", bkPL));
      return;
   }
   // 2) basket profit target -> close everything
   double tgt = BasketTargetMoney();
   if(tgt > 0 && bkPL >= tgt)
   {
      CloseBasket(StringFormat("basket target, P/L %.2f", bkPL));
      return;
   }

   // 3) close before the weekend, or after MaxTradeDays / MaxBasketHours
   MqlDateTime u;
   TimeToStruct(TimeCurrent() - OffsetSec(), u);
   bool fri  = (u.day_of_week == 5 && u.hour >= FridayCloseUTC);
   int  held = iBarShift(_Symbol, TF, bkStart, false);
   bool tooLong = MaxBasketHours > 0 && (double)(TimeCurrent() - bkStart) >= MaxBasketHours * 3600.0;
   if(fri || held >= maxHold || tooLong)
   {
      CloseBasket(fri ? "weekend" : tooLong ? "basket time limit" : "max trade days");
      return;
   }

   // 4) high-impact news coming: optionally close the whole basket (all, or only if the basket is in profit)
   string nn;
   if(NewsOpenTrade != NEWS_KEEP && NewsWindow(TimeTradeServer(), NewsCloseBeforeMin, 0, nn))
   {
      if(NewsOpenTrade == NEWS_CLOSE_ALL || bkPL > 0)
      {
         CloseBasket("news " + nn);
         return;
      }
   }

   // 5) scale in while the basket is in profit
   TryScaleIn();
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

   string pos = "none";   // [BASKET] basket summary instead of a single trade
   if(bkN > 0)
      pos = StringFormat("%s basket: %d leg(s), %.2f lots | P/L %.2f | target %.2f | stop -%.2f | adds %d/%d",
            bkDir == 1 ? "BUY" : bkDir == -1 ? "SELL" : "?", bkN, bkVol, bkPL, BasketTargetMoney(), BasketLossMoney(), bkAdds, MaxAdds);

   string txt =
      "GOLD CYCLE BASKET BOT   (" + _Symbol + ", 5-minute candles)\n" +   // [BASKET]
      "--------------------------------------------\n" +
      "STATUS:            " + head + "\n" +
      "Algo Trading:      " + algo + "\n" +
      "Market direction:  " + (trend == 1 ? "UP - buys only" : trend == -1 ? "DOWN - sells only" : "Unclear - no trades") + "\n" +
      "Next buy zone:     " + ZoneText(okL, perL, predL, cur) + "\n" +
      "Next sell zone:    " + ZoneText(okH, perH, predH, cur) + "\n" +
      "Open basket:       " + pos + "\n" +
      "News filter:       " + newsStatus + "\n" +
      "Next big news:     " + NextNewsText() + "\n" +
      "Risk first leg:    " + StringFormat("$%.2f (%.1f%% of equity)", AccountInfoDouble(ACCOUNT_EQUITY) * BasketRiskPercent / 100.0, BasketRiskPercent) + "\n" +   // [BASKET]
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
   if(BasketRiskPercent <= 0 || BasketRiskPercent > 5 || MaxRiskPctHard < 0 || MaxStopDistance < 0 ||
      PosStopATR <= 0 || MaxPosStopUSD < 0 || MaxAdds < 0 || MaxAdds > 10 || AddStepATR <= 0 || AddLotFactor <= 0 || BELockUSD < 0 ||
      BasketTargetPct < 0 || BasketTargetUSD < 0 || (BasketTargetPct <= 0 && BasketTargetUSD <= 0) ||
      BasketMaxLossPct <= 0 || BasketMaxLossPct > 10 || MaxBasketHours < 0 || MaxSpreadUSD < 0 ||   // [BASKET]
      MajorSwingATR <= 0 || MinorSwingATR <= 0 || MinorSwingATR > MajorSwingATR ||
      TolerancePct <= 0 || TolerancePct > 50 || SignalHours <= 0 || MaxTradeDays < 1 || MinCycleBars < 0 ||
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
   maxHold = (int)MathRound(MaxTradeDays * 86400.0 / tfSec);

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

   // [BASKET] separate legs with their own stops need a HEDGING account (a netting account merges every add into one position)
   if((ENUM_ACCOUNT_MARGIN_MODE)AccountInfoInteger(ACCOUNT_MARGIN_MODE) != ACCOUNT_MARGIN_MODE_RETAIL_HEDGING)
   {
      Print("GoldCycle BASKET: this EA needs a HEDGING account (legs would merge on a netting account) - not starting");
      return INIT_FAILED;
   }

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
   ManageBasket();   // [BASKET]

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
