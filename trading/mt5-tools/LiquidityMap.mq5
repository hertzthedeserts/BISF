//+------------------------------------------------------------------+
//| LiquidityMap.mq5                                                  |
//| Draws liquidity that has NOT been swept yet:                      |
//|  - Buy-side liquidity (BSL): swing highs that price never traded  |
//|    above afterwards.                                              |
//|  - Sell-side liquidity (SSL): swing lows that price never traded  |
//|    below afterwards.                                              |
//|  - Previous day / week high & low, if still untouched.            |
//|  - "EQH"/"EQL" when two unswept swings sit at the same price.     |
//| Levels are also saved to MQL5\Files\LiquidityLevels_<symbol>.csv  |
//+------------------------------------------------------------------+
#property copyright "Gold Cycle tools"
#property version   "1.00"
#property indicator_chart_window
#property indicator_plots 0

input int    InpSwingH1      = 3;     // H1 swing strength (bars each side)
input int    InpSwingH4      = 2;     // H4 swing strength
input int    InpSwingD1      = 2;     // D1 swing strength
input int    InpLookbackH1   = 240;   // H1 bars to scan (~10 days)
input int    InpLookbackH4   = 180;   // H4 bars to scan (~1 month)
input int    InpLookbackD1   = 120;   // D1 bars to scan (~6 months)
input int    InpMaxPerSide   = 6;     // Max levels shown above and below price
input double InpEqualPct     = 0.04;  // Equal highs/lows tolerance (% of price)
input color  InpBSLColor     = clrDodgerBlue;  // Buy-side liquidity (above)
input color  InpSSLColor     = clrOrangeRed;   // Sell-side liquidity (below)

#define PFX "LIQMAP_"

struct Level
  {
   double            price;
   datetime          time;
   bool              high;     // true = BSL, false = SSL
   string            tag;      // H1 / H4 / D1 / PDH / PWL ...
   int               rank;     // higher = more important
   bool              equal;
  };

Level    g_levels[];
datetime g_lastBar = 0;

//+------------------------------------------------------------------+
int OnInit()
  {
   IndicatorSetString(INDICATOR_SHORTNAME, "Liquidity Map");
   return INIT_SUCCEEDED;
  }

//+------------------------------------------------------------------+
void OnDeinit(const int reason)
  {
   ObjectsDeleteAll(0, PFX);
   ChartRedraw();
  }

//+------------------------------------------------------------------+
// Highest high (or lowest low) of tf bars [0 .. shift-1], i.e. after bar 'shift'
double ExtremeAfter(ENUM_TIMEFRAMES tf, int shift, bool high)
  {
   if(shift <= 0)
      return high ? -DBL_MAX : DBL_MAX;
   int idx = high ? iHighest(_Symbol, tf, MODE_HIGH, shift, 0)
                  : iLowest(_Symbol, tf, MODE_LOW, shift, 0);
   if(idx < 0)
      return high ? -DBL_MAX : DBL_MAX;
   return high ? iHigh(_Symbol, tf, idx) : iLow(_Symbol, tf, idx);
  }

//+------------------------------------------------------------------+
void AddLevel(double price, datetime t, bool high, string tag, int rank)
  {
   double tol = price * InpEqualPct / 100.0;
   for(int i = 0; i < ArraySize(g_levels); i++)
     {
      if(g_levels[i].high != high)
         continue;
      if(MathAbs(g_levels[i].price - price) <= tol)
        {
         // same pool seen again (other timeframe or equal swing)
         bool sameSwing = (MathAbs((long)(g_levels[i].time - t)) <= 4 * 3600);
         if(!sameSwing)
            g_levels[i].equal = true;
         if(rank > g_levels[i].rank)
           {
            g_levels[i].rank = rank;
            g_levels[i].tag  = tag;
           }
         // keep the more extreme price, earliest time
         if(high  && price > g_levels[i].price) g_levels[i].price = price;
         if(!high && price < g_levels[i].price) g_levels[i].price = price;
         if(t < g_levels[i].time) g_levels[i].time = t;
         return;
        }
     }
   int n = ArraySize(g_levels);
   ArrayResize(g_levels, n + 1);
   g_levels[n].price = price;
   g_levels[n].time  = t;
   g_levels[n].high  = high;
   g_levels[n].tag   = tag;
   g_levels[n].rank  = rank;
   g_levels[n].equal = false;
  }

//+------------------------------------------------------------------+
void ScanSwings(ENUM_TIMEFRAMES tf, int strength, int lookback, string tag, int rank)
  {
   int bars = iBars(_Symbol, tf);
   int last = MathMin(lookback, bars - strength - 1);
   for(int s = strength + 1; s <= last; s++)   // skip unfinished swings
     {
      double h = iHigh(_Symbol, tf, s);
      double l = iLow(_Symbol, tf, s);
      bool isHigh = true, isLow = true;
      for(int k = 1; k <= strength; k++)
        {
         if(iHigh(_Symbol, tf, s - k) >= h || iHigh(_Symbol, tf, s + k) > h) isHigh = false;
         if(iLow(_Symbol, tf, s - k)  <= l || iLow(_Symbol, tf, s + k)  < l) isLow  = false;
        }
      datetime t = iTime(_Symbol, tf, s);
      if(isHigh && ExtremeAfter(tf, s, true) < h)
         AddLevel(h, t, true, tag, rank);
      if(isLow && ExtremeAfter(tf, s, false) > l)
         AddLevel(l, t, false, tag, rank);
     }
  }

//+------------------------------------------------------------------+
void AddPeriodLevel(ENUM_TIMEFRAMES tf, string hiTag, string loTag, int rank)
  {
   double h = iHigh(_Symbol, tf, 1);
   double l = iLow(_Symbol, tf, 1);
   datetime t = iTime(_Symbol, tf, 1);
   if(ExtremeAfter(tf, 1, true) < h)  AddLevel(h, t, true,  hiTag, rank);
   if(ExtremeAfter(tf, 1, false) > l) AddLevel(l, t, false, loTag, rank);
  }

//+------------------------------------------------------------------+
void DrawLevel(const Level &lv, int idx)
  {
   string name = PFX + (lv.high ? "BSL_" : "SSL_") + IntegerToString(idx);
   color  c    = lv.high ? InpBSLColor : InpSSLColor;
   datetime t2 = TimeCurrent() + PeriodSeconds(PERIOD_D1);
   ObjectCreate(0, name, OBJ_TREND, 0, lv.time, lv.price, t2, lv.price);
   ObjectSetInteger(0, name, OBJPROP_COLOR, c);
   ObjectSetInteger(0, name, OBJPROP_RAY_RIGHT, true);
   ObjectSetInteger(0, name, OBJPROP_STYLE, lv.rank >= 3 ? STYLE_SOLID : STYLE_DASH);
   ObjectSetInteger(0, name, OBJPROP_WIDTH, lv.rank >= 3 ? 2 : 1);
   ObjectSetInteger(0, name, OBJPROP_SELECTABLE, false);
   ObjectSetInteger(0, name, OBJPROP_BACK, true);

   string txt = (lv.high ? "BSL " : "SSL ") + lv.tag + (lv.equal ? (lv.high ? " EQH" : " EQL") : "")
                + "  " + DoubleToString(lv.price, _Digits);
   ObjectSetString(0, name, OBJPROP_TOOLTIP, txt);

   string lbl = name + "_T";
   ObjectCreate(0, lbl, OBJ_TEXT, 0, TimeCurrent() + PeriodSeconds() * 3, lv.price);
   ObjectSetString(0, lbl, OBJPROP_TEXT, txt);
   ObjectSetInteger(0, lbl, OBJPROP_COLOR, c);
   ObjectSetInteger(0, lbl, OBJPROP_FONTSIZE, 8);
   ObjectSetInteger(0, lbl, OBJPROP_ANCHOR, lv.high ? ANCHOR_LEFT_LOWER : ANCHOR_LEFT_UPPER);
   ObjectSetInteger(0, lbl, OBJPROP_SELECTABLE, false);
  }

//+------------------------------------------------------------------+
void Rebuild()
  {
   ArrayResize(g_levels, 0);
   // Higher rank wins when the same pool shows up on several timeframes
   AddPeriodLevel(PERIOD_W1, "PWH", "PWL", 5);
   AddPeriodLevel(PERIOD_D1, "PDH", "PDL", 4);
   ScanSwings(PERIOD_D1, InpSwingD1, InpLookbackD1, "D1", 3);
   ScanSwings(PERIOD_H4, InpSwingH4, InpLookbackH4, "H4", 2);
   ScanSwings(PERIOD_H1, InpSwingH1, InpLookbackH1, "H1", 1);

   double bid = SymbolInfoDouble(_Symbol, SYMBOL_BID);

   // Pick the nearest InpMaxPerSide levels on each side
   int n = ArraySize(g_levels);
   int order[];
   ArrayResize(order, n);
   for(int i = 0; i < n; i++) order[i] = i;
   for(int i = 0; i < n - 1; i++)          // sort by distance to price
      for(int j = i + 1; j < n; j++)
         if(MathAbs(g_levels[order[j]].price - bid) < MathAbs(g_levels[order[i]].price - bid))
           { int tmp = order[i]; order[i] = order[j]; order[j] = tmp; }

   ObjectsDeleteAll(0, PFX);
   string file = "LiquidityLevels_" + _Symbol + ".csv";
   int fh = FileOpen(file, FILE_WRITE | FILE_CSV | FILE_ANSI, ',');
   if(fh != INVALID_HANDLE)
      FileWrite(fh, "side", "price", "source", "equal", "formed", "distance", "bid", "generated");

   int up = 0, dn = 0;
   for(int k = 0; k < n; k++)
     {
      Level lv = g_levels[order[k]];
      if(lv.high  && lv.price <= bid) continue;   // already through it
      if(!lv.high && lv.price >= bid) continue;
      if(lv.high)  { if(up >= InpMaxPerSide) continue; up++; }
      else         { if(dn >= InpMaxPerSide) continue; dn++; }
      DrawLevel(lv, k);
      if(fh != INVALID_HANDLE)
         FileWrite(fh, lv.high ? "BSL" : "SSL", DoubleToString(lv.price, _Digits), lv.tag,
                   lv.equal ? "yes" : "no", TimeToString(lv.time),
                   DoubleToString(lv.price - bid, _Digits), DoubleToString(bid, _Digits),
                   TimeToString(TimeCurrent()));
     }
   if(fh != INVALID_HANDLE)
      FileClose(fh);
   ChartRedraw();
  }

//+------------------------------------------------------------------+
int OnCalculate(const int rates_total, const int prev_calculated,
                const datetime &time[], const double &open[], const double &high[],
                const double &low[], const double &close[], const long &tick_volume[],
                const long &volume[], const int &spread[])
  {
   datetime h1 = iTime(_Symbol, PERIOD_H1, 0);
   if(h1 == 0)
      return 0;                        // history still loading
   // Redraw on each new M5 bar so swept levels disappear promptly
   datetime m5 = iTime(_Symbol, PERIOD_M5, 0);
   if(prev_calculated == 0 || m5 != g_lastBar)
     {
      g_lastBar = m5;
      Rebuild();
     }
   return rates_total;
  }
//+------------------------------------------------------------------+
