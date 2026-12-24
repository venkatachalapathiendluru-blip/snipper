import { useEffect, useState } from 'react';
import { X, Minus, Plus, RefreshCw, AlertTriangle, CheckCircle2 } from 'lucide-react';
import type { OrderTicketDraft } from '../types/trading';
import { formatInr } from '../engine/indicators';

interface OrderTicketModalProps {
  draft: OrderTicketDraft;
  onClose: () => void;
  onOrderPlaced?: () => void;
}

export function OrderTicketModal({ draft, onClose, onOrderPlaced }: OrderTicketModalProps) {
  const [product, setProduct] = useState<'D' | 'I'>('I');
  const [side, setSide] = useState<'BUY' | 'SELL'>(draft.side);
  const [lots, setLots] = useState(1);
  const [orderType, setOrderType] = useState<'LIMIT' | 'MARKET'>('LIMIT');
  const [limitPrice, setLimitPrice] = useState<string>(draft.ltp.toFixed(2));
  const [showSlTp, setShowSlTp] = useState(
    Boolean(draft.suggestedSl || draft.suggestedTarget)
  );
  const [slPrice, setSlPrice] = useState<string>(
    draft.suggestedSl ? draft.suggestedSl.toFixed(2) : ''
  );
  const [targetPrice, setTargetPrice] = useState<string>(
    draft.suggestedTarget ? draft.suggestedTarget.toFixed(2) : ''
  );

  const [availableMargin, setAvailableMargin] = useState<number | null>(null);
  const [marginLoading, setMarginLoading] = useState(false);

  const [confirming, setConfirming] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [resultMsg, setResultMsg] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    setSide(draft.side);
    setLimitPrice(draft.ltp.toFixed(2));
    setLots(1);
    setConfirming(false);
    setResultMsg(null);
    setShowSlTp(Boolean(draft.suggestedSl || draft.suggestedTarget));
    setSlPrice(draft.suggestedSl ? draft.suggestedSl.toFixed(2) : '');
    setTargetPrice(draft.suggestedTarget ? draft.suggestedTarget.toFixed(2) : '');
  }, [draft]);

  const fetchFunds = async () => {
    setMarginLoading(true);
    try {
      const resp = await fetch('/api/upstox/funds');
      const json = (await resp.json()) as { connected?: boolean; availableMargin?: number };
      if (json.connected && typeof json.availableMargin === 'number') {
        setAvailableMargin(json.availableMargin);
      } else {
        setAvailableMargin(null);
      }
    } catch {
      setAvailableMargin(null);
    } finally {
      setMarginLoading(false);
    }
  };

  useEffect(() => {
    fetchFunds();
  }, []);

  const qty = lots * draft.lotSize;
  const effectivePrice = orderType === 'MARKET' ? draft.ltp : Math.max(0.05, Number(limitPrice) || draft.ltp);
  const approxRequired = side === 'BUY' ? qty * effectivePrice : qty * effectivePrice * 3.2;
  const insufficient = availableMargin !== null && approxRequired > availableMargin;
  const changePct = draft.changePct ?? 0;

  const handlePlaceOrder = async () => {
    if (!draft.instrumentKey) {
      setResultMsg({ ok: false, text: 'No live Upstox contract key available for this strike.' });
      return;
    }
    if (!confirming) {
      setConfirming(true);
      setResultMsg(null);
      return;
    }

    setSubmitting(true);
    setResultMsg(null);
    try {
      const resp = await fetch('/api/upstox/order', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          confirmed: true,
          instrumentToken: draft.instrumentKey,
          quantity: qty,
          transactionType: side,
          orderType,
          product,
          price: orderType === 'LIMIT' ? Number(limitPrice) : 0,
        }),
      });
      const json = (await resp.json()) as { ok?: boolean; orderId?: string; message?: string; error?: string };
      if (!resp.ok || !json.ok) {
        setResultMsg({ ok: false, text: json.error ?? 'Order rejected by Upstox.' });
        setConfirming(false);
      } else {
        setResultMsg({
          ok: true,
          text: `Order submitted (#${json.orderId || 'Upstox'}). Check Orders tab.`,
        });
        setConfirming(false);
        fetchFunds();
        onOrderPlaced?.();
      }
    } catch {
      setResultMsg({ ok: false, text: 'Network error while reaching Upstox.' });
      setConfirming(false);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed bottom-12 right-[390px] max-w-[94vw] w-[328px] bg-white border border-[#ECEDF0] rounded-xl shadow-[0_14px_40px_rgba(30,34,51,0.16)] z-50 overflow-hidden">
      {/* Header */}
      <div className="px-4 pt-3.5 pb-2.5 border-b border-[#F0F1F4] flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="text-sm font-semibold text-[#1E2233] truncate">{draft.contractLabel}</div>
          <div className="mt-0.5 flex items-center gap-2 text-[11px] font-mono tabular-nums">
            <span className="text-[#1E2233] font-medium">₹{draft.ltp.toFixed(2)}</span>
            <span className={changePct >= 0 ? 'text-[#00B386]' : 'text-[#EB5B3C]'}>
              ({changePct >= 0 ? '+' : ''}
              {changePct.toFixed(2)}%)
            </span>
          </div>
          {draft.signalReason && (
            <div className="mt-1 text-[10px] font-medium text-[#008B68]">
              Signal: {draft.signalReason}
            </div>
          )}
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close order ticket"
          className="p-1 text-[#7C7E8C] hover:text-[#1E2233] rounded hover:bg-[#F3F4F6] cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="p-4 space-y-3.5">
        {/* Product Type + Side Toggle */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1 bg-[#F8F9FB] p-0.5 rounded-lg border border-[#ECEDF0]">
            {[
              { id: 'D' as const, label: 'Delivery' },
              { id: 'I' as const, label: 'Intraday' },
            ].map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setProduct(item.id);
                  setConfirming(false);
                }}
                className={`px-3 py-1 text-xs font-medium rounded-md cursor-pointer transition-colors ${
                  product === item.id
                    ? 'bg-white text-[#1E2233] shadow-xs border border-[#ECEDF0]'
                    : 'text-[#7C7E8C] hover:text-[#1E2233]'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>

          <div className="flex items-center p-0.5 bg-[#F8F9FB] border border-[#ECEDF0] rounded-lg">
            <button
              type="button"
              onClick={() => {
                setSide('BUY');
                setConfirming(false);
              }}
              className={`w-7 h-6 rounded text-xs font-bold cursor-pointer ${
                side === 'BUY' ? 'bg-[#00B386] text-white' : 'text-[#7C7E8C]'
              }`}
            >
              B
            </button>
            <button
              type="button"
              onClick={() => {
                setSide('SELL');
                setConfirming(false);
              }}
              className={`w-7 h-6 rounded text-xs font-bold cursor-pointer ${
                side === 'SELL' ? 'bg-[#EB5B3C] text-white' : 'text-[#7C7E8C]'
              }`}
            >
              S
            </button>
          </div>
        </div>

        {/* Qty Stepper (Exact Exchange Lot Size) */}
        <div className="flex items-center justify-between gap-3">
          <div>
            <div className="text-xs font-medium text-[#1E2233]">Qty</div>
            <div className="text-[10px] text-[#7C7E8C]">lot of {draft.lotSize}</div>
          </div>
          <div className="flex items-center border border-[#D8DCE3] rounded-lg overflow-hidden">
            <button
              type="button"
              onClick={() => {
                setLots((l) => Math.max(1, l - 1));
                setConfirming(false);
              }}
              aria-label="Decrease lot"
              className="px-2.5 py-1.5 text-[#44475B] hover:bg-[#F3F4F6] cursor-pointer"
            >
              <Minus className="w-3.5 h-3.5" />
            </button>
            <span className="w-16 text-center text-xs font-mono font-semibold tabular-nums text-[#1E2233]">
              {qty}
            </span>
            <button
              type="button"
              onClick={() => {
                setLots((l) => Math.min(25, l + 1));
                setConfirming(false);
              }}
              aria-label="Increase lot"
              className="px-2.5 py-1.5 text-[#44475B] hover:bg-[#F3F4F6] cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Price Order Type */}
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-1.5">
            <span className="text-xs font-medium text-[#1E2233]">Price</span>
            <select
              value={orderType}
              onChange={(e) => {
                setOrderType(e.target.value as 'LIMIT' | 'MARKET');
                setConfirming(false);
              }}
              aria-label="Order type"
              className="text-xs font-semibold text-[#1E2233] bg-transparent focus:outline-none cursor-pointer"
            >
              <option value="LIMIT">Limit</option>
              <option value="MARKET">Market</option>
            </select>
          </div>

          <input
            type="number"
            step="0.05"
            min="0.05"
            disabled={orderType === 'MARKET'}
            value={orderType === 'MARKET' ? draft.ltp.toFixed(2) : limitPrice}
            onChange={(e) => {
              setLimitPrice(e.target.value);
              setConfirming(false);
            }}
            className="w-28 px-2.5 py-1.5 text-right text-xs font-mono tabular-nums border border-[#D8DCE3] rounded-lg focus:outline-none focus:border-[#00B386] disabled:bg-[#F8F9FB] disabled:text-[#7C7E8C]"
          />
        </div>

        {/* Planned Stoploss / Target Reference */}
        <div>
          <button
            type="button"
            onClick={() => setShowSlTp((v) => !v)}
            className="text-[11px] font-medium text-[#44475B] hover:text-[#00B386] cursor-pointer"
          >
            {showSlTp ? 'Hide Stoploss / Target' : '+ Add Stoploss / Target'}
          </button>
          {showSlTp && (
            <div className="mt-2 grid grid-cols-2 gap-2">
              <div>
                <label className="text-[10px] text-[#7C7E8C]">Stop-Loss (₹)</label>
                <input
                  type="number"
                  step="0.05"
                  value={slPrice}
                  onChange={(e) => setSlPrice(e.target.value)}
                  placeholder="Optional"
                  className="mt-0.5 w-full px-2 py-1 text-xs font-mono tabular-nums border border-[#ECEDF0] rounded-lg focus:outline-none focus:border-[#EB5B3C]"
                />
              </div>
              <div>
                <label className="text-[10px] text-[#7C7E8C]">Target (₹)</label>
                <input
                  type="number"
                  step="0.05"
                  value={targetPrice}
                  onChange={(e) => setTargetPrice(e.target.value)}
                  placeholder="Optional"
                  className="mt-0.5 w-full px-2 py-1 text-xs font-mono tabular-nums border border-[#ECEDF0] rounded-lg focus:outline-none focus:border-[#00B386]"
                />
              </div>
            </div>
          )}
        </div>

        {/* Balance & Approx Margin */}
        <div className="pt-2.5 border-t border-[#F0F1F4] flex items-center justify-between text-[11px] font-mono tabular-nums">
          <div className="text-[#7C7E8C]">
            Balance:{' '}
            <span className="font-semibold text-[#1E2233]">
              {availableMargin !== null ? formatInr(availableMargin) : '—'}
            </span>
          </div>
          <div className="flex items-center gap-1 text-[#7C7E8C]">
            <span>
              Approx:{' '}
              <span className={insufficient ? 'text-[#EB5B3C] font-semibold' : 'text-[#1E2233] font-semibold'}>
                {formatInr(approxRequired)}
              </span>
            </span>
            <button
              type="button"
              onClick={fetchFunds}
              title="Refresh balance"
              aria-label="Refresh balance"
              className="p-0.5 hover:text-[#1E2233] cursor-pointer"
            >
              <RefreshCw className={`w-3 h-3 ${marginLoading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        {/* Status / Confirmation Banner */}
        {confirming && (
          <div className="px-3 py-2 rounded-lg bg-[#FFFBEB] border border-[#F59E0B]/40 text-[11px] text-[#92400E] flex items-start gap-2">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
            <span>
              Real Upstox order: <strong>{side} {qty}</strong> ({orderType}
              {orderType === 'LIMIT' ? ` @ ₹${effectivePrice.toFixed(2)}` : ''}). Click Confirm to send live.
            </span>
          </div>
        )}

        {resultMsg && (
          <div
            className={`px-3 py-2 rounded-lg border text-[11px] flex items-start gap-2 ${
              resultMsg.ok
                ? 'bg-[#EBFCF7] border-[#00D09C]/50 text-[#008B68]'
                : 'bg-[#FEF2F0] border-[#EB5B3C]/40 text-[#C94126]'
            }`}
          >
            {resultMsg.ok ? (
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-0.5" />
            ) : (
              <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
            )}
            <span>{resultMsg.text}</span>
          </div>
        )}

        {/* Action Buttons */}
        <div className="grid grid-cols-2 gap-2 pt-0.5">
          <button
            type="button"
            onClick={() => (confirming ? setConfirming(false) : onClose())}
            className="py-2.5 text-xs font-semibold text-[#44475B] bg-[#F3F4F6] hover:bg-[#E5E7EB] rounded-lg transition-colors cursor-pointer"
          >
            {confirming ? 'Cancel' : 'Close'}
          </button>
          <button
            type="button"
            disabled={submitting}
            onClick={handlePlaceOrder}
            className={`py-2.5 text-xs font-semibold text-white rounded-lg transition-colors cursor-pointer disabled:opacity-60 ${
              side === 'BUY'
                ? 'bg-[#00B386] hover:bg-[#009E76]'
                : 'bg-[#EB5B3C] hover:bg-[#D54B2E]'
            }`}
          >
            {submitting
              ? 'Sending...'
              : confirming
              ? `Confirm ${side}`
              : `${side === 'BUY' ? 'Buy' : 'Sell'} Upstox`}
          </button>
        </div>
      </div>
    </div>
  );
}
