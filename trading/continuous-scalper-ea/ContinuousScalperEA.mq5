//+------------------------------------------------------------------+
//|                                          ContinuousScalperEA.mq5 |
//|  Continuous trend-pullback scalper with a MANDATORY stop loss on |
//|  every trade and layered risk management.                        |
//|                                                                  |
//|  Entry : HTF EMA trend filter + EMA fast/slow cross + RSI bounce |
//|          + ATR volatility window + spread filter (new bar only)  |
//|  Exits : SL (ATR or fixed), TP (ATR / fixed / R:R), break-even,  |
//|          trailing stop, time exit, Friday close                  |
//|  Risk  : % risk sizing, daily loss / profit limits, loss-streak  |
//|          pause, max trades/day, equity kill switch.              |
//|          NO martingale, NO grid, NO averaging down.              |
//+------------------------------------------------------------------+
#property copyright   "Continuous Scalper"
#property version     "1.00"
#property description "Continuous M1/M5 scalper with mandatory SL and strict risk management."
#property description "Works on any symbol (XAUUSD, BTCUSD, FX) - point, digits, tick value and contract size are read from the symbol."

#include <Trade\Trade.mqh>

//+------------------------------------------------------------------+
//| Enumerations                                                     |
//+------------------------------------------------------------------+
enum ENUM_ENTRY_MODE
  {
   ENTRY_STANDARD  = 0, // Standard: EMA cross + RSI bounce
   ENTRY_HIGH_FREQ = 1  // High-frequency: EMA cross OR EMA pullback, relaxed RSI
  };

enum ENUM_SL_MODE
  {
   SL_MODE_ATR   = 0, // ATR multiple
   SL_MODE_FIXED = 1  // Fixed points
  };

enum ENUM_TP_MODE
  {
   TP_MODE_ATR   = 0, // ATR multiple
   TP_MODE_FIXED = 1, // Fixed points
   TP_MODE_RR    = 2  // Multiple of SL distance (R:R)
  };

enum ENUM_LOT_MODE
  {
   LOT_MODE_RISK  = 0, // Risk % of balance
   LOT_MODE_FIXED = 1  // Fixed lot
  };

enum ENUM_MGMT_UNITS
  {
   MGMT_ATR    = 0, // ATR multiples (auto-scales per symbol)
   MGMT_POINTS = 1  // Fixed points
  };

//+------------------------------------------------------------------+
//| Inputs                                                           |
//+------------------------------------------------------------------+
input group "=== Strategy ==="
input ENUM_ENTRY_MODE InpEntryMode      = ENTRY_STANDARD; // Entry mode
input bool            InpHFUsePullback  = true;        // HF: also enter on pullbacks to the fast EMA
input bool            InpHFUseRSI       = true;        // HF: use relaxed RSI momentum filter (false = no RSI)
input double          InpHFRSIBuyMin    = 45.0;        // HF: BUY needs RSI >= this (SELL mirrored: <= 100-x)
input double          InpHFRSIBuyMax    = 75.0;        // HF: BUY needs RSI <= this (SELL mirrored: >= 100-x)
input ENUM_TIMEFRAMES InpEntryTF        = PERIOD_M5;   // Entry timeframe (M1 / M5)
input ENUM_TIMEFRAMES InpTrendTF        = PERIOD_M15;  // Trend filter timeframe
input int             InpTrendEMA       = 50;          // Trend EMA period (higher TF)
input int             InpFastEMA        = 9;           // Fast EMA period (entry TF)
input int             InpSlowEMA        = 21;          // Slow EMA period (entry TF)
input int             InpCrossLookback  = 2;           // EMA cross valid for N closed bars
input int             InpRSIPeriod      = 7;           // RSI period
input double          InpRSIBuyLevel    = 30.0;        // RSI bounce level for BUY (dip below, close back above)
input double          InpRSISellLevel   = 70.0;        // RSI bounce level for SELL (spike above, close back below)
input int             InpRSILookback    = 6;           // Bars to look back for the RSI dip/spike
input int             InpATRPeriod      = 14;          // ATR period (entry TF)
input double          InpMinATRPoints   = 80;          // Min ATR in points (0 = off)  [XAUUSD M5 default]
input double          InpMaxATRPoints   = 2000;        // Max ATR in points (0 = off)  [XAUUSD M5 default]
input int             InpMaxSpreadPoints= 60;          // Max spread in points for entry (0 = off)

input group "=== Stop Loss & Exits ==="
input ENUM_SL_MODE    InpSLMode         = SL_MODE_ATR; // Stop loss mode
input double          InpSLATRMult      = 1.0;         // SL = ATR x this
input double          InpSLFixedPoints  = 300;         // SL fixed points (also fallback if ATR unavailable)
input double          InpMinSLPoints    = 0;           // Minimum SL distance in points (0 = broker minimum only)
input ENUM_TP_MODE    InpTPMode         = TP_MODE_ATR; // Take profit mode
input double          InpTPATRMult      = 1.5;         // TP = ATR x this
input double          InpTPFixedPoints  = 450;         // TP fixed points
input double          InpTPRR           = 1.5;         // TP = SL x this (R:R mode)
input double          InpMinRR          = 1.5;         // Minimum reward:risk enforced on every trade (0 = off)
input ENUM_MGMT_UNITS InpMgmtUnits      = MGMT_ATR;    // Units for break-even / trailing settings
input bool            InpUseBreakEven   = true;        // Use break-even
input double          InpBETriggerATR   = 0.6;         // BE trigger (ATR x)  - profit needed to move SL
input double          InpBEOffsetATR    = 0.1;         // BE offset  (ATR x)  - SL placed at entry + this
input double          InpBETriggerPts   = 150;         // BE trigger (points)
input double          InpBEOffsetPts    = 20;          // BE offset  (points) - covers spread/commission
input bool            InpUseTrailing    = true;        // Use trailing stop
input double          InpTrailStartATR  = 0.9;         // Trail start (ATR x)
input double          InpTrailDistATR   = 0.6;         // Trail distance (ATR x)
input double          InpTrailStepATR   = 0.1;         // Trail step (ATR x)
input double          InpTrailStartPts  = 250;         // Trail start (points)
input double          InpTrailDistPts   = 150;         // Trail distance (points)
input double          InpTrailStepPts   = 20;          // Trail step (points)
input int             InpMaxTradeMinutes= 60;          // Time exit: close after N minutes (0 = off)
input bool            InpFridayCloseAll = true;        // Close EA trades on Friday at FridayCloseTime
input string          InpFridayCloseTime= "22:30";     // Friday close time (server, HH:MM)

input group "=== Risk ==="
input ENUM_LOT_MODE   InpLotMode        = LOT_MODE_RISK; // Lot sizing mode
input double          InpRiskPercent    = 0.5;         // Risk per trade, % of balance (0.5 - 1.0 recommended)
input double          InpFixedLot       = 0.01;        // Fixed lot (Fixed mode)
input double          InpMaxLot         = 5.0;         // Hard cap on lot size (0 = broker max)
input double          InpCommissionPerLot = 0.0;       // Round-turn commission per lot (account ccy) included in risk
input bool            InpAllowMinLotOverRisk = false;  // Allow broker min lot even if it exceeds risk %
input double          InpMaxMarginUsePct= 50;          // Max % of free margin a new trade may use
input double          InpDailyMaxLossPct= 3.0;         // Daily max loss % from day-start equity (0 = off)
input bool            InpCloseOnDailyLoss = false;     // Also close open EA trades when daily loss hit
input double          InpDailyProfitTargetPct = 0.0;   // Daily profit target % (0 = off)
input int             InpMaxConsecLosses= 3;           // Consecutive losses before pause (0 = off)
input int             InpConsecPauseMin = 30;          // Pause length after loss streak (minutes)
input int             InpMaxTradesPerDay= 20;          // Max new trades per day (0 = unlimited)
input double          InpEquityKillPct  = 10.0;        // Kill switch: equity % drop from peak (0 = off)
input bool            InpResetKillSwitch= false;       // Set TRUE once to clear a tripped kill switch, then back to false

input group "=== Continuous Trading ==="
input long            InpMagic          = 550011;      // Magic number (EA manages only its own trades)
input int             InpMaxOpenTrades  = 1;           // Max open positions on this symbol (1 - 3)
input int             InpMinSecondsBetweenTrades = 60; // Min seconds between trades (after entry or exit)
input bool            InpRequireBEForAdd= true;        // Extra positions only if existing ones are at BE+ (no averaging down)
input int             InpSlippagePoints = 30;          // Max slippage / deviation (points)
input int             InpMaxRetries     = 3;           // Retries on requote / off-quotes / timeouts
input int             InpRetryDelayMs   = 300;         // Delay between retries (ms)
input int             InpStatsDays      = 30;          // Days of history for win-rate & loss-streak stats
input string          InpTradeComment   = "CScalp";    // Order comment

input group "=== Sessions (server time) ==="
input bool            InpUseSessions    = true;        // Restrict trading to sessions below
input string          InpS1Start        = "10:00";     // Session 1 start (London, server GMT+2/3)
input string          InpS1End          = "19:00";     // Session 1 end
input string          InpS2Start        = "15:30";     // Session 2 start (New York) - empty = off
input string          InpS2End          = "23:00";     // Session 2 end
input int             InpSessionBufferMin = 10;        // Skip first/last N minutes of each session
input bool            InpAllowWeekend   = false;       // Allow Sat/Sun trading (crypto)
input string          InpFridayStop     = "20:00";     // No new trades on Friday after (HH:MM, empty = off)
input bool            InpUseNewsBlocks  = false;       // Use blocked news windows
input string          InpNewsBlocks     = "15:25-15:45;2026.12.05 15:20-16:00"; // Windows: "HH:MM-HH:MM" daily or "YYYY.MM.DD HH:MM-HH:MM", ';' separated

input group "=== Display ==="
input bool            InpShowDashboard  = true;        // Show on-chart dashboard
input int             InpDashX          = 10;          // Dashboard X offset
input int             InpDashY          = 25;          // Dashboard Y offset
input int             InpDashFontSize   = 9;           // Dashboard font size
input color           InpDashBg         = C'20,24,32'; // Dashboard background
input color           InpDashText       = clrWhiteSmoke; // Dashboard text colour
input bool            InpVerboseLog     = true;        // Log skipped signals and filter reasons

//+------------------------------------------------------------------+
//| Globals                                                          |
//+------------------------------------------------------------------+
CTrade   trade;
string   g_sym;
double   g_point;
int      g_digits;
int      g_maxOpen = 1;
int      hFast = INVALID_HANDLE, hSlow = INVALID_HANDLE, hTrend = INVALID_HANDLE;
int      hRSI  = INVALID_HANDLE, hATR  = INVALID_HANDLE;
ENUM_ORDER_TYPE_FILLING g_filling = ORDER_FILLING_FOK;

string   g_gv  = "";          // GlobalVariable prefix (persisted state)
string   g_obj = "CSD_";      // Dashboard object prefix
bool     g_showDash = true;

// Session / time filters (minutes of day, -1 = disabled)
int      g_s1Start = -1, g_s1End = -1, g_s2Start = -1, g_s2End = -1;
int      g_fridayStop = -1, g_fridayClose = -1;
datetime g_newsDate[];
int      g_newsFrom[];
int      g_newsTo[];

// Risk state (persisted in GlobalVariables so it survives restarts)
datetime g_currentDay       = 0;
double   g_dayStartEquity   = 0;
double   g_peakEquity       = 0;
bool     g_killSwitch       = false;
datetime g_pauseUntil       = 0;
datetime g_lossResetTime    = 0;
datetime g_dailyLossLatch   = 0;
datetime g_dailyTargetLatch = 0;

// Statistics (rebuilt from trade history)
int      g_tradesToday   = 0;
double   g_realizedToday = 0;
int      g_closedTrades  = 0;
int      g_wins          = 0;
int      g_consecLosses  = 0;
datetime g_lastEntryTime = 0;
datetime g_lastExitTime  = 0;

datetime g_lastBarTime   = 0;
datetime g_lastSignalBar = 0;
double   g_lastATR       = 0;

#define DASH_LINES 12

//+------------------------------------------------------------------+
//| Small utilities                                                  |
//+------------------------------------------------------------------+
void Log(const string msg)  { Print("[CScalp ", g_sym, " #", InpMagic, "] ", msg); }
void LogV(const string msg) { if(InpVerboseLog) Log(msg); }

double GVGet(const string key, const double def)
  {
   string n = g_gv + key;
   if(GlobalVariableCheck(n)) return GlobalVariableGet(n);
   return def;
  }
void GVSet(const string key, const double v) { GlobalVariableSet(g_gv + key, v); }
void GVDel(const string key)                 { GlobalVariableDel(g_gv + key); }

datetime MaxTime(const datetime a, const datetime b) { return (a > b) ? a : b; }

datetime DayStart(const datetime t)
  {
   MqlDateTime d;
   TimeToStruct(t, d);
   d.hour = 0; d.min = 0; d.sec = 0;
   return StructToTime(d);
  }
int MinuteOfDay(const datetime t) { MqlDateTime d; TimeToStruct(t, d); return d.hour * 60 + d.min; }
int DayOfWeekOf(const datetime t) { MqlDateTime d; TimeToStruct(t, d); return d.day_of_week; }

//--- "HH:MM" -> minutes of day, -1 if empty/invalid
int ParseHM(string s)
  {
   StringTrimLeft(s);
   StringTrimRight(s);
   if(s == "") return -1;
   string p[];
   if(StringSplit(s, ':', p) != 2) return -1;
   int h = (int)StringToInteger(p[0]);
   int m = (int)StringToInteger(p[1]);
   if(h < 0 || h > 24 || m < 0 || m > 59 || (h == 24 && m != 0)) return -1;
   return h * 60 + m;
  }

//--- Is minute m inside [start+buf, end-buf)? Handles windows that wrap midnight.
bool InWindow(const int m, const int start, const int end, const int buf)
  {
   if(start < 0 || end < 0) return false;
   int len = (end - start + 1440) % 1440;
   if(len == 0) len = 1440;
   int rel = (m - start + 1440) % 1440;
   return (rel >= buf && rel < len - buf);
  }

double NormalizePrice(double price)
  {
   double ts = SymbolInfoDouble(g_sym, SYMBOL_TRADE_TICK_SIZE);
   if(ts > 0) price = MathRound(price / ts) * ts;
   return NormalizeDouble(price, g_digits);
  }

double NormalizeLots(double lots)
  {
   double step = SymbolInfoDouble(g_sym, SYMBOL_VOLUME_STEP);
   double maxL = SymbolInfoDouble(g_sym, SYMBOL_VOLUME_MAX);
   if(step <= 0) step = 0.01;
   if(InpMaxLot > 0) maxL = MathMin(maxL, InpMaxLot);
   lots = MathFloor(lots / step + 1e-8) * step;               // always round DOWN (never exceed risk)
   if(lots > maxL) lots = MathFloor(maxL / step + 1e-8) * step;
   int vd = (int)MathMax(0, MathCeil(-MathLog10(step) - 1e-9));
   return NormalizeDouble(lots, vd);
  }

int SpreadPoints()
  {
   MqlTick tk;
   if(!SymbolInfoTick(g_sym, tk)) return (int)SymbolInfoInteger(g_sym, SYMBOL_SPREAD);
   return (int)MathRound((tk.ask - tk.bid) / g_point);
  }

double StopsLevelPrice()  { return (double)SymbolInfoInteger(g_sym, SYMBOL_TRADE_STOPS_LEVEL)  * g_point; }
double FreezeLevelPrice() { return (double)SymbolInfoInteger(g_sym, SYMBOL_TRADE_FREEZE_LEVEL) * g_point; }

bool SelectedIsOwn()
  {
   return (PositionGetString(POSITION_SYMBOL) == g_sym && PositionGetInteger(POSITION_MAGIC) == InpMagic);
  }

int CountOwnPositions()
  {
   int n = 0;
   for(int i = PositionsTotal() - 1; i >= 0; i--)
     {
      if(PositionGetTicket(i) == 0) continue;
      if(SelectedIsOwn()) n++;
     }
   return n;
  }

bool IsRetryable(const uint rc)
  {
   return (rc == TRADE_RETCODE_REQUOTE       || rc == TRADE_RETCODE_PRICE_CHANGED ||
           rc == TRADE_RETCODE_PRICE_OFF     || rc == TRADE_RETCODE_TIMEOUT       ||
           rc == TRADE_RETCODE_CONNECTION    || rc == TRADE_RETCODE_TOO_MANY_REQUESTS ||
           rc == TRADE_RETCODE_LOCKED);
  }

bool IsSuccess(const uint rc)
  {
   return (rc == TRADE_RETCODE_DONE || rc == TRADE_RETCODE_DONE_PARTIAL || rc == TRADE_RETCODE_PLACED);
  }

//+------------------------------------------------------------------+
//| Filling mode auto-detection (FOK -> IOC -> RETURN)               |
//+------------------------------------------------------------------+
ENUM_ORDER_TYPE_FILLING DetectFilling()
  {
   long fm = SymbolInfoInteger(g_sym, SYMBOL_FILLING_MODE);
   if((fm & SYMBOL_FILLING_FOK) == SYMBOL_FILLING_FOK) return ORDER_FILLING_FOK;
   if((fm & SYMBOL_FILLING_IOC) == SYMBOL_FILLING_IOC) return ORDER_FILLING_IOC;
   return ORDER_FILLING_RETURN;
  }

void RotateFilling()
  {
   if(g_filling == ORDER_FILLING_FOK)      g_filling = ORDER_FILLING_IOC;
   else if(g_filling == ORDER_FILLING_IOC) g_filling = ORDER_FILLING_RETURN;
   else                                    g_filling = ORDER_FILLING_FOK;
   trade.SetTypeFilling(g_filling);
   Log("Broker rejected filling mode - switching to " + EnumToString(g_filling));
  }

//+------------------------------------------------------------------+
//| Indicator access                                                 |
//+------------------------------------------------------------------+
bool GetBuf(const int handle, const int count, double &arr[])
  {
   ArraySetAsSeries(arr, true);
   return (CopyBuffer(handle, 0, 0, count, arr) == count);
  }

double CurrentATR()
  {
   double a[];
   if(!GetBuf(hATR, 2, a)) return g_lastATR;
   g_lastATR = a[1];
   return a[1];
  }

//+------------------------------------------------------------------+
//| SL / TP distance calculation                                     |
//+------------------------------------------------------------------+
double SLDistance(const double atr)
  {
   double d;
   if(InpSLMode == SL_MODE_ATR && atr > 0) d = atr * InpSLATRMult;
   else                                    d = InpSLFixedPoints * g_point;   // fixed, or ATR fallback
   return MathMax(d, InpMinSLPoints * g_point);
  }

double TPDistance(const double atr, const double slDist)
  {
   double d;
   if(InpTPMode == TP_MODE_ATR && atr > 0)  d = atr * InpTPATRMult;
   else if(InpTPMode == TP_MODE_RR)         d = slDist * InpTPRR;
   else if(InpTPMode == TP_MODE_FIXED)      d = InpTPFixedPoints * g_point;
   else                                     d = slDist * MathMax(InpMinRR, 1.0);
   if(InpMinRR > 0) d = MathMax(d, slDist * InpMinRR);
   return d;
  }

//--- Make sure SL/TP respect the broker's stop level and freeze level
void EnforceBrokerDistances(double &slDist, double &tpDist, const double spread)
  {
   double lvl  = MathMax(StopsLevelPrice(), FreezeLevelPrice());
   double minD = lvl + spread + 2 * g_point;
   if(slDist < minD)
     {
      LogV(StringFormat("SL distance %.0f pts below broker minimum - raised to %.0f pts",
                        slDist / g_point, minD / g_point));
      slDist = minD;
     }
   if(InpMinRR > 0 && tpDist < slDist * InpMinRR) tpDist = slDist * InpMinRR;
   if(tpDist < minD) tpDist = minD;
  }

//--- Distance for BE / trailing in ATR or point units
double MgmtDist(const double atrMult, const double pts, const double atr)
  {
   if(InpMgmtUnits == MGMT_ATR && atr > 0) return atrMult * atr;
   return pts * g_point;
  }

//+------------------------------------------------------------------+
//| Lot sizing                                                       |
//+------------------------------------------------------------------+
double LossPerLot(const int dir, const double price, const double sl)
  {
   ENUM_ORDER_TYPE ot = (dir > 0) ? ORDER_TYPE_BUY : ORDER_TYPE_SELL;
   double p = 0, loss = 0;
   if(OrderCalcProfit(ot, g_sym, 1.0, price, sl, p) && p < 0)
      loss = -p;
   else
     {
      double tv = SymbolInfoDouble(g_sym, SYMBOL_TRADE_TICK_VALUE_LOSS);
      if(tv <= 0) tv = SymbolInfoDouble(g_sym, SYMBOL_TRADE_TICK_VALUE);
      double ts = SymbolInfoDouble(g_sym, SYMBOL_TRADE_TICK_SIZE);
      if(tv > 0 && ts > 0) loss = MathAbs(price - sl) / ts * tv;
     }
   if(loss > 0) loss += InpCommissionPerLot;
   return loss;
  }

double ComputeLots(const int dir, const double price, const double sl)
  {
   double minL       = SymbolInfoDouble(g_sym, SYMBOL_VOLUME_MIN);
   double lossPerLot = LossPerLot(dir, price, sl);
   double riskMoney  = 0;
   double lots;

   if(InpLotMode == LOT_MODE_FIXED)
      lots = InpFixedLot;
   else
     {
      riskMoney = AccountInfoDouble(ACCOUNT_BALANCE) * InpRiskPercent / 100.0;
      if(lossPerLot <= 0) { Log("SKIP: cannot compute loss per lot for this symbol"); return 0; }
      lots = riskMoney / lossPerLot;
     }

   lots = NormalizeLots(lots);
   if(lots < minL)
     {
      if(InpLotMode == LOT_MODE_RISK && !InpAllowMinLotOverRisk)
        {
         Log(StringFormat("SKIP: min lot %.2f would risk %.2f > allowed %.2f (%.2f%%). Raise balance/risk or use a tighter SL.",
                          minL, minL * lossPerLot, riskMoney, InpRiskPercent));
         return 0;
        }
      lots = minL;
     }

   //--- free margin check
   ENUM_ORDER_TYPE ot = (dir > 0) ? ORDER_TYPE_BUY : ORDER_TYPE_SELL;
   double freeM = AccountInfoDouble(ACCOUNT_MARGIN_FREE) * InpMaxMarginUsePct / 100.0;
   double m = 0;
   if(!OrderCalcMargin(ot, g_sym, lots, price, m)) { Log("SKIP: OrderCalcMargin failed"); return 0; }
   if(m > freeM)
     {
      double before = lots;
      if(m > 0) lots = NormalizeLots(lots * freeM / m);
      if(lots < minL || !OrderCalcMargin(ot, g_sym, lots, price, m) || m > freeM)
        {
         Log(StringFormat("SKIP: insufficient free margin (need %.2f, allowed %.2f)", m, freeM));
         return 0;
        }
      Log(StringFormat("Lot reduced %.2f -> %.2f to respect free-margin limit", before, lots));
     }
   return lots;
  }

//+------------------------------------------------------------------+
//| Position modification (SL only ever moves toward profit)        |
//| newTP < 0 keeps the current TP.                                  |
//+------------------------------------------------------------------+
bool ModifyStops(const ulong ticket, double newSL, double newTP, const string why)
  {
   if(!PositionSelectByTicket(ticket)) return false;
   long   type  = PositionGetInteger(POSITION_TYPE);
   double curSL = PositionGetDouble(POSITION_SL);
   double curTP = PositionGetDouble(POSITION_TP);
   newSL = NormalizePrice(newSL);
   double tp = (newTP < 0) ? curTP : NormalizePrice(newTP);

   //--- NEVER widen an existing stop loss
   if(curSL > 0)
     {
      if(type == POSITION_TYPE_BUY  && newSL <= curSL + g_point * 0.5) return false;
      if(type == POSITION_TYPE_SELL && newSL >= curSL - g_point * 0.5) return false;
     }

   MqlTick tk;
   if(!SymbolInfoTick(g_sym, tk)) return false;
   double stops  = StopsLevelPrice();
   double freeze = FreezeLevelPrice();
   double minGap = (stops > 0) ? stops : g_point;

   //--- stop level validation (silent: conditions are re-checked next tick)
   if(type == POSITION_TYPE_BUY)
     {
      if(tk.bid - newSL < minGap) return false;
      if(newTP >= 0 && tp > 0 && tp - tk.bid < minGap) return false;
      if(freeze > 0)
        {
         if(curSL > 0 && tk.bid - curSL <= freeze) return false;
         if(curTP > 0 && curTP - tk.bid <= freeze) return false;
        }
     }
   else
     {
      if(newSL - tk.ask < minGap) return false;
      if(newTP >= 0 && tp > 0 && tk.ask - tp < minGap) return false;
      if(freeze > 0)
        {
         if(curSL > 0 && curSL - tk.ask <= freeze) return false;
         if(curTP > 0 && tk.ask - curTP <= freeze) return false;
        }
     }

   for(int a = 0; a <= InpMaxRetries; a++)
     {
      bool sent = trade.PositionModify(ticket, newSL, tp);
      uint rc = trade.ResultRetcode();
      if(sent && (IsSuccess(rc) || rc == TRADE_RETCODE_NO_CHANGES))
        {
         Log(StringFormat("SL %s on #%s: %s -> %s (TP %s)", why, (string)ticket,
                          DoubleToString(curSL, g_digits), DoubleToString(newSL, g_digits),
                          DoubleToString(tp, g_digits)));
         return true;
        }
      if(!IsRetryable(rc))
        {
         Log(StringFormat("SL %s on #%s FAILED: %u %s", why, (string)ticket, rc, trade.ResultRetcodeDescription()));
         return false;
        }
      Sleep(InpRetryDelayMs);
     }
   return false;
  }

//+------------------------------------------------------------------+
//| Close a position with retries                                    |
//+------------------------------------------------------------------+
bool ClosePosition(const ulong ticket, const string why)
  {
   for(int a = 0; a <= InpMaxRetries; a++)
     {
      if(!PositionSelectByTicket(ticket)) return true;   // already gone
      bool sent = trade.PositionClose(ticket, InpSlippagePoints);
      uint rc = trade.ResultRetcode();
      if(sent && IsSuccess(rc))
        {
         Log(StringFormat("CLOSE #%s (%s) at %s", (string)ticket, why, DoubleToString(trade.ResultPrice(), g_digits)));
         return true;
        }
      if(rc == TRADE_RETCODE_INVALID_FILL) { RotateFilling(); continue; }
      if(!IsRetryable(rc))
        {
         Log(StringFormat("CLOSE #%s (%s) FAILED: %u %s", (string)ticket, why, rc, trade.ResultRetcodeDescription()));
         return false;
        }
      Sleep(InpRetryDelayMs);
     }
   Log(StringFormat("CLOSE #%s (%s) FAILED after retries", (string)ticket, why));
   return false;
  }

void CloseAllOwn(const string why)
  {
   for(int i = PositionsTotal() - 1; i >= 0; i--)
     {
      ulong t = PositionGetTicket(i);
      if(t == 0 || !SelectedIsOwn()) continue;
      ClosePosition(t, why);
     }
  }

//+------------------------------------------------------------------+
//| Mandatory stop loss: attach SL to a position that has none.      |
//| If it cannot be attached, the position is closed.                |
//+------------------------------------------------------------------+
bool EnsureStopLoss(const ulong ticket, const double slDist, const double tpDist, const bool setTP)
  {
   if(!PositionSelectByTicket(ticket)) return false;
   if(PositionGetDouble(POSITION_SL) > 0) return true;

   long   type = PositionGetInteger(POSITION_TYPE);
   double open = PositionGetDouble(POSITION_PRICE_OPEN);
   double sl   = (type == POSITION_TYPE_BUY) ? open - slDist : open + slDist;
   double tp   = -1;
   if(setTP && PositionGetDouble(POSITION_TP) <= 0)
      tp = (type == POSITION_TYPE_BUY) ? open + tpDist : open - tpDist;

   MqlTick tk;
   SymbolInfoTick(g_sym, tk);
   double minGap = MathMax(StopsLevelPrice(), g_point);
   bool slValid  = (type == POSITION_TYPE_BUY) ? (tk.bid - sl >= minGap) : (sl - tk.ask >= minGap);
   if(!slValid)
     {
      Log(StringFormat("MANDATORY SL: price already at/through planned SL on #%s - closing to cap risk", (string)ticket));
      return ClosePosition(ticket, "SL could not be placed");
     }
   //--- if TP is not placeable right now, attach SL alone (TP is optional, SL is not)
   if(tp > 0)
     {
      bool tpValid = (type == POSITION_TYPE_BUY) ? (tp - tk.bid >= minGap) : (tk.ask - tp >= minGap);
      if(!tpValid) tp = -1;
     }

   for(int a = 0; a < 3; a++)
     {
      if(ModifyStops(ticket, sl, tp, "MANDATORY-ATTACH")) return true;
      Sleep(InpRetryDelayMs);
      if(!PositionSelectByTicket(ticket)) return false;
      if(PositionGetDouble(POSITION_SL) > 0) return true;
     }
   Log(StringFormat("MANDATORY SL: could not attach SL to #%s - CLOSING position", (string)ticket));
   return ClosePosition(ticket, "no SL possible");
  }

//+------------------------------------------------------------------+
//| Locate the position created by an order result                   |
//+------------------------------------------------------------------+
ulong FindNewPosition(const ulong deal)
  {
   if(deal > 0 && HistoryDealSelect(deal))
     {
      ulong pid = (ulong)HistoryDealGetInteger(deal, DEAL_POSITION_ID);
      if(pid > 0 && PositionSelectByTicket(pid)) return pid;
     }
   ulong best = 0;
   datetime bt = 0;
   for(int i = PositionsTotal() - 1; i >= 0; i--)
     {
      ulong t = PositionGetTicket(i);
      if(t == 0 || !SelectedIsOwn()) continue;
      datetime pt = (datetime)PositionGetInteger(POSITION_TIME);
      if(pt >= bt) { bt = pt; best = t; }
     }
   return best;
  }

//+------------------------------------------------------------------+
//| Open a trade - SL is always sent inside the order request        |
//+------------------------------------------------------------------+
bool OpenTrade(const int dir, const double atr, const datetime sigBar)
  {
   int invalidStops = 0;
   for(int attempt = 0; attempt <= InpMaxRetries; attempt++)
     {
      MqlTick tk;
      if(!SymbolInfoTick(g_sym, tk)) { Sleep(InpRetryDelayMs); continue; }

      double spread = tk.ask - tk.bid;
      double price  = (dir > 0) ? tk.ask : tk.bid;
      double slDist = SLDistance(atr);
      double tpDist = TPDistance(atr, slDist);
      EnforceBrokerDistances(slDist, tpDist, spread);
      if(invalidStops > 0)                       // broker said "invalid stops": add buffer, keep R:R
        {
         slDist += invalidStops * (10 * g_point + spread);
         tpDist  = MathMax(tpDist, slDist * MathMax(InpMinRR, 1.0));
        }

      double sl = NormalizePrice((dir > 0) ? price - slDist : price + slDist);
      double tp = NormalizePrice((dir > 0) ? price + tpDist : price - tpDist);

      double lots = ComputeLots(dir, price, sl);   // risk computed on the real SL
      if(lots <= 0) return false;

      //--- after repeated INVALID_STOPS: open naked and attach SL immediately (or close)
      bool   noStops = (invalidStops >= 2);
      double sSL = noStops ? 0 : sl;
      double sTP = noStops ? 0 : tp;

      bool sent = (dir > 0) ? trade.Buy(lots, g_sym, price, sSL, sTP, InpTradeComment)
                            : trade.Sell(lots, g_sym, price, sSL, sTP, InpTradeComment);
      uint rc = trade.ResultRetcode();

      if(sent && IsSuccess(rc))
        {
         double fill = (trade.ResultPrice() > 0) ? trade.ResultPrice() : price;
         g_lastEntryTime = TimeCurrent();
         g_lastSignalBar = sigBar;
         double riskMoney = lots * LossPerLot(dir, fill, sl);
         Log(StringFormat("ENTRY %s %.2f @ %s | SL %s (%.0f pts) | TP %s (%.0f pts) | risk %.2f %s | ATR %.0f pts | spread %.0f pts",
                          (dir > 0 ? "BUY" : "SELL"), lots, DoubleToString(fill, g_digits),
                          DoubleToString(sl, g_digits), slDist / g_point,
                          DoubleToString(tp, g_digits), tpDist / g_point,
                          riskMoney, AccountInfoString(ACCOUNT_CURRENCY), atr / g_point, spread / g_point));

         //--- verify the SL really is on the position
         ulong pos = FindNewPosition(trade.ResultDeal());
         if(pos > 0)
           {
            if(PositionSelectByTicket(pos) && PositionGetDouble(POSITION_SL) <= 0)
              {
               Log("WARNING: position opened WITHOUT SL - attaching now");
               EnsureStopLoss(pos, slDist, tpDist, true);
              }
           }
         else
            Log("WARNING: new position not located yet - safety net will verify SL on next tick");
         return true;
        }

      Log(StringFormat("Order attempt %d failed: %u %s", attempt + 1, rc, trade.ResultRetcodeDescription()));
      if(rc == TRADE_RETCODE_INVALID_STOPS) { invalidStops++; continue; }
      if(rc == TRADE_RETCODE_INVALID_FILL)  { RotateFilling(); continue; }
      if(!IsRetryable(rc)) return false;
      Sleep(InpRetryDelayMs);
     }
   Log("Entry abandoned after retries");
   return false;
  }

//+------------------------------------------------------------------+
//| Signal: returns 1 buy, -1 sell, 0 none. dataOK=false -> retry.   |
//+------------------------------------------------------------------+
int CheckSignal(double &atrOut, datetime &sigBar, bool &dataOK)
  {
   dataOK = false;
   int need = MathMax(MathMax(InpCrossLookback + 2, InpRSILookback + 1), 3) + 1;
   double f[], s[], r[], a[], t[];
   if(!GetBuf(hFast, need, f) || !GetBuf(hSlow, need, s) || !GetBuf(hRSI, need, r) ||
      !GetBuf(hATR, 2, a)     || !GetBuf(hTrend, 2, t))
      return 0;
   double trendClose = iClose(g_sym, InpTrendTF, 1);
   if(trendClose <= 0) return 0;
   dataOK = true;

   atrOut    = a[1];
   g_lastATR = a[1];
   double atrPts = a[1] / g_point;

   //--- 1. higher timeframe trend
   bool trendUp = (trendClose > t[1]);
   bool trendDn = (trendClose < t[1]);

   //--- 2. EMA cross within the last N closed bars, still aligned on bar 1
   int bullK = -1, bearK = -1;
   for(int k = 1; k <= InpCrossLookback; k++)
     {
      if(bullK < 0 && f[k] > s[k] && f[k + 1] <= s[k + 1]) bullK = k;
      if(bearK < 0 && f[k] < s[k] && f[k + 1] >= s[k + 1]) bearK = k;
     }

   //--- 3. RSI bounce: dipped to/below level recently, now back above and rising (mirror for sell)
   double rmin = 100, rmax = 0;
   for(int k = 1; k <= InpRSILookback; k++) { rmin = MathMin(rmin, r[k]); rmax = MathMax(rmax, r[k]); }
   bool rsiBuy  = (rmin <= InpRSIBuyLevel  && r[1] > InpRSIBuyLevel  && r[1] > r[2]);
   bool rsiSell = (rmax >= InpRSISellLevel && r[1] < InpRSISellLevel && r[1] < r[2]);

   int dir = 0;
   if(InpEntryMode == ENTRY_STANDARD)
     {
      if(trendUp && bullK > 0 && f[1] > s[1] && rsiBuy)       { dir = 1;  sigBar = iTime(g_sym, InpEntryTF, bullK); }
      else if(trendDn && bearK > 0 && f[1] < s[1] && rsiSell) { dir = -1; sigBar = iTime(g_sym, InpEntryTF, bearK); }
     }
   else
     {
      //--- High-frequency mode: EMA cross OR pullback to the fast EMA, relaxed RSI momentum window
      double o1 = iOpen(g_sym, InpEntryTF, 1), c1 = iClose(g_sym, InpEntryTF, 1);
      double h1 = iHigh(g_sym, InpEntryTF, 1), l1 = iLow(g_sym, InpEntryTF, 1);
      bool rsiOkB = !InpHFUseRSI || (r[1] >= InpHFRSIBuyMin && r[1] <= InpHFRSIBuyMax);
      bool rsiOkS = !InpHFUseRSI || (r[1] <= 100.0 - InpHFRSIBuyMin && r[1] >= 100.0 - InpHFRSIBuyMax);
      // pullback: trend-aligned EMAs, bar 1 tagged the fast EMA and closed back beyond it in trend direction
      bool pbBuy  = InpHFUsePullback && f[1] > s[1] && l1 <= f[1] && c1 > f[1] && c1 > o1;
      bool pbSell = InpHFUsePullback && f[1] < s[1] && h1 >= f[1] && c1 < f[1] && c1 < o1;
      bool xBuy   = (bullK > 0 && f[1] > s[1]);
      bool xSell  = (bearK > 0 && f[1] < s[1]);
      if(trendUp && (xBuy || pbBuy) && rsiOkB)
        { dir = 1;  sigBar = pbBuy ? iTime(g_sym, InpEntryTF, 1) : iTime(g_sym, InpEntryTF, bullK); }
      else if(trendDn && (xSell || pbSell) && rsiOkS)
        { dir = -1; sigBar = pbSell ? iTime(g_sym, InpEntryTF, 1) : iTime(g_sym, InpEntryTF, bearK); }
     }
   if(dir == 0) return 0;

   string side = (dir > 0) ? "BUY" : "SELL";
   if(sigBar == g_lastSignalBar) { LogV(side + " signal ignored: this cross was already traded"); return 0; }

   //--- 4. volatility window
   if(InpMinATRPoints > 0 && atrPts < InpMinATRPoints)
     { LogV(StringFormat("%s signal skipped: ATR %.0f < min %.0f pts", side, atrPts, InpMinATRPoints)); return 0; }
   if(InpMaxATRPoints > 0 && atrPts > InpMaxATRPoints)
     { LogV(StringFormat("%s signal skipped: ATR %.0f > max %.0f pts", side, atrPts, InpMaxATRPoints)); return 0; }

   //--- 5. spread
   int sp = SpreadPoints();
   if(InpMaxSpreadPoints > 0 && sp > InpMaxSpreadPoints)
     { LogV(StringFormat("%s signal skipped: spread %d > max %d pts", side, sp, InpMaxSpreadPoints)); return 0; }

   return dir;
  }

//--- Extra positions: same direction only, existing ones protected at BE+ (no averaging down / hedging)
bool CanAddPosition(const int dir)
  {
   for(int i = PositionsTotal() - 1; i >= 0; i--)
     {
      if(PositionGetTicket(i) == 0 || !SelectedIsOwn()) continue;
      long   type = PositionGetInteger(POSITION_TYPE);
      double open = PositionGetDouble(POSITION_PRICE_OPEN);
      double sl   = PositionGetDouble(POSITION_SL);
      if((dir > 0 && type != POSITION_TYPE_BUY) || (dir < 0 && type != POSITION_TYPE_SELL))
        { LogV("Signal ignored: opposite position open (no hedging)"); return false; }
      if(InpRequireBEForAdd)
        {
         bool protectedBE = (type == POSITION_TYPE_BUY) ? (sl >= open) : (sl > 0 && sl <= open);
         if(!protectedBE) { LogV("Signal ignored: existing position not yet at break-even (no averaging down)"); return false; }
        }
     }
   return true;
  }

//+------------------------------------------------------------------+
//| Trade management - runs on every tick                            |
//+------------------------------------------------------------------+
void ManagePositions()
  {
   double   atr = CurrentATR();
   datetime now = TimeCurrent();
   bool fridayClose = (InpFridayCloseAll && g_fridayClose >= 0 &&
                       DayOfWeekOf(now) == 5 && MinuteOfDay(now) >= g_fridayClose);

   for(int i = PositionsTotal() - 1; i >= 0; i--)
     {
      ulong ticket = PositionGetTicket(i);
      if(ticket == 0 || !SelectedIsOwn()) continue;

      long     type   = PositionGetInteger(POSITION_TYPE);
      double   open   = PositionGetDouble(POSITION_PRICE_OPEN);
      double   sl     = PositionGetDouble(POSITION_SL);
      double   tp     = PositionGetDouble(POSITION_TP);
      datetime opened = (datetime)PositionGetInteger(POSITION_TIME);

      //--- 1. safety net: every position MUST have a stop loss
      if(sl <= 0)
        {
         MqlTick tk0;
         SymbolInfoTick(g_sym, tk0);
         double sd = SLDistance(atr);
         double td = TPDistance(atr, sd);
         EnforceBrokerDistances(sd, td, tk0.ask - tk0.bid);
         Log(StringFormat("SAFETY NET: #%s has no SL - attaching", (string)ticket));
         EnsureStopLoss(ticket, sd, td, tp <= 0);
         continue;
        }

      //--- 2. Friday close
      if(fridayClose) { ClosePosition(ticket, "Friday close"); continue; }

      //--- 3. time exit
      if(InpMaxTradeMinutes > 0 && now - opened >= (datetime)InpMaxTradeMinutes * 60)
        { ClosePosition(ticket, StringFormat("time exit %d min", InpMaxTradeMinutes)); continue; }

      MqlTick tk;
      if(!SymbolInfoTick(g_sym, tk)) continue;
      double profitDist = (type == POSITION_TYPE_BUY) ? tk.bid - open : open - tk.ask;

      //--- 4. break-even
      if(InpUseBreakEven)
        {
         double trig = MgmtDist(InpBETriggerATR, InpBETriggerPts, atr);
         double off  = MgmtDist(InpBEOffsetATR,  InpBEOffsetPts,  atr);
         if(profitDist >= trig)
           {
            double beSL = (type == POSITION_TYPE_BUY) ? open + off : open - off;
            bool need   = (type == POSITION_TYPE_BUY) ? (sl < beSL - g_point * 0.5) : (sl > beSL + g_point * 0.5);
            if(need && ModifyStops(ticket, beSL, -1, "BREAK-EVEN")) continue;
           }
        }

      //--- 5. trailing stop
      if(InpUseTrailing)
        {
         double start = MgmtDist(InpTrailStartATR, InpTrailStartPts, atr);
         double dist  = MgmtDist(InpTrailDistATR,  InpTrailDistPts,  atr);
         double step  = MgmtDist(InpTrailStepATR,  InpTrailStepPts,  atr);
         if(profitDist >= start)
           {
            double nsl  = (type == POSITION_TYPE_BUY) ? tk.bid - dist : tk.ask + dist;
            bool better = (type == POSITION_TYPE_BUY) ? (nsl >= sl + step) : (nsl <= sl - step);
            if(better) ModifyStops(ticket, nsl, -1, "TRAILING");
           }
        }
     }
  }

//+------------------------------------------------------------------+
//| Session / calendar filters                                       |
//+------------------------------------------------------------------+
void ParseNews()
  {
   ArrayResize(g_newsDate, 0);
   ArrayResize(g_newsFrom, 0);
   ArrayResize(g_newsTo, 0);
   string items[];
   int n = StringSplit(InpNewsBlocks, ';', items);
   for(int i = 0; i < n; i++)
     {
      string it = items[i];
      StringTrimLeft(it);
      StringTrimRight(it);
      if(it == "") continue;
      datetime d = 0;
      string range = it;
      int sp = StringFind(it, " ");
      if(sp > 0)
        {
         d = StringToTime(StringSubstr(it, 0, sp));
         range = StringSubstr(it, sp + 1);
        }
      string r[];
      if(StringSplit(range, '-', r) != 2) { Log("Invalid news window ignored: " + it); continue; }
      int a = ParseHM(r[0]), b = ParseHM(r[1]);
      if(a < 0 || b < 0) { Log("Invalid news window ignored: " + it); continue; }
      int k = ArraySize(g_newsFrom);
      ArrayResize(g_newsDate, k + 1);
      ArrayResize(g_newsFrom, k + 1);
      ArrayResize(g_newsTo,   k + 1);
      g_newsDate[k] = (d > 0) ? DayStart(d) : 0;
      g_newsFrom[k] = a;
      g_newsTo[k]   = b;
     }
  }

bool InNewsBlock(const datetime now)
  {
   datetime today = DayStart(now);
   int m = MinuteOfDay(now);
   for(int i = 0; i < ArraySize(g_newsFrom); i++)
     {
      if(g_newsDate[i] != 0 && g_newsDate[i] != today) continue;
      if(InWindow(m, g_newsFrom[i], g_newsTo[i], 0)) return true;
     }
   return false;
  }

string SessionBlockReason()
  {
   datetime now = TimeCurrent();
   int dow = DayOfWeekOf(now);
   int m   = MinuteOfDay(now);
   if(!InpAllowWeekend && (dow == 0 || dow == 6)) return "Weekend";
   if(dow == 5 && g_fridayStop >= 0 && m >= g_fridayStop) return "Friday cutoff";
   if(InpUseSessions)
     {
      bool in1 = InWindow(m, g_s1Start, g_s1End, InpSessionBufferMin);
      bool in2 = InWindow(m, g_s2Start, g_s2End, InpSessionBufferMin);
      if(!in1 && !in2) return "Outside session";
     }
   if(InpUseNewsBlocks && InNewsBlock(now)) return "News block";
   return "";
  }

//+------------------------------------------------------------------+
//| Why are new entries blocked? lvl: 0 active, 1 paused, 2 stopped  |
//+------------------------------------------------------------------+
string BlockReason(int &lvl)
  {
   lvl = 2;
   if(g_killSwitch) return "Equity kill switch";
   lvl = 1;
   if(!TerminalInfoInteger(TERMINAL_TRADE_ALLOWED) || !MQLInfoInteger(MQL_TRADE_ALLOWED)) return "AutoTrading off";
   if(g_dailyLossLatch   == g_currentDay) return "Daily loss limit (next day)";
   if(g_dailyTargetLatch == g_currentDay) return "Daily target hit (next day)";
   if(InpMaxTradesPerDay > 0 && g_tradesToday >= InpMaxTradesPerDay) return "Max trades/day (next day)";
   datetime now = TimeCurrent();
   if(now < g_pauseUntil) return "Loss streak, until " + TimeToString(g_pauseUntil, TIME_MINUTES);
   string s = SessionBlockReason();
   if(s != "") return s;
   if(InpMinSecondsBetweenTrades > 0)
     {
      datetime last = MaxTime(g_lastEntryTime, g_lastExitTime);
      long left = (long)InpMinSecondsBetweenTrades - (long)(now - last);
      if(last > 0 && left > 0) return "Cooldown " + IntegerToString(left) + "s";
     }
   lvl = 0;
   return "";
  }

//+------------------------------------------------------------------+
//| Statistics rebuilt from history (also restores after restart)   |
//+------------------------------------------------------------------+
void RecalcStats()
  {
   datetime now  = TimeCurrent();
   datetime from = now - (datetime)InpStatsDays * 86400;
   if(g_currentDay > 0 && g_currentDay < from) from = g_currentDay;
   if(!HistorySelect(from, now + 86400)) return;

   //--- identifiers of our still-open positions
   long openIds[];
   int  nOpen = 0;
   for(int i = PositionsTotal() - 1; i >= 0; i--)
     {
      if(PositionGetTicket(i) == 0 || !SelectedIsOwn()) continue;
      ArrayResize(openIds, nOpen + 1);
      openIds[nOpen++] = PositionGetInteger(POSITION_IDENTIFIER);
     }

   long     ids[];
   double   net[];
   datetime ct[];
   int      order[];
   int nPos = 0, nOrd = 0, trades = 0;
   double realized = 0;
   datetime lastIn = 0, lastOut = 0;

   int total = HistoryDealsTotal();
   for(int i = 0; i < total; i++)
     {
      ulong d = HistoryDealGetTicket(i);
      if(d == 0) continue;
      if(HistoryDealGetString(d, DEAL_SYMBOL) != g_sym) continue;
      if(HistoryDealGetInteger(d, DEAL_MAGIC) != InpMagic) continue;

      long     entry = HistoryDealGetInteger(d, DEAL_ENTRY);
      datetime t     = (datetime)HistoryDealGetInteger(d, DEAL_TIME);
      double   dn    = HistoryDealGetDouble(d, DEAL_PROFIT) + HistoryDealGetDouble(d, DEAL_COMMISSION) +
                       HistoryDealGetDouble(d, DEAL_SWAP)   + HistoryDealGetDouble(d, DEAL_FEE);
      if(t >= g_currentDay) realized += dn;

      long pid = HistoryDealGetInteger(d, DEAL_POSITION_ID);
      int idx = -1;
      for(int j = nPos - 1; j >= 0; j--) if(ids[j] == pid) { idx = j; break; }
      if(idx < 0)
        {
         idx = nPos++;
         ArrayResize(ids, nPos, 64);
         ArrayResize(net, nPos, 64);
         ArrayResize(ct,  nPos, 64);
         ids[idx] = pid; net[idx] = 0; ct[idx] = 0;
        }
      net[idx] += dn;

      if(entry == DEAL_ENTRY_IN)
        {
         if(t >= g_currentDay) trades++;
         lastIn = MaxTime(lastIn, t);
        }
      else if(entry == DEAL_ENTRY_OUT || entry == DEAL_ENTRY_OUT_BY || entry == DEAL_ENTRY_INOUT)
        {
         if(ct[idx] == 0) { ArrayResize(order, nOrd + 1, 64); order[nOrd++] = idx; }
         ct[idx] = t;
         lastOut = MaxTime(lastOut, t);
        }
     }

   int wins = 0, closed = 0, streak = 0;
   bool streakDone = false;
   for(int j = nOrd - 1; j >= 0; j--)
     {
      int idx = order[j];
      bool stillOpen = false;
      for(int k = 0; k < nOpen; k++) if(openIds[k] == ids[idx]) { stillOpen = true; break; }
      if(stillOpen) continue;                       // partially closed - not a finished trade
      closed++;
      if(net[idx] > 0) wins++;
      if(!streakDone)
        {
         if(ct[idx] <= g_lossResetTime || net[idx] >= 0) streakDone = true;
         else streak++;
        }
     }

   g_tradesToday   = trades;
   g_realizedToday = realized;
   g_closedTrades  = closed;
   g_wins          = wins;
   g_consecLosses  = streak;
   g_lastEntryTime = MaxTime(g_lastEntryTime, lastIn);
   g_lastExitTime  = MaxTime(g_lastExitTime,  lastOut);
  }

void CheckConsecutiveLosses()
  {
   if(InpMaxConsecLosses <= 0 || g_consecLosses < InpMaxConsecLosses) return;
   datetime base   = (g_lastExitTime > 0) ? g_lastExitTime : TimeCurrent();
   g_pauseUntil    = base + (datetime)InpConsecPauseMin * 60;
   g_lossResetTime = base;                 // streak restarts counting after this loss
   GVSet("pauseUntil", (double)g_pauseUntil);
   GVSet("lossReset",  (double)g_lossResetTime);
   Log(StringFormat("RISK PAUSE: %d consecutive losses - no new trades until %s, then auto-resume",
                    g_consecLosses, TimeToString(g_pauseUntil, TIME_DATE | TIME_MINUTES)));
   g_consecLosses = 0;
  }

//+------------------------------------------------------------------+
//| Daily rollover and equity-based guards                           |
//+------------------------------------------------------------------+
void UpdateDay()
  {
   datetime today = DayStart(TimeCurrent());
   if(today == g_currentDay) return;
   g_currentDay     = today;
   g_dayStartEquity = AccountInfoDouble(ACCOUNT_EQUITY);
   GVSet("day",   (double)today);
   GVSet("dayEq", g_dayStartEquity);
   RecalcStats();
   Log(StringFormat("NEW TRADING DAY %s - day-start equity %.2f, daily limits reset",
                    TimeToString(today, TIME_DATE), g_dayStartEquity));
  }

void CheckEquityGuards()
  {
   double eq = AccountInfoDouble(ACCOUNT_EQUITY);
   if(eq <= 0) return;

   if(eq > g_peakEquity) { g_peakEquity = eq; GVSet("peak", eq); }

   //--- equity kill switch (latched until manual restart)
   if(InpEquityKillPct > 0 && !g_killSwitch && eq <= g_peakEquity * (1.0 - InpEquityKillPct / 100.0))
     {
      g_killSwitch = true;
      GVSet("kill", 1);
      Log(StringFormat("!!! EQUITY KILL SWITCH: equity %.2f is %.2f%% below peak %.2f - closing all EA trades and STOPPING. "
                       "Remove & re-attach the EA (or set InpResetKillSwitch=true) to restart.",
                       eq, (1.0 - eq / g_peakEquity) * 100.0, g_peakEquity));
     }
   if(g_killSwitch && CountOwnPositions() > 0) CloseAllOwn("equity kill switch");

   //--- daily max loss (latched for the rest of the day)
   if(InpDailyMaxLossPct > 0 && g_dayStartEquity > 0 && g_dailyLossLatch != g_currentDay &&
      eq <= g_dayStartEquity * (1.0 - InpDailyMaxLossPct / 100.0))
     {
      g_dailyLossLatch = g_currentDay;
      GVSet("dLoss", (double)g_currentDay);
      Log(StringFormat("RISK PAUSE: daily loss limit %.1f%% hit (equity %.2f vs day start %.2f) - no new trades until next day",
                       InpDailyMaxLossPct, eq, g_dayStartEquity));
      if(InpCloseOnDailyLoss) CloseAllOwn("daily loss limit");
     }

   //--- daily profit target
   if(InpDailyProfitTargetPct > 0 && g_dayStartEquity > 0 && g_dailyTargetLatch != g_currentDay &&
      eq >= g_dayStartEquity * (1.0 + InpDailyProfitTargetPct / 100.0))
     {
      g_dailyTargetLatch = g_currentDay;
      GVSet("dTgt", (double)g_currentDay);
      Log(StringFormat("DAILY TARGET %.1f%% reached (equity %.2f) - no new trades until next day",
                       InpDailyProfitTargetPct, eq));
     }
  }

//+------------------------------------------------------------------+
//| Restore persisted state after a restart                          |
//+------------------------------------------------------------------+
void RestoreState()
  {
   datetime today = DayStart(TimeCurrent());
   double   eq    = AccountInfoDouble(ACCOUNT_EQUITY);

   g_peakEquity       = GVGet("peak", 0);
   if(g_peakEquity <= 0) g_peakEquity = eq;
   g_killSwitch       = (GVGet("kill", 0) > 0.5);
   g_pauseUntil       = (datetime)GVGet("pauseUntil", 0);
   g_lossResetTime    = (datetime)GVGet("lossReset", 0);
   g_dailyLossLatch   = (datetime)GVGet("dLoss", 0);
   g_dailyTargetLatch = (datetime)GVGet("dTgt", 0);

   datetime savedDay = (datetime)GVGet("day", 0);
   g_currentDay = today;
   RecalcStats();

   if(savedDay == today && GVGet("dayEq", 0) > 0)
      g_dayStartEquity = GVGet("dayEq", 0);
   else
     {
      //--- first start today: balance before today's closed trades
      g_dayStartEquity = AccountInfoDouble(ACCOUNT_BALANCE) - g_realizedToday;
      GVSet("day",   (double)today);
      GVSet("dayEq", g_dayStartEquity);
     }
   GVSet("peak", g_peakEquity);
  }

//+------------------------------------------------------------------+
//| Dashboard                                                        |
//+------------------------------------------------------------------+
void DashLine(const int i, const string text, const color c)
  {
   string n = g_obj + IntegerToString(i);
   int lineH = (int)MathRound(InpDashFontSize * 1.9);
   if(ObjectFind(0, n) < 0)
     {
      ObjectCreate(0, n, OBJ_LABEL, 0, 0, 0);
      ObjectSetInteger(0, n, OBJPROP_CORNER, CORNER_LEFT_UPPER);
      ObjectSetInteger(0, n, OBJPROP_XDISTANCE, InpDashX + 8);
      ObjectSetInteger(0, n, OBJPROP_YDISTANCE, InpDashY + 6 + i * lineH);
      ObjectSetString(0, n, OBJPROP_FONT, "Consolas");
      ObjectSetInteger(0, n, OBJPROP_FONTSIZE, InpDashFontSize);
      ObjectSetInteger(0, n, OBJPROP_SELECTABLE, false);
      ObjectSetInteger(0, n, OBJPROP_HIDDEN, true);
      ObjectSetInteger(0, n, OBJPROP_BACK, false);
     }
   ObjectSetString(0, n, OBJPROP_TEXT, StringSubstr(text, 0, 62));   // OBJ_LABEL limit is 63 chars
   ObjectSetInteger(0, n, OBJPROP_COLOR, c);
  }

void UpdateDashboard()
  {
   if(!g_showDash) return;
   string bg = g_obj + "bg";
   int lineH = (int)MathRound(InpDashFontSize * 1.9);
   if(ObjectFind(0, bg) < 0)
     {
      ObjectCreate(0, bg, OBJ_RECTANGLE_LABEL, 0, 0, 0);
      ObjectSetInteger(0, bg, OBJPROP_CORNER, CORNER_LEFT_UPPER);
      ObjectSetInteger(0, bg, OBJPROP_XDISTANCE, InpDashX);
      ObjectSetInteger(0, bg, OBJPROP_YDISTANCE, InpDashY);
      ObjectSetInteger(0, bg, OBJPROP_XSIZE, (int)(InpDashFontSize * 40));
      ObjectSetInteger(0, bg, OBJPROP_YSIZE, DASH_LINES * lineH + 12);
      ObjectSetInteger(0, bg, OBJPROP_BGCOLOR, InpDashBg);
      ObjectSetInteger(0, bg, OBJPROP_BORDER_TYPE, BORDER_FLAT);
      ObjectSetInteger(0, bg, OBJPROP_COLOR, clrDimGray);
      ObjectSetInteger(0, bg, OBJPROP_SELECTABLE, false);
      ObjectSetInteger(0, bg, OBJPROP_HIDDEN, true);
      ObjectSetInteger(0, bg, OBJPROP_BACK, false);
     }

   double bal = AccountInfoDouble(ACCOUNT_BALANCE);
   double eq  = AccountInfoDouble(ACCOUNT_EQUITY);
   double dayPL = eq - g_dayStartEquity;
   double dayPct = (g_dayStartEquity > 0) ? dayPL / g_dayStartEquity * 100.0 : 0;
   int openN = CountOwnPositions();
   int sp = SpreadPoints();
   double atrPts = g_lastATR / g_point;

   int lvl;
   string reason = BlockReason(lvl);
   string status;
   color  sc;
   if(lvl == 2)      { status = "STOPPED - " + reason; sc = clrRed; }
   else if(lvl == 1) { status = "PAUSED - "  + reason; sc = clrOrange; }
   else
     {
      sc = clrLime;
      status = (openN > 0) ? StringFormat("ACTIVE - managing %d trade(s)", openN) : "ACTIVE - scanning";
     }

   string ccy = AccountInfoString(ACCOUNT_CURRENCY);
   double wr = (g_closedTrades > 0) ? 100.0 * g_wins / g_closedTrades : 0;

   DashLine(0,  StringFormat("Continuous Scalper  %s %s  %s", g_sym, StringSubstr(EnumToString(InpEntryTF), 7),
                             (InpEntryMode == ENTRY_HIGH_FREQ ? "[HF]" : "[STD]")), clrGold);
   DashLine(1,  status, sc);
   DashLine(2,  StringFormat("Balance : %.2f %s", bal, ccy), InpDashText);
   DashLine(3,  StringFormat("Equity  : %.2f %s", eq, ccy), InpDashText);
   DashLine(4,  StringFormat("Today   : %+.2f (%+.2f%%)  closed %+.2f", dayPL, dayPct, g_realizedToday),
            (dayPL >= 0) ? clrLime : clrTomato);
   DashLine(5,  StringFormat("Trades today : %d / %s", g_tradesToday,
                             (InpMaxTradesPerDay > 0 ? IntegerToString(InpMaxTradesPerDay) : "inf")), InpDashText);
   DashLine(6,  StringFormat("Win rate %dd : %.1f%% (%d/%d)", InpStatsDays, wr, g_wins, g_closedTrades), InpDashText);
   DashLine(7,  StringFormat("Consec. losses : %d / %d", g_consecLosses, InpMaxConsecLosses),
            (InpMaxConsecLosses > 0 && g_consecLosses >= InpMaxConsecLosses - 1) ? clrOrange : InpDashText);
   DashLine(8,  StringFormat("Spread : %d pts (max %d)", sp, InpMaxSpreadPoints),
            (InpMaxSpreadPoints > 0 && sp > InpMaxSpreadPoints) ? clrTomato : InpDashText);
   DashLine(9,  StringFormat("ATR    : %.0f pts (%.0f-%.0f)", atrPts, InpMinATRPoints, InpMaxATRPoints), InpDashText);
   DashLine(10, StringFormat("Open   : %d / %d   Risk %.2f%%", openN, g_maxOpen,
                             (InpLotMode == LOT_MODE_RISK ? InpRiskPercent : 0.0)), InpDashText);
   DashLine(11, StringFormat("DayLoss -%.1f%% | Kill -%.0f%% of peak %.2f", InpDailyMaxLossPct, InpEquityKillPct, g_peakEquity),
            clrSilver);
   ChartRedraw(0);
  }

//+------------------------------------------------------------------+
//| Expert initialization                                            |
//+------------------------------------------------------------------+
int OnInit()
  {
   g_sym    = _Symbol;
   g_point  = SymbolInfoDouble(g_sym, SYMBOL_POINT);
   g_digits = (int)SymbolInfoInteger(g_sym, SYMBOL_DIGITS);
   if(g_point <= 0) { Print("Invalid symbol point"); return INIT_FAILED; }

   //--- input validation
   if(InpFastEMA <= 0 || InpSlowEMA <= InpFastEMA || InpTrendEMA <= 0 || InpRSIPeriod <= 0 || InpATRPeriod <= 0)
     { Log("Invalid indicator periods (need Fast < Slow, all > 0)"); return INIT_PARAMETERS_INCORRECT; }
   if(InpCrossLookback < 1 || InpRSILookback < 2)
     { Log("CrossLookback must be >= 1 and RSILookback >= 2"); return INIT_PARAMETERS_INCORRECT; }
   if(InpLotMode == LOT_MODE_RISK && (InpRiskPercent <= 0 || InpRiskPercent > 5))
     { Log("RiskPercent must be in (0, 5]"); return INIT_PARAMETERS_INCORRECT; }
   if(InpLotMode == LOT_MODE_FIXED && InpFixedLot <= 0)
     { Log("FixedLot must be > 0"); return INIT_PARAMETERS_INCORRECT; }
   if(InpSLFixedPoints <= 0 || (InpSLMode == SL_MODE_ATR && InpSLATRMult <= 0))
     { Log("Stop loss settings must be > 0 - a stop loss is mandatory"); return INIT_PARAMETERS_INCORRECT; }
   if(InpMaxOpenTrades < 1)
     { Log("MaxOpenTrades must be >= 1"); return INIT_PARAMETERS_INCORRECT; }
   if(PeriodSeconds(InpTrendTF) < PeriodSeconds(InpEntryTF))
      Log("WARNING: trend timeframe is lower than entry timeframe");

   if(SymbolInfoInteger(g_sym, SYMBOL_TRADE_MODE) == SYMBOL_TRADE_MODE_DISABLED)
     { Log("Trading is disabled for this symbol"); return INIT_FAILED; }

   bool hedging = (AccountInfoInteger(ACCOUNT_MARGIN_MODE) == ACCOUNT_MARGIN_MODE_RETAIL_HEDGING);
   g_maxOpen = hedging ? InpMaxOpenTrades : 1;
   if(!hedging && InpMaxOpenTrades > 1) Log("Netting account: MaxOpenTrades forced to 1");

   //--- indicators
   hFast  = iMA(g_sym, InpEntryTF, InpFastEMA,  0, MODE_EMA, PRICE_CLOSE);
   hSlow  = iMA(g_sym, InpEntryTF, InpSlowEMA,  0, MODE_EMA, PRICE_CLOSE);
   hTrend = iMA(g_sym, InpTrendTF, InpTrendEMA, 0, MODE_EMA, PRICE_CLOSE);
   hRSI   = iRSI(g_sym, InpEntryTF, InpRSIPeriod, PRICE_CLOSE);
   hATR   = iATR(g_sym, InpEntryTF, InpATRPeriod);
   if(hFast == INVALID_HANDLE || hSlow == INVALID_HANDLE || hTrend == INVALID_HANDLE ||
      hRSI == INVALID_HANDLE || hATR == INVALID_HANDLE)
     { Log("Failed to create indicator handles"); return INIT_FAILED; }

   //--- sessions & calendar
   g_s1Start = ParseHM(InpS1Start); g_s1End = ParseHM(InpS1End);
   g_s2Start = ParseHM(InpS2Start); g_s2End = ParseHM(InpS2End);
   if(InpUseSessions && (g_s1Start < 0 || g_s1End < 0) && (g_s2Start < 0 || g_s2End < 0))
     { Log("UseSessions is on but no valid session times given (HH:MM)"); return INIT_PARAMETERS_INCORRECT; }
   g_fridayStop  = ParseHM(InpFridayStop);
   g_fridayClose = ParseHM(InpFridayCloseTime);
   ParseNews();

   //--- execution
   g_filling = DetectFilling();
   trade.SetExpertMagicNumber((ulong)InpMagic);
   trade.SetDeviationInPoints(InpSlippagePoints);
   trade.SetTypeFilling(g_filling);
   trade.SetMarginMode();
   trade.SetAsyncMode(false);
   trade.LogLevel(LOG_LEVEL_ERRORS);

   //--- persisted state
   g_gv = "CSC_" + IntegerToString(InpMagic) + "_" + g_sym + "_";
   if(MQLInfoInteger(MQL_TESTER)) GlobalVariablesDeleteAll(g_gv);   // every backtest starts clean
   RestoreState();
   if(InpResetKillSwitch && g_killSwitch)
     {
      g_killSwitch = false;
      g_peakEquity = AccountInfoDouble(ACCOUNT_EQUITY);
      GVSet("kill", 0);
      GVSet("peak", g_peakEquity);
      Log("Kill switch RESET by input - set InpResetKillSwitch back to false");
     }
   CheckConsecutiveLosses();

   //--- rediscover open positions (terminal restart)
   int n = 0;
   for(int i = PositionsTotal() - 1; i >= 0; i--)
     {
      ulong t = PositionGetTicket(i);
      if(t == 0 || !SelectedIsOwn()) continue;
      n++;
      Log(StringFormat("Rediscovered position #%s %s %.2f @ %s SL %s TP %s", (string)t,
                       (PositionGetInteger(POSITION_TYPE) == POSITION_TYPE_BUY ? "BUY" : "SELL"),
                       PositionGetDouble(POSITION_VOLUME),
                       DoubleToString(PositionGetDouble(POSITION_PRICE_OPEN), g_digits),
                       DoubleToString(PositionGetDouble(POSITION_SL), g_digits),
                       DoubleToString(PositionGetDouble(POSITION_TP), g_digits)));
     }

   g_lastBarTime = iTime(g_sym, InpEntryTF, 0);    // first entry evaluated on the next new bar
   g_showDash = InpShowDashboard && (!MQLInfoInteger(MQL_TESTER) || MQLInfoInteger(MQL_VISUAL_MODE));
   EventSetTimer(1);

   Log(StringFormat("Started | %s | point %s digits %d | stops lvl %d freeze lvl %d | filling %s | contract %.2f | "
                    "positions %d | day-start eq %.2f | peak %.2f | trades today %d | kill %s",
                    (hedging ? "hedging" : "netting"), DoubleToString(g_point, g_digits), g_digits,
                    (int)SymbolInfoInteger(g_sym, SYMBOL_TRADE_STOPS_LEVEL),
                    (int)SymbolInfoInteger(g_sym, SYMBOL_TRADE_FREEZE_LEVEL),
                    EnumToString(g_filling), SymbolInfoDouble(g_sym, SYMBOL_TRADE_CONTRACT_SIZE),
                    n, g_dayStartEquity, g_peakEquity, g_tradesToday, (g_killSwitch ? "TRIPPED" : "ok")));
   CurrentATR();
   UpdateDashboard();
   return INIT_SUCCEEDED;
  }

//+------------------------------------------------------------------+
//| Expert deinitialization                                          |
//+------------------------------------------------------------------+
void OnDeinit(const int reason)
  {
   EventKillTimer();
   if(hFast  != INVALID_HANDLE) IndicatorRelease(hFast);
   if(hSlow  != INVALID_HANDLE) IndicatorRelease(hSlow);
   if(hTrend != INVALID_HANDLE) IndicatorRelease(hTrend);
   if(hRSI   != INVALID_HANDLE) IndicatorRelease(hRSI);
   if(hATR   != INVALID_HANDLE) IndicatorRelease(hATR);
   ObjectsDeleteAll(0, g_obj);
   ChartRedraw(0);

   //--- removing the EA from the chart = manual restart: clear kill switch & peak
   if(reason == REASON_REMOVE)
     {
      GVDel("kill");
      GVDel("peak");
      Log("EA removed - kill switch and equity peak cleared for next manual start");
     }
  }

//+------------------------------------------------------------------+
//| Tick: risk guards + management every tick, entries on new bar    |
//+------------------------------------------------------------------+
void OnTick()
  {
   UpdateDay();
   CheckEquityGuards();
   ManagePositions();

   datetime bar = iTime(g_sym, InpEntryTF, 0);
   if(bar == 0 || bar == g_lastBarTime) return;

   //--- new bar on the entry timeframe
   int lvl;
   string reason = BlockReason(lvl);
   if(lvl > 0) { g_lastBarTime = bar; return; }

   int openN = CountOwnPositions();
   if(openN >= g_maxOpen) { g_lastBarTime = bar; return; }

   double atr = 0;
   datetime sigBar = 0;
   bool dataOK = false;
   int dir = CheckSignal(atr, sigBar, dataOK);
   if(!dataOK) return;               // indicator data not ready - retry on next tick
   g_lastBarTime = bar;
   if(dir == 0) return;

   if(openN > 0 && !CanAddPosition(dir)) return;
   OpenTrade(dir, atr, sigBar);
   UpdateDashboard();
  }

//+------------------------------------------------------------------+
//| Timer: keep guards & dashboard alive even without ticks          |
//+------------------------------------------------------------------+
void OnTimer()
  {
   UpdateDay();
   CheckEquityGuards();
   UpdateDashboard();
  }

//+------------------------------------------------------------------+
//| Trade events: log exits, refresh stats, loss-streak pause        |
//+------------------------------------------------------------------+
string DealReasonText(const long r)
  {
   switch((int)r)
     {
      case DEAL_REASON_SL:     return "STOP LOSS (initial/BE/trailed)";
      case DEAL_REASON_TP:     return "TAKE PROFIT";
      case DEAL_REASON_SO:     return "STOP OUT";
      case DEAL_REASON_EXPERT: return "EA close";
      case DEAL_REASON_CLIENT:
      case DEAL_REASON_MOBILE:
      case DEAL_REASON_WEB:    return "MANUAL close";
     }
   return "OTHER";
  }

void OnTradeTransaction(const MqlTradeTransaction &trans,
                        const MqlTradeRequest &request,
                        const MqlTradeResult &result)
  {
   if(trans.type != TRADE_TRANSACTION_DEAL_ADD) return;
   if(!HistoryDealSelect(trans.deal)) return;
   if(HistoryDealGetString(trans.deal, DEAL_SYMBOL) != g_sym) return;
   if(HistoryDealGetInteger(trans.deal, DEAL_MAGIC) != InpMagic) return;

   long entry = HistoryDealGetInteger(trans.deal, DEAL_ENTRY);
   if(entry == DEAL_ENTRY_OUT || entry == DEAL_ENTRY_OUT_BY || entry == DEAL_ENTRY_INOUT)
     {
      double pl = HistoryDealGetDouble(trans.deal, DEAL_PROFIT) + HistoryDealGetDouble(trans.deal, DEAL_COMMISSION) +
                  HistoryDealGetDouble(trans.deal, DEAL_SWAP)   + HistoryDealGetDouble(trans.deal, DEAL_FEE);
      g_lastExitTime = MaxTime(g_lastExitTime, (datetime)HistoryDealGetInteger(trans.deal, DEAL_TIME));
      Log(StringFormat("EXIT position #%s by %s at %s | P/L %+.2f | scanning for next setup",
                       (string)HistoryDealGetInteger(trans.deal, DEAL_POSITION_ID),
                       DealReasonText(HistoryDealGetInteger(trans.deal, DEAL_REASON)),
                       DoubleToString(HistoryDealGetDouble(trans.deal, DEAL_PRICE), g_digits), pl));
     }
   RecalcStats();
   CheckConsecutiveLosses();
   UpdateDashboard();
  }
//+------------------------------------------------------------------+
