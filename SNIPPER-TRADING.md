# SNIPPER entry watch

## Five-minute call and put confirmation

[Open Snipper Value](http://localhost:3000/#snipper). The main panel pairs CE, PE and spot by the start time of each completed five-minute candle. The default strike is the rounded prior index close. The two default lines are the average of the previous session's call and put closes at that strike and expiry. **Change strike or premium levels** overrides these values for this view. Custom levels are also fixed in the server for the duration of an armed run.

For a put setup the call must cross from at or above its line to below it. In the same interval the put must close above its own line and the prior put high. Spot must close below the strike and its previous low. Reverse the roles for a call, with spot above the strike and its previous high. Missing or out-of-sequence data prevents entry. The displayed confirmation is a reference. The order uses the current ask, subject to the limits below.

**View 24 Dec chart** shows 75 synchronized bars from Upstox for NIFTY 25,500, expiry 29 Dec 2026. The saved example in `data/nifty-25500-20261224.json` contains the 09:15–15:30 IST session. The chart's lower CE 88.20 and PE 88.56 lines are the trigger inputs. The higher 104.50 and 103.43 lines are context. The PE signal at 09:50 had a close of 168.85, stop of 154.30 and target of 197.95. The 10:15–10:20 bar reached the target. The lines were supplied after the fact. This example demonstrates the rule with no assumed fill or claim of predictive performance.

### Automatic entries and exits

1. During a regular session, open **Automatic trading** for one index. Specify the maximum total premium and planned loss at the stop in rupees, before fees. Review the strike, expiry and lot size, check the live authorization and choose **Arm live automation**. The historical example cannot arm orders.
2. The local server scans every ten seconds, even with the tab closed. It considers new confirmations after arming for up to 60 seconds after each close. It checks the session, account, current spot, both premiums, open orders, positions, available funds and ask. The ask must be at least the confirming close and at most one quarter of the initial risk above it.
3. The server reserves the index for the session before its single submission attempt. It sends one intraday [Upstox multi-leg GTT](https://upstox.com/developer/api-documentation/place-gtt-order/) with an immediate limit buy at the ask, a stop trigger one tick below the bought leg's signal candle low and a target twice the limit-to-stop distance above the limit. It sends no separate unprotected buy if this fails. A pending entry can remain open for the day. A trigger can fail to fill, and the entire premium can be lost.
4. **Stop new entries** disarms future submissions. Manage existing orders and positions directly in Upstox. The server disarms at submission, by 15:00 IST, or on restart. Verify order status after an interruption. The [GTT status API](https://upstox.com/developer/api-documentation/get-gtt-order-details/) can omit completed orders. Live acceptance and fills have not been exercised.

The previous month replay panel was removed. Saved daily records and the manual 15-minute workflow are in collapsible sections below the chart.


## What is implemented

- The **SNIPPER Value** page keeps a daily record for NIFTY, SENSEX, and BANKNIFTY. The server persists records in `data/snipper-records.json`; browser storage is a cache and is migrated once when the database loads.
- The server database contains **57 saved rows**: 19 rows for each of NIFTY, BANKNIFTY, and SENSEX. Each has 18 actual December sessions from Dec 1–24 and one next-session forecast dated Dec 28. The Dec 28 forecast uses Dec 24 inputs; holidays and weekends are not displayed as records. The date selector skips weekend dates and the exchange's published 2026–27 holidays ([2026 calendar](https://nsearchives.nseindia.com/content/circulars/CMTR71775.pdf), [2027 calendar](https://nsearchives.nseindia.in/content/circulars/CMTR78111.pdf)).
- NIFTY and BANKNIFTY OHLC and option closes came from NSE Indices daily snapshots and NSE F&O UDiFF bhavcopies. SENSEX option closes came from BSE F&O bhavcopies; SENSEX OHLC came from public historical index tables. Each record uses the previous session's OHLC and nearest eligible expiry option closes. Fundflow is the previous close rounded to the nearest 50 for NIFTY and 100 for BANKNIFTY/SENSEX; CE and PE use the adjacent strikes one step above and below.
- **Load saved Dec 1–25** reads the preloaded database and does not call Upstox or fetch market data. Browser storage remains a cache of the server database.
- The higher of CE/PE premium is shown as a **premium tilt**, not a buy recommendation. The plan waits for spot to break fundflow in that direction; its near opposite band is the invalidation level.
- The NIFTY spot chart shows the latest two daily high/low pairs, the visible-range POC, and the selected index record's H1/H2/L1/L2 levels. The option chart marks the current record's SNIPPER and square-premium levels when viewing its fund-flow strike and candidate side.
- Square levels use the next two perfect squares above the candidate premium for targets and the two prior squares below it for stops. For example, entry 100 gives targets 121 and 144, with stops 81 and 64.
- The trail preview starts at stop 1. After target 1 is reached, it moves the stop to entry; target 2 closes the position. The tracker lets you enter a current price and peak to preview the state.

## Sheet calculations

Let `F` be the fund-flow reference, `D = prior high − prior low`, `S = (CE premium + PE premium) / 2`, `A = D × 26.11 / 100`, and `B = S × 26.11 / 100`.

| Level | Formula |
| --- | --- |
| H1 | `F + S + A / 2` |
| L1 | `F − S − A / 2` |
| H2 | `F + B` |
| L2 | `F − B` |

H1/L1 are the symmetric outer levels; H2/L2 are the symmetric near levels. I corrected the prior formula's one-sided range adjustment on L1 by applying half the range adjustment to both outer levels. This preserves the SNIPPER and 26.11% scale while keeping the bands centered on fundflow.

## Next-session forecast inputs

The Dec 28 SENSEX forecast retains the user's exact inputs from Dec 24: high 82,998.66, low 82,102.55, close 82,179.20, fundflow 82,200, CE 82,300 at 465, and PE 82,100 at 483.05. The Dec 28 NIFTY and BANKNIFTY forecasts use Dec 24 exchange history.

For the supplied SENSEX forecast, `SNIPPER = 474.025`, `A = 233.974321`, `H1 = 82,791.0121605`, `H2 = 82,323.7679275`, `L1 = 81,608.9878395`, and `L2 = 82,076.2320725` under the symmetric outer-band rule. The forecast is dated Dec 28, the next exchange session after the Christmas holiday and weekend.

The sourced exchange files are retained as records rather than downloaded again each page load. NSE source examples: [Dec 24 NIFTY Indices snapshot](https://niftyindices.com/Daily_Snapshot/ind_close_all_24122026.csv) and [Dec 24 NSE F&O bhavcopy](https://nsearchives.nseindia.com/content/fo/BhavCopy_NSE_FO_0_0_0_20261224_F_0000.csv.zip). BSE source example: [Dec 24 BSE F&O bhavcopy](https://www.bseindia.com/download/Bhavcopy/Derivative/BhavCopy_BSE_FO_0_0_0_20261224_F_0000.CSV). SENSEX OHLC history is cross-checked against [Anand Rathi's daily SENSEX history](https://anandrathi.com/indices/bse-sensex) and [PaisaAlgo's daily table](https://paisaalgo.com/sensex/?interval=daily&page=2). The user-provided SENSEX option premiums are preserved in the Dec 28 forecast.

Each row now stores `inputDate`, the session its prior OHLC represents. The backtest matches the forecast date to that exact input session, enters only if price crosses fundflow in the premium-tilt direction, sets T1 at the near band, T2 at the outer band, and the stop at the opposite near band. If a daily candle touches both stop and target, it is marked ambiguous because daily OHLC cannot show which came first.

The SNIPPER backtest now lists each triggered session's bias, trigger/assumed entry, targets, stop, outcome, and underlying index points. Confirmed target/stop points are separated from open mark-to-close points. A 20-case comparison varies the band factor (20%–32%) and minimum premium imbalance (0%–30%), ranks configurations on the first two-thirds of matched sessions, and displays the last third as a chronological holdout. It does not change live bias or saved records. Daily OHLC still cannot verify the within-session sequence or exact fill, so the point figures are theoretical underlying movement before costs, not options returns.

The archived 30-day HLC replay calculation uses real 15-minute index candles from the existing history endpoint and skips generated archive candles. It compares (1) premium-tilt fundflow breaks confirmed by a 15-minute close and (2) prior-day high/low sweeps reclaimed inside the level, followed by a close through the rejection candle's opposite edge. The replay scales out half at T1, moves the remaining stop to entry, and targets T2. Same-bar stop/target touches are ambiguous. The original rows use adjacent strikes. The new Upstox watch derives premiums from the previous session at a single strike. The original sample cannot establish how those new signals would perform. Replay coverage is limited to dates with both saved SNIPPER inputs and real intraday candles; current saved inputs cover only 18 December sessions per index.

The corrected Upstox replay for Nov 27–Dec 24, 2026 used 500 regular 15-minute candles per index, with 18 sessions matched to the original saved inputs. It requires all 25 completed bars, uses the end of the confirmation candle, and skips entries on the closing bar. After T1 only T2 competes with the stop at entry, effective from the next bar. Ambiguous trades are excluded. These are simulated spot points before costs.

| Index | Fundflow points (wins / losses / ambiguous) | Rejection points (wins / losses / ambiguous) |
| --- | --- | --- |
| NIFTY | +0.77 (4 / 3 / 0) | −40.55 (2 / 4 / 0) |
| BANKNIFTY | +123.49 (5 / 2 / 0) | +871.01 (6 / 1 / 0) |
| SENSEX | +233.33 (6 / 1 / 1) | +158.05 (4 / 1 / 1) |

Candidate mapping follows the premium tilt after a fundflow break: CE tilt uses H2 then H1 as targets and L2 as the stop; PE tilt uses L2 then L1 as targets and H2 as the stop. H1/L1 are outer context levels; the opposite outer level is not used as a second stop.

## Manual 15-minute setup watch

Open [Snipper Value](http://localhost:3000/#snipper) and choose an index. Reconnect through Upstox if prompted. Broker access is local to this machine. The watch refreshes every 20 seconds while this page is open for the selected index. It checks account access and static IP registration. Upstox verifies the actual source IP at submission. Configure `UPSTOX_ALGO_NAME` only if required for your registered strategy. See [Upstox order settings](https://upstox.com/developer/api-documentation/v3/place-order/) and [static IP requirements](https://upstox.com/developer/api-documentation/announcements/algo-trading-circular/).

The watch derives the prior session’s HLC and matching CE and PE closes from Upstox for the nearest expiry valid on the planned session. Both legs use the same rounded prior-close strike. Saving the plan replaces that date’s worksheet row after confirmation. Editing the worksheet has no effect on order eligibility.

Both setups use the shared 15-minute detector. The watch needs consecutive bars from the open, normal market status, a fresh spot quote still on the confirmed side and room to T1. Only the first qualifying break and first rejection are considered per index. The signal expires two minutes after confirmation. New entries stop at 15:00 IST.

1. Select **Review CE buy** or **Review PE buy**. Check the expiry, spot references, contract, best ask and premium for one lot. A review expires after at most 30 seconds.
2. Enter a total premium budget in rupees before fees. Acknowledge that you manage exits, then select **Confirm live BUY**. The server checks quotes, signal, existing orders, positions and margin again. A higher ask requires another review.
3. The app submits a single intraday limit buy with immediate-or-cancel validity. Inspect the broker status, filled quantity and average price. Manage the position and exits directly in Upstox. A single lot cannot be split into two half-lot exits. The stop and targets are index references only. No protective order is placed.
4. The server reserves one submission per index and session in `data/.hlc-orders/` before contacting Upstox. This reservation persists across restarts, including rejected, cancelled and uncertain submissions. Check the broker order book if status is unclear. The separate manual terminal ticket operates independently.

No order was sent while implementing this workflow. Live order acceptance and fills remain unverified.
