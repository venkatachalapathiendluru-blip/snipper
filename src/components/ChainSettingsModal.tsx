import { X } from 'lucide-react';

interface ChainSettingsModalProps {
  showMsr: boolean;
  onToggleMsr: () => void;
  showGreeks: boolean;
  onToggleGreeks: () => void;
  onClose: () => void;
}

export function ChainSettingsModal({
  showMsr,
  onToggleMsr,
  showGreeks,
  onToggleGreeks,
  onClose,
}: ChainSettingsModalProps) {
  return (
    <div
      className="fixed inset-0 bg-[#1E2233]/20 backdrop-blur-[1px] z-50 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-[360px] bg-white rounded-2xl border border-[#ECEDF0] shadow-[0_20px_60px_rgba(30,34,51,0.18)] p-5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between pb-4 border-b border-[#F0F1F4]">
          <h3 className="text-base font-semibold text-[#1E2233]">Settings</h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close settings"
            className="p-1 text-[#7C7E8C] hover:text-[#1E2233] rounded-lg hover:bg-[#F3F4F6] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="pt-4 space-y-5">
          {/* Max Pain, Support, Resistance */}
          <div className="flex items-center justify-between gap-4">
            <div>
              <div className="text-sm font-medium text-[#1E2233]">
                Max Pain, Support, Resistance
              </div>
              <div className="text-xs text-[#7C7E8C]">M, S, R markers on chain &amp; chart</div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={showMsr}
              onClick={onToggleMsr}
              className={`relative w-10 h-5 rounded-full transition-colors cursor-pointer shrink-0 ${
                showMsr ? 'bg-[#00B386]' : 'bg-[#D8DCE3]'
              }`}
            >
              <span
                className={`absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-white shadow transition-transform ${
                  showMsr ? 'translate-x-5' : 'translate-x-0'
                }`}
              />
            </button>
          </div>

          {/* Greeks */}
          <div className="flex items-center justify-between gap-4">
            <div>
              <div className="text-sm font-medium text-[#1E2233]">Greeks</div>
              <div className="text-xs text-[#7C7E8C]">Delta, Gamma, Theta, I.V</div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={showGreeks}
              onClick={onToggleGreeks}
              className={`relative w-10 h-5 rounded-full transition-colors cursor-pointer shrink-0 ${
                showGreeks ? 'bg-[#00B386]' : 'bg-[#D8DCE3]'
              }`}
            >
              <span
                className={`absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-white shadow transition-transform ${
                  showGreeks ? 'translate-x-5' : 'translate-x-0'
                }`}
              />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
