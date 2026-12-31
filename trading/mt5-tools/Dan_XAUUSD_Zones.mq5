//+------------------------------------------------------------------+
//| Dan_XAUUSD_Zones.mq5                                             |
//| Draws the TradingView confluence map (9 Dec 2026) on an MT5 chart|
//| Run it on your XAUUSD chart: Navigator > Scripts > drag on chart |
//+------------------------------------------------------------------+
#property copyright "Drawn for Dan - not financial advice"
#property version   "1.00"
#property script_show_inputs

input double PriceOffset   = 0.0;   // Broker price minus OANDA price (e.g. +0.30). 0 = same
input bool   DeleteOldFirst = true; // Remove drawings made by an earlier run of this script
input int    FontSize       = 8;

const string P = "DAN_";            // prefix for every object
long   CH;
int    SrvShift;                    // seconds: server time - UTC

// EAT (UTC+3) -> broker server time
datetime EAT(string s)  { return (datetime)(StringToTime(s) - 3*3600 + SrvShift); }
double   PX(double p)   { return p + PriceOffset; }

void Label(string name, datetime t, double price, string text, color c, ENUM_ANCHOR_POINT anchor = ANCHOR_LEFT_LOWER)
{
   ObjectCreate(CH, P+name+"_t", OBJ_TEXT, 0, t, PX(price));
   ObjectSetString (CH, P+name+"_t", OBJPROP_TEXT, text);
   ObjectSetString (CH, P+name+"_t", OBJPROP_FONT, "Arial");
   ObjectSetInteger(CH, P+name+"_t", OBJPROP_FONTSIZE, FontSize);
   ObjectSetInteger(CH, P+name+"_t", OBJPROP_COLOR, c);
   ObjectSetInteger(CH, P+name+"_t", OBJPROP_ANCHOR, anchor);
   ObjectSetInteger(CH, P+name+"_t", OBJPROP_SELECTABLE, true);
}

void Zone(string name, datetime t1, double lo, double hi, color c, string text, datetime t2 = 0)
{
   if(t2 == 0) t2 = TimeTradeServer() + 2*86400;   // stretch to the right (not to the left)
   ObjectCreate(CH, P+name, OBJ_RECTANGLE, 0, t1, PX(lo), t2, PX(hi));
   ObjectSetInteger(CH, P+name, OBJPROP_COLOR, c);
   ObjectSetInteger(CH, P+name, OBJPROP_FILL, true);
   ObjectSetInteger(CH, P+name, OBJPROP_BACK, true);
   ObjectSetInteger(CH, P+name, OBJPROP_SELECTABLE, true);
   ObjectSetString (CH, P+name, OBJPROP_TOOLTIP, text);
   Label(name, t1, hi, text, c);
}

void Line(string name, double price, color c, ENUM_LINE_STYLE st, int w, string text)
{
   ObjectCreate(CH, P+name, OBJ_HLINE, 0, 0, PX(price));
   ObjectSetInteger(CH, P+name, OBJPROP_COLOR, c);
   ObjectSetInteger(CH, P+name, OBJPROP_STYLE, st);
   ObjectSetInteger(CH, P+name, OBJPROP_WIDTH, w);
   ObjectSetInteger(CH, P+name, OBJPROP_BACK, true);
   ObjectSetString (CH, P+name, OBJPROP_TOOLTIP, text);
   Label(name, EAT("2026.12.09 12:00"), price, text, c);
}

void VLine(string name, datetime t, color c, string text)
{
   ObjectCreate(CH, P+name, OBJ_VLINE, 0, t, 0);
   ObjectSetInteger(CH, P+name, OBJPROP_COLOR, c);
   ObjectSetInteger(CH, P+name, OBJPROP_STYLE, STYLE_DASH);
   ObjectSetInteger(CH, P+name, OBJPROP_WIDTH, 1);
   ObjectSetString (CH, P+name, OBJPROP_TEXT, text);
   ObjectSetString (CH, P+name, OBJPROP_TOOLTIP, text);
}

void OnStart()
{
   CH = ChartID();
   // server-to-UTC shift, rounded to whole hours
   SrvShift = (int)MathRound((double)(TimeTradeServer() - TimeGMT()) / 3600.0) * 3600;

   if(StringFind(_Symbol, "XAU") < 0 && StringFind(_Symbol, "GOLD") < 0)
      Alert("Note: this chart is ", _Symbol, " - the levels are for XAUUSD / gold.");

   if(DeleteOldFirst) ObjectsDeleteAll(CH, P);

   color RED = C'242,54,69', GRN = C'8,153,129', ORG = C'255,152,0',
         BLU = C'33,150,243', GRY = C'158,158,158', WHT = clrWhite;

   datetime zStart = EAT("2026.12.07 00:00");   // Monday - zones start here and run right

   // ---------- RESISTANCE (sell zones) ----------
   Zone("R1", zStart, 3910, 3926, RED, "4H BEAR BREAKER + 4H BEAR FVG + BSL 3,923 [3910-3926]");
   Zone("R2", zStart, 3871, 3897, RED, "4H BEAR OB + MITIGATION + BREAKER + BSL 3,891 [3871-3897]");
   Zone("R3", zStart, 3818, 3842, RED, "NEXT: 4H BEAR FVG + BSL 3,823 (Mon high) [3818-3842]");
   Line("RN3850", 3850, ORG, STYLE_DOT, 1, "Round number 3,850 - resting orders / stops");

   // ---------- TODAY'S LIQUIDITY ----------
   Zone("BSL", zStart, 3799, 3804, ORG, "BSL 3,801 TAKEN 18:00 - high 3,816.9 at 18:12 - 15M close < 3,799 = drop to 3,784/3,776");
   Zone("THIN", zStart, 3792, 3818, GRY, "THIN VOLUME 3,792-3,818 - few orders, price moves fast here");

   // ---------- SUPPORT (buy zones) ----------
   Zone("S1", zStart, 3782, 3791, GRN, "FLIPPED TO SUPPORT - old bear OB + BSL 3,785/3,788.6 taken [3782-3791]");
   Zone("VA",  zStart, 3756, 3784, BLU, "VALUE AREA 3,756-3,784 (70% of this week's orders)");
   Line("POC", 3776, BLU, STYLE_SOLID, 2, "POC 3,776 - most-traded price this week");
   Zone("S2", zStart, 3764, 3777, GRN, "HELD - low 3,770.2 at 16:00, bounced +$26 [3764-3777]");
   Zone("S3", zStart, 3756, 3767, GRN, "15M+5M BULL OB + 5M BREAKER + SSL 3,757 [3756-3767]");
   Zone("S4", zStart, 3745, 3754, GRN, "SSL 3,750 + 1H IFVG + 15M BULL OB + 5M FVG + 5M BREAKER [3745-3754]");
   Zone("S5", zStart, 3734, 3739, GRN, "SSL 3,736.7 (today's low) [3734-3739]");
   Zone("S6", zStart, 3624, 3660, GRN, "*** STRONGEST: 4H BULL OB + BREAKER + MITIGATION + IFVG + EQUAL LOWS 3,631 [3624-3660]");
   Zone("S7", zStart, 3568, 3591, GRN, "4H BULL OB + MITIGATION + FVG/IFVG + 1H OB + SSL 3,571 [3568-3591]");
   Zone("S8", zStart, 3549, 3560, GRN, "4H BULL FVG + EQUAL LOWS 3,551/3,552 + 1H OB [3549-3560]");
   Zone("S9", zStart, 3424, 3430, GRN, "SSL 3,426.8 (Nov bottom) [3424-3430]");

   // ---------- ENGULFING CANDLES (fixed boxes, no extension) ----------
   Zone("ENG1", EAT("2026.12.09 05:30"), 3736.67, 3755.02, ORG,
        "15M BULL ENGULFING 05:45 - swept 3,737 lows, +$25 (day low)", EAT("2026.12.09 06:00"));
   Zone("ENG2", EAT("2026.12.09 16:15"), 3773.49, 3784.25, ORG,
        "15M BULL ENGULFING 16:30 - launched rally to 3,816.9", EAT("2026.12.09 16:45"));
   Zone("ENG3", EAT("2026.12.09 03:00"), 3738.81, 3772.47, WHT,
        "1H BEAR ENGULFING 04:00 - FAILED (reversed +$38)", EAT("2026.12.09 05:00"));
   Zone("ENG4", EAT("2026.12.09 18:05"), 3793.13, 3816.86, RED,
        "5M BEAR ENGULFING ~18:10 - marked the 3,816.9 top", EAT("2026.12.09 18:20"));
   Line("WATCH", 3779.46, ORG, STYLE_DASH, 2,
        "WATCH 19:00 EAT: 1H close below 3,779.5 = 1H BEARISH ENGULFING -> shorts toward 3,756-3,750");

   // ---------- NEWS ----------
   VLine("FED",   EAT("2026.12.09 22:00"), RED, "FOMC decision 22:00 EAT");
   VLine("PRESS", EAT("2026.12.09 22:30"), ORG, "Warsh press conference 22:30 EAT");
   VLine("CPI",   EAT("2026.12.10 16:30"), RED, "US CPI 16:30 EAT");
   VLine("FLAT",  EAT("2026.12.09 21:45"), GRY, "Be flat / breakeven by 21:45 EAT");

   ChartRedraw(CH);
   PrintFormat("Dan zones drawn. Server shift vs UTC = %d h, price offset = %.2f", SrvShift/3600, PriceOffset);
}
//+------------------------------------------------------------------+
