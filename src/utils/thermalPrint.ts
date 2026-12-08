import { ReceiptPayload, Transaction, User } from '../types';

export type ReceiptPaperWidth = '58mm' | '80mm';

export function formatRpPlain(amount: number): string {
  const rounded = Math.round(Number(amount || 0));
  return 'Rp ' + rounded.toLocaleString('id-ID');
}

export function transactionToReceiptPayload(tx: Transaction): ReceiptPayload {
  const items =
    tx.items && tx.items.length > 0
      ? tx.items
      : tx.cartItems && tx.cartItems.length > 0
      ? tx.cartItems
      : undefined;

  return {
    referenceNo: tx.referenceNo || `TX-${tx.id.slice(-8).toUpperCase()}`,
    date: tx.date || new Date().toISOString().split('T')[0],
    time: tx.time || '',
    description: tx.description,
    category: tx.category,
    type: tx.type,
    paymentMethod: tx.paymentMethod || 'Tunai',
    total: Number(tx.amount || 0),
    notes: tx.notes,
    source: tx.source,
    items,
  };
}

function sanitizeAscii(text: string): string {
  return (text || '')
    .normalize('NFKD')
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function wrapText(text: string, maxLen: number): string[] {
  const clean = sanitizeAscii(text);
  if (!clean) return [''];
  const words = clean.split(' ');
  const lines: string[] = [];
  let current = '';

  for (const w of words) {
    if (w.length > maxLen) {
      if (current) {
        lines.push(current);
        current = '';
      }
      for (let i = 0; i < w.length; i += maxLen) {
        lines.push(w.slice(i, i + maxLen));
      }
    } else if (!current) {
      current = w;
    } else if (current.length + 1 + w.length <= maxLen) {
      current += ' ' + w;
    } else {
      lines.push(current);
      current = w;
    }
  }
  if (current) lines.push(current);
  return lines;
}

function formatColumns(left: string, right: string, cols: number): string {
  const cleanLeft = sanitizeAscii(left);
  const cleanRight = sanitizeAscii(right);
  const minSpace = 1;
  const maxLeftLen = Math.max(4, cols - cleanRight.length - minSpace);
  const clippedLeft =
    cleanLeft.length > maxLeftLen ? cleanLeft.slice(0, maxLeftLen - 1) + '.' : cleanLeft;
  const spaces = Math.max(minSpace, cols - clippedLeft.length - cleanRight.length);
  return clippedLeft + ' '.repeat(spaces) + cleanRight;
}

export function buildEscPosReceiptBytes(
  receipt: ReceiptPayload,
  user: User,
  width: ReceiptPaperWidth = '58mm'
): Uint8Array {
  const cols = width === '58mm' ? 32 : 48;
  const divider = '-'.repeat(cols);
  const doubleDivider = '='.repeat(cols);

  const bytes: number[] = [];
  const pushBytes = (...arr: number[]) => bytes.push(...arr);
  const pushText = (str: string) => {
    const ascii = sanitizeAscii(str);
    for (let i = 0; i < ascii.length; i++) {
      bytes.push(ascii.charCodeAt(i));
    }
    bytes.push(0x0a); // LF
  };

  // ESC @ - Initialize printer
  pushBytes(0x1b, 0x40);

  // Center align store header
  pushBytes(0x1b, 0x61, 0x01); // ESC a 1
  pushBytes(0x1b, 0x45, 0x01); // Bold on
  pushBytes(0x1d, 0x21, 0x01); // Double height
  pushText(user.businessName || 'FINSIGHT UMKM');
  pushBytes(0x1d, 0x21, 0x00); // Normal size
  pushBytes(0x1b, 0x45, 0x00); // Bold off

  if (user.city && user.city !== '-') {
    wrapText(user.city, cols).forEach(pushText);
  }
  if (user.phone && user.phone !== '-') {
    pushText(`Telp: ${user.phone}`);
  }

  // Left align receipt body
  pushBytes(0x1b, 0x61, 0x00); // ESC a 0
  pushText(doubleDivider);
  pushText(formatColumns('No. Struk', receipt.referenceNo, cols));
  pushText(formatColumns('Tanggal', `${receipt.date} ${receipt.time || ''}`.trim(), cols));
  pushText(formatColumns('Kasir', user.fullName || 'Kasir', cols));
  pushText(formatColumns('Bayar', receipt.paymentMethod || 'Tunai', cols));
  pushText(divider);

  if (receipt.items && receipt.items.length > 0) {
    for (const item of receipt.items) {
      wrapText(item.name, cols).forEach(pushText);
      const qtyLine = `  ${item.qty} x ${formatRpPlain(item.price)}`;
      const lineTotal = formatRpPlain(item.total || item.qty * item.price);
      pushText(formatColumns(qtyLine, lineTotal, cols));
    }
  } else {
    wrapText(receipt.description || 'Transaksi Belanja', cols).forEach(pushText);
    if (receipt.category) {
      pushText(formatColumns(`Kategori: ${receipt.category}`, formatRpPlain(receipt.total), cols));
    }
  }

  pushText(divider);
  pushBytes(0x1b, 0x45, 0x01); // Bold on
  pushText(formatColumns('TOTAL', formatRpPlain(receipt.total), cols));
  pushBytes(0x1b, 0x45, 0x00); // Bold off

  if (typeof receipt.cashReceived === 'number' && receipt.cashReceived > 0) {
    pushText(formatColumns('Tunai Diterima', formatRpPlain(receipt.cashReceived), cols));
    pushText(formatColumns('Kembalian', formatRpPlain(Math.max(0, receipt.change || 0)), cols));
  }

  if (receipt.notes) {
    pushText(divider);
    wrapText(`Catatan: ${receipt.notes}`, cols).forEach(pushText);
  }

  pushText(doubleDivider);

  // Center align footer
  pushBytes(0x1b, 0x61, 0x01);
  pushText('Terima kasih atas kunjungan Anda');
  pushText('Struk ini dicetak dari FinSight UMKM');

  // Feed 4 lines & partial cut
  pushBytes(0x1b, 0x64, 0x04); // ESC d 4
  pushBytes(0x1d, 0x56, 0x42, 0x00); // GS V B 0

  return new Uint8Array(bytes);
}

export function isWebSerialSupported(): boolean {
  return typeof navigator !== 'undefined' && 'serial' in navigator;
}

export async function printReceiptViaWebSerial(
  receipt: ReceiptPayload,
  user: User,
  width: ReceiptPaperWidth = '58mm',
  baudRate: number = 9600
): Promise<{ success: boolean; message: string }> {
  if (!isWebSerialSupported()) {
    return {
      success: false,
      message:
        'Browser ini belum mendukung koneksi USB/Serial langsung (Web Serial). Gunakan tombol "Cetak Struk (Printer / OS)" yang kompatibel dengan semua driver printer thermal.',
    };
  }

  let port: any = null;
  let writer: any = null;

  try {
    port = await (navigator as any).serial.requestPort();
    await port.open({ baudRate });

    if (!port.writable) {
      throw new Error('Port printer tidak dapat ditulis.');
    }

    const payload = buildEscPosReceiptBytes(receipt, user, width);
    writer = port.writable.getWriter();
    await writer.write(payload);

    return {
      success: true,
      message: `Struk berhasil dikirim langsung ke printer thermal (${width}, ${baudRate} bps).`,
    };
  } catch (err: any) {
    if (err?.name === 'NotFoundError' || err?.name === 'AbortError') {
      return {
        success: false,
        message: 'Pemilihan perangkat printer dibatalkan.',
      };
    }
    return {
      success: false,
      message: `Gagal mencetak via USB/Serial: ${err?.message || 'Periksa kabel atau pilih printer di driver OS.'}`,
    };
  } finally {
    try {
      if (writer) {
        writer.releaseLock();
      }
    } catch {
      // ignore cleanup
    }
    try {
      if (port) {
        await port.close();
      }
    } catch {
      // ignore cleanup
    }
  }
}
