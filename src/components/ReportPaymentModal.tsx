import React, { useEffect, useState } from 'react';
import {
  X,
  QrCode,
  CheckCircle2,
  Clock,
  AlertCircle,
  Download,
  RefreshCw,
  ShieldCheck,
  FileSpreadsheet,
} from 'lucide-react';
import { ReportPaymentRequest, User } from '../types';
import { apiFetch, parseApiResponse } from '../utils/api';

interface ReportPaymentModalProps {
  isOpen: boolean;
  onClose: () => void;
  user: User;
  paymentStatus: 'unpaid' | 'pending' | 'approved' | 'rejected';
  latestPayment: ReportPaymentRequest | null;
  timelineLabel?: string;
  onStatusUpdated: (
    status: 'unpaid' | 'pending' | 'approved' | 'rejected',
    payment: ReportPaymentRequest | null
  ) => void;
  onProceedDownload: () => void;
}

export const ReportPaymentModal: React.FC<ReportPaymentModalProps> = ({
  isOpen,
  onClose,
  user,
  paymentStatus,
  latestPayment,
  timelineLabel,
  onStatusUpdated,
  onProceedDownload,
}) => {
  const [payerName, setPayerName] = useState(user.fullName || '');
  const [paymentNote, setPaymentNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [checking, setChecking] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [qrImgFailed, setQrImgFailed] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setErrorMsg(null);
      setSuccessMsg(null);
      if (!payerName) {
        setPayerName(user.fullName || '');
      }
    }
  }, [isOpen, user.fullName]);

  const refreshStatus = async (silent = false) => {
    if (!silent) setChecking(true);
    setErrorMsg(null);
    try {
      const res = await apiFetch(
        `/api/report-payments/status?userId=${encodeURIComponent(user.id)}`
      );
      const data = await parseApiResponse(res);
      if (!res.ok) {
        throw new Error(data.error || 'Gagal memeriksa status verifikasi.');
      }
      onStatusUpdated(data.status || 'unpaid', data.payment || null);
      if (data.status === 'approved') {
        setSuccessMsg('Pembayaran telah diverifikasi Admin! Akses unduh Excel (.XLSX) kini terbuka.');
      }
    } catch (err: any) {
      if (!silent) setErrorMsg(err.message);
    } finally {
      if (!silent) setChecking(false);
    }
  };

  // Poll automatically while customer waits for Admin verification
  useEffect(() => {
    if (!isOpen || paymentStatus !== 'pending') return;
    const interval = setInterval(() => {
      refreshStatus(true);
    }, 5000);
    return () => clearInterval(interval);
  }, [isOpen, paymentStatus, user.id]);

  if (!isOpen) return null;

  const handleConfirmPaid = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const res = await apiFetch('/api/report-payments/confirm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId: user.id,
          payerName: payerName.trim() || user.fullName,
          paymentNote: paymentNote.trim(),
        }),
      });
      const data = await parseApiResponse(res);
      if (!res.ok) {
        throw new Error(data.error || 'Gagal mengirim konfirmasi pembayaran.');
      }
      onStatusUpdated(data.status || 'pending', data.payment || null);
      setSuccessMsg(
        data.message ||
          'Konfirmasi pembayaran berhasil dikirim. Menunggu verifikasi Admin.'
      );
      setPaymentNote('');
    } catch (err: any) {
      setErrorMsg(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/70 backdrop-blur-xs p-3 sm:p-4 overflow-y-auto">
      <div className="bg-white dark:bg-slate-900 rounded-2xl shadow-2xl max-w-lg w-full overflow-hidden border border-slate-200 dark:border-slate-800 my-4">
        {/* Modal Header */}
        <div className="px-6 py-4 bg-slate-900 text-white flex items-center justify-between gap-3 border-b border-slate-800">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-blue-600 text-white flex items-center justify-center shrink-0">
              <QrCode className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h3 className="font-bold text-sm sm:text-base truncate">
                Bayar QRIS untuk Unduh Laporan Excel
              </h3>
              <p className="text-xs text-slate-300 truncate">
                {user.businessName} &middot; {timelineLabel || 'Laporan Keuangan SAK EMKM'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-400 hover:text-white p-1.5 rounded-lg hover:bg-slate-800 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-6 space-y-5 max-h-[82vh] overflow-y-auto">
          {/* Amount & Access Summary */}
          <div className="flex items-center justify-between p-4 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700">
            <div>
              <div className="text-xs text-slate-500 dark:text-slate-400 font-medium">
                Biaya Akses Unduh Laporan Excel (.XLSX)
              </div>
              <div className="text-2xl font-black font-mono tabular-nums text-slate-900 dark:text-white mt-0.5">
                Rp 10.000
              </div>
            </div>
            <div className="text-right">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">Status Akses</div>
              {paymentStatus === 'approved' ? (
                <div className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-700 dark:text-emerald-400 mt-0.5">
                  <CheckCircle2 className="w-4 h-4" />
                  <span>Terverifikasi</span>
                </div>
              ) : paymentStatus === 'pending' ? (
                <div className="inline-flex items-center gap-1.5 text-xs font-bold text-amber-700 dark:text-amber-400 mt-0.5">
                  <Clock className="w-4 h-4" />
                  <span>Menunggu Admin</span>
                </div>
              ) : paymentStatus === 'rejected' ? (
                <div className="inline-flex items-center gap-1.5 text-xs font-bold text-rose-700 dark:text-rose-400 mt-0.5">
                  <AlertCircle className="w-4 h-4" />
                  <span>Perlu Konfirmasi Ulang</span>
                </div>
              ) : (
                <div className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-700 dark:text-slate-300 mt-0.5">
                  <FileSpreadsheet className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                  <span>Belum Dibayar</span>
                </div>
              )}
            </div>
          </div>

          {errorMsg && (
            <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-xs flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          {successMsg && (
            <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300 text-xs flex items-start gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{successMsg}</span>
            </div>
          )}

          {/* STATE 1: APPROVED */}
          {paymentStatus === 'approved' && (
            <div className="space-y-4">
              <div className="p-5 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-center space-y-2">
                <CheckCircle2 className="w-10 h-10 text-emerald-600 dark:text-emerald-400 mx-auto" />
                <h4 className="font-bold text-sm text-slate-900 dark:text-white">
                  Pembayaran QRIS Terverifikasi!
                </h4>
                <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                  Admin FinSight telah memverifikasi pembayaran Rp 10.000 Anda. Anda sekarang dapat mengakses dan mengunduh file Laporan Keuangan Excel (.XLSX).
                </p>
                {latestPayment?.verifiedAt && (
                  <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                    Diverifikasi oleh {latestPayment.verifiedBy || 'Admin'} &middot;{' '}
                    {new Date(latestPayment.verifiedAt).toLocaleString('id-ID')}
                  </p>
                )}
              </div>

              <button
                type="button"
                onClick={() => {
                  onProceedDownload();
                  onClose();
                }}
                className="w-full py-3 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs sm:text-sm flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                <Download className="w-4 h-4" />
                <span>Unduh Laporan Keuangan Excel (.XLSX)</span>
              </button>
            </div>
          )}

          {/* STATE 2: PENDING VERIFICATION */}
          {paymentStatus === 'pending' && (
            <div className="space-y-4">
              <div className="p-5 rounded-xl bg-amber-50/80 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 space-y-2.5 text-center">
                <Clock className="w-10 h-10 text-amber-600 dark:text-amber-400 mx-auto" />
                <h4 className="font-bold text-sm text-slate-900 dark:text-white">
                  Menunggu Verifikasi Pembayaran oleh Admin
                </h4>
                <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                  Konfirmasi pembayaran QRIS <b>Rp 10.000</b> Anda sudah masuk ke Dashboard Admin FinSight. Mohon tunggu sebentar hingga Admin memverifikasi pembayaran Anda agar akses unduh Excel terbuka.
                </p>

                {latestPayment && (
                  <div className="pt-2 border-t border-amber-200/70 dark:border-amber-800/70 text-[11px] text-slate-600 dark:text-slate-300 space-y-0.5 font-mono">
                    <div>ID Konfirmasi: {latestPayment.id}</div>
                    <div>
                      Pengirim: {latestPayment.payerName || user.fullName} &middot;{' '}
                      {new Date(latestPayment.createdAt).toLocaleString('id-ID')}
                    </div>
                  </div>
                )}
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => refreshStatus(false)}
                  disabled={checking}
                  className="flex-1 py-2.5 px-4 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-xs font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${checking ? 'animate-spin' : ''}`} />
                  <span>{checking ? 'Memeriksa...' : 'Cek Status Verifikasi'}</span>
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  className="py-2.5 px-4 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-semibold cursor-pointer"
                >
                  Tutup
                </button>
              </div>
            </div>
          )}

          {/* STATE 3: UNPAID OR REJECTED -> SHOW QRIS + CONFIRM PAID BUTTON */}
          {(paymentStatus === 'unpaid' || paymentStatus === 'rejected') && (
            <form onSubmit={handleConfirmPaid} className="space-y-4">
              {paymentStatus === 'rejected' && (
                <div className="p-3.5 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-xs text-rose-800 dark:text-rose-200 space-y-1">
                  <div className="font-bold flex items-center gap-1.5">
                    <AlertCircle className="w-4 h-4 shrink-0" />
                    <span>Konfirmasi Sebelumnya Ditolak Admin</span>
                  </div>
                  <p>
                    {latestPayment?.adminNote
                      ? `Catatan Admin: ${latestPayment.adminNote}`
                      : 'Pembayaran belum ditemukan atau nominal belum sesuai. Silakan lakukan pembayaran Rp 10.000 via QRIS di bawah lalu konfirmasi ulang.'}
                  </p>
                </div>
              )}

              {/* QRIS Code Frame */}
              <div className="flex flex-col items-center p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-3">
                <div className="text-xs font-bold text-slate-800 dark:text-slate-100 text-center">
                  Scan QRIS di Bawah Ini (Nominal: Rp 10.000)
                </div>

                <div className="bg-white p-3 rounded-xl border border-slate-200 shadow-xs w-56 h-56 flex items-center justify-center">
                  {!qrImgFailed ? (
                    <img
                      src="/assets/aistudio/6109613802476212738_767ba9ad.jpg"
                      alt="Kode QRIS Pembayaran Rp 10.000 FinSight"
                      referrerPolicy="no-referrer"
                      onError={() => setQrImgFailed(true)}
                      className="w-full h-full object-contain"
                    />
                  ) : (
                    <div className="text-center text-slate-500 space-y-2 p-3">
                      <QrCode className="w-12 h-12 mx-auto text-slate-400" />
                      <div className="text-xs font-semibold">QRIS FinSight Rp 10.000</div>
                    </div>
                  )}
                </div>

                <p className="text-[11px] text-slate-500 dark:text-slate-400 text-center leading-relaxed max-w-sm">
                  Buka aplikasi GoPay, OVO, DANA, ShopeePay, atau Mobile Banking Anda, scan QRIS di atas dengan nominal tepat{' '}
                  <b className="text-slate-800 dark:text-slate-100">Rp 10.000</b>, lalu tekan tombol{' '}
                  <b className="text-blue-700 dark:text-blue-400">Konfirmasi Sudah Bayar</b>.
                </p>
              </div>

              {/* Optional confirmation details */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1">
                    Nama Pengirim / Akun
                  </label>
                  <input
                    type="text"
                    value={payerName}
                    onChange={(e) => setPayerName(e.target.value)}
                    placeholder="Nama pemilik rekening / e-wallet"
                    maxLength={80}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1">
                    Catatan / Jam Bayar (Opsional)
                  </label>
                  <input
                    type="text"
                    value={paymentNote}
                    onChange={(e) => setPaymentNote(e.target.value)}
                    placeholder="Contoh: BCA / GoPay jam 20:30"
                    maxLength={200}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>
              </div>

              <div className="flex items-center gap-2 pt-1">
                <button
                  type="submit"
                  disabled={submitting}
                  className="flex-1 py-3 px-4 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white font-bold text-xs sm:text-sm flex items-center justify-center gap-2 transition-colors cursor-pointer"
                >
                  <ShieldCheck className="w-4 h-4" />
                  <span>
                    {submitting
                      ? 'Mengirim Konfirmasi...'
                      : paymentStatus === 'rejected'
                      ? 'Konfirmasi Sudah Bayar Ulang (Rp 10.000)'
                      : 'Konfirmasi Sudah Bayar (Rp 10.000)'}
                  </span>
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};
