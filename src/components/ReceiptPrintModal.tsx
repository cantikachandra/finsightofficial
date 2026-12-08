import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Printer,
  Usb,
  X,
  CheckCircle2,
  AlertCircle,
  Receipt,
  Settings2,
} from 'lucide-react';
import { ReceiptPayload, User } from '../types';
import {
  ReceiptPaperWidth,
  formatRpPlain,
  isWebSerialSupported,
  printReceiptViaWebSerial,
} from '../utils/thermalPrint';

interface ReceiptPrintModalProps {
  isOpen: boolean;
  onClose: () => void;
  receipt: ReceiptPayload | null;
  user: User;
}

const ThermalReceiptContent: React.FC<{
  receipt: ReceiptPayload;
  user: User;
  paperWidth: ReceiptPaperWidth;
}> = ({ receipt, user, paperWidth }) => {
  const isMini = paperWidth === '58mm';

  return (
    <div
      className={`font-mono text-black leading-snug ${
        isMini ? 'text-[10.5px]' : 'text-[12px]'
      }`}
    >
      {/* Header Toko */}
      <div className="text-center border-b border-dashed border-slate-500 pb-2.5 mb-2.5">
        <div className={`font-black uppercase tracking-tight ${isMini ? 'text-xs' : 'text-sm'}`}>
          {user.businessName || 'FINSIGHT UMKM'}
        </div>
        {user.city && user.city !== '-' && (
          <div className="text-[10px] text-slate-700 mt-0.5">{user.city}</div>
        )}
        {user.phone && user.phone !== '-' && (
          <div className="text-[10px] text-slate-700">Telp: {user.phone}</div>
        )}
      </div>

      {/* Metadata Struk */}
      <div className="space-y-0.5 border-b border-dashed border-slate-500 pb-2.5 mb-2.5 text-[10px]">
        <div className="flex justify-between gap-2">
          <span className="text-slate-600">No. Struk</span>
          <span className="font-bold text-right">{receipt.referenceNo}</span>
        </div>
        <div className="flex justify-between gap-2">
          <span className="text-slate-600">Tanggal</span>
          <span className="text-right">
            {receipt.date} {receipt.time || ''}
          </span>
        </div>
        <div className="flex justify-between gap-2">
          <span className="text-slate-600">Kasir</span>
          <span className="text-right">{user.fullName || 'Kasir'}</span>
        </div>
        <div className="flex justify-between gap-2">
          <span className="text-slate-600">Metode</span>
          <span className="font-semibold text-right">{receipt.paymentMethod || 'Tunai'}</span>
        </div>
      </div>

      {/* Daftar Belanja / Keterangan */}
      <div className="space-y-1.5 border-b border-dashed border-slate-500 pb-2.5 mb-2.5">
        {receipt.items && receipt.items.length > 0 ? (
          receipt.items.map((item, idx) => (
            <div key={`${item.name}-${idx}`}>
              <div className="font-bold break-words">{item.name}</div>
              <div className="flex justify-between text-[10px] text-slate-800 pl-1">
                <span>
                  {item.qty} x {formatRpPlain(item.price)}
                </span>
                <span className="font-semibold tabular-nums">
                  {formatRpPlain(item.total || item.qty * item.price)}
                </span>
              </div>
            </div>
          ))
        ) : (
          <div>
            <div className="font-bold break-words">{receipt.description}</div>
            {receipt.category && (
              <div className="flex justify-between text-[10px] text-slate-700 mt-0.5">
                <span>{receipt.category}</span>
                <span className="font-semibold tabular-nums">{formatRpPlain(receipt.total)}</span>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Ringkasan Total */}
      <div className="space-y-1 border-b border-dashed border-slate-500 pb-2.5 mb-2.5">
        <div className="flex justify-between items-center font-black text-xs">
          <span>TOTAL</span>
          <span className="tabular-nums">{formatRpPlain(receipt.total)}</span>
        </div>
        {typeof receipt.cashReceived === 'number' && receipt.cashReceived > 0 && (
          <>
            <div className="flex justify-between text-[10px]">
              <span>Tunai Diterima</span>
              <span className="tabular-nums">{formatRpPlain(receipt.cashReceived)}</span>
            </div>
            <div className="flex justify-between text-[10px] font-bold">
              <span>Kembalian</span>
              <span className="tabular-nums">{formatRpPlain(Math.max(0, receipt.change || 0))}</span>
            </div>
          </>
        )}
      </div>

      {receipt.notes && (
        <div className="text-[10px] text-slate-700 border-b border-dashed border-slate-500 pb-2 mb-2.5 break-words">
          Catatan: {receipt.notes}
        </div>
      )}

      {/* Footer */}
      <div className="text-center text-[10px] space-y-0.5 pt-0.5">
        <div className="font-bold">Terima Kasih Atas Kunjungan Anda</div>
        <div className="text-slate-600 text-[9px]">Struk Pembayaran Resmi FinSight</div>
      </div>
    </div>
  );
};

export const ReceiptPrintModal: React.FC<ReceiptPrintModalProps> = ({
  isOpen,
  onClose,
  receipt,
  user,
}) => {
  const [paperWidth, setPaperWidth] = useState<ReceiptPaperWidth>('58mm');
  const [baudRate, setBaudRate] = useState<number>(9600);
  const [serialBusy, setSerialBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(
    null
  );

  useEffect(() => {
    setFeedback(null);
  }, [isOpen, receipt?.referenceNo]);

  useEffect(() => {
    const cleanup = () => {
      document.body.classList.remove('printing-receipt');
    };
    window.addEventListener('afterprint', cleanup);
    return () => {
      window.removeEventListener('afterprint', cleanup);
      cleanup();
    };
  }, []);

  if (!isOpen || !receipt) return null;

  const handleBrowserPrint = () => {
    setFeedback(null);
    document.body.classList.add('printing-receipt');
    requestAnimationFrame(() => {
      setTimeout(() => {
        window.print();
        setTimeout(() => {
          document.body.classList.remove('printing-receipt');
        }, 500);
      }, 60);
    });
  };

  const handleEscPosSerialPrint = async () => {
    setSerialBusy(true);
    setFeedback(null);
    const result = await printReceiptViaWebSerial(receipt, user, paperWidth, baudRate);
    setSerialBusy(false);
    setFeedback({
      type: result.success ? 'success' : 'error',
      text: result.message,
    });
  };

  const webSerialAvailable = isWebSerialSupported();

  return (
    <>
      <div className="no-print fixed inset-0 z-50 flex items-center justify-center bg-slate-900/70 backdrop-blur-xs p-3 sm:p-4 overflow-y-auto">
        <div className="bg-white dark:bg-slate-900 rounded-3xl shadow-2xl max-w-2xl w-full overflow-hidden border border-slate-200 dark:border-slate-800 my-4 flex flex-col max-h-[92vh]">
          {/* Modal Header */}
          <div className="bg-slate-900 text-white px-5 py-4 flex items-center justify-between gap-3 border-b border-slate-800 shrink-0">
            <div className="flex items-center gap-2.5">
              <div className="p-2 rounded-xl bg-blue-600/20 border border-blue-500/30">
                <Receipt className="w-5 h-5 text-blue-300" />
              </div>
              <div>
                <h3 className="font-bold text-sm sm:text-base">Pratinjau &amp; Cetak Struk Belanja</h3>
                <p className="text-[11px] text-slate-300">
                  Siap dicetak ke printer thermal Bluetooth / USB (58mm &amp; 80mm)
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="text-slate-400 hover:text-white p-1.5 rounded-xl hover:bg-slate-800 transition-colors cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Printer Settings Bar */}
          <div className="px-5 py-3 bg-slate-50 dark:bg-slate-800/70 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 text-xs shrink-0">
            <div className="flex items-center gap-2">
              <Settings2 className="w-4 h-4 text-slate-500" />
              <span className="font-bold text-slate-700 dark:text-slate-200">Ukuran Kertas Thermal:</span>
              <div className="inline-flex rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-0.5">
                <button
                  type="button"
                  onClick={() => setPaperWidth('58mm')}
                  className={`px-3 py-1 rounded-lg font-bold transition-colors cursor-pointer ${
                    paperWidth === '58mm'
                      ? 'bg-blue-600 text-white'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  58mm (Mini)
                </button>
                <button
                  type="button"
                  onClick={() => setPaperWidth('80mm')}
                  className={`px-3 py-1 rounded-lg font-bold transition-colors cursor-pointer ${
                    paperWidth === '80mm'
                      ? 'bg-blue-600 text-white'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  80mm (Lebar)
                </button>
              </div>
            </div>

            {webSerialAvailable && (
              <div className="flex items-center gap-1.5">
                <label className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                  Baud Rate USB:
                </label>
                <select
                  value={baudRate}
                  onChange={(e) => setBaudRate(Number(e.target.value))}
                  className="px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono text-slate-800 dark:text-slate-100"
                >
                  <option value={9600}>9600 bps</option>
                  <option value={19200}>19200 bps</option>
                  <option value={38400}>38400 bps</option>
                  <option value={115200}>115200 bps</option>
                </select>
              </div>
            )}
          </div>

          {/* Receipt Paper Preview Area */}
          <div className="p-6 bg-slate-200/70 dark:bg-slate-950/90 overflow-y-auto flex-1 flex flex-col items-center">
            {feedback && (
              <div
                className={`w-full mb-4 p-3 rounded-xl border text-xs flex items-start gap-2 ${
                  feedback.type === 'success'
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                    : 'bg-amber-50 border-amber-200 text-amber-900'
                }`}
              >
                {feedback.type === 'success' ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                ) : (
                  <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                )}
                <span>{feedback.text}</span>
              </div>
            )}

            <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 mb-2">
              Tampilan Kertas Struk ({paperWidth})
            </div>

            {/* Simulated Thermal Paper Sheet */}
            <div
              className={`bg-white text-black shadow-xl border border-slate-300 rounded-sm p-4 transition-all ${
                paperWidth === '58mm' ? 'w-[248px]' : 'w-[340px]'
              }`}
            >
              <ThermalReceiptContent receipt={receipt} user={user} paperWidth={paperWidth} />
            </div>
          </div>

          {/* Footer Action Buttons */}
          <div className="px-5 py-4 bg-white dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2.5 shrink-0">
            <button
              type="button"
              onClick={handleEscPosSerialPrint}
              disabled={serialBusy}
              className="px-4 py-2.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-60 text-slate-800 dark:text-slate-100 text-xs font-bold flex items-center justify-center gap-2 border border-slate-200 dark:border-slate-700 cursor-pointer"
              title="Hubungkan langsung ke alat printer struk USB/Bluetooth Serial (ESC/POS)"
            >
              <Usb className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
              <span>
                {serialBusy
                  ? 'Mengirim ke Alat Struk...'
                  : 'Hubungkan Alat Struk USB (ESC/POS)'}
              </span>
            </button>

            <button
              type="button"
              onClick={handleBrowserPrint}
              className="px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold flex items-center justify-center gap-2 shadow-md shadow-blue-600/20 cursor-pointer"
            >
              <Printer className="w-4 h-4" />
              <span>Cetak Struk Sekarang (Printer / PDF)</span>
            </button>
          </div>
        </div>
      </div>

      {/* Isolated Print-Only Container on document.body */}
      {typeof document !== 'undefined' &&
        createPortal(
          <div
            id="thermal-receipt-print-area"
            className={`hidden ${paperWidth === '58mm' ? 'thermal-58mm' : 'thermal-80mm'}`}
          >
            <ThermalReceiptContent receipt={receipt} user={user} paperWidth={paperWidth} />
          </div>,
          document.body
        )}
    </>
  );
};
