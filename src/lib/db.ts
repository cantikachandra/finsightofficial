import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type {
  NotificationItem,
  ProductItem,
  ReportPaymentRequest,
  ReportPaymentStatus,
  SupportChatMessage,
  SupportChatThread,
  Transaction,
} from '../types/index.js';
import {
  getInitialSeedData,
  LEGACY_GMAIL_SEED_EMAILS,
  NEW_GMAIL_UMKM_USER_IDS,
  NEW_MALANG_DEMO_USER_IDS,
  UNTIL_DATE_11_TX_IDS,
  type DbEmailVerification,
  type DbSchema,
  type DbTokenRecord,
  type DbUser,
} from './seedData.js';
import { hashPassword, isPasswordHashed } from './auth.js';

export class DatabaseConfigError extends Error {
  statusCode: number;
  constructor(message: string, statusCode = 503) {
    super(message);
    this.name = 'DatabaseConfigError';
    this.statusCode = statusCode;
  }
}

let cachedClient: SupabaseClient | null = null;
let supabaseSeedPromise: Promise<void> | null = null;

function cleanEnvValue(raw: string | undefined): string {
  if (!raw) return '';
  return raw.trim().replace(/^["']|["']$/g, '').trim();
}

function getSupabaseCredentials() {
  const supabaseUrl = cleanEnvValue(
    process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL
  );
  const serviceRoleKey = cleanEnvValue(
    process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY
  );
  return { supabaseUrl, serviceRoleKey };
}

export function isSupabaseConfigured(): boolean {
  const { supabaseUrl, serviceRoleKey } = getSupabaseCredentials();
  return Boolean(supabaseUrl && serviceRoleKey);
}

function withHashedSeedUsers(schema: DbSchema): DbSchema {
  return {
    ...schema,
    users: schema.users.map((u) => ({
      ...u,
      passwordHash: isPasswordHashed(u.passwordHash)
        ? u.passwordHash
        : hashPassword(u.passwordHash),
    })),
  };
}

// Ephemeral in-memory fallback store initialized from seedData (zero fs reads/writes)
// Used automatically when SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY are not configured.
const globalForDb = globalThis as unknown as {
  __finsightMemoryDb?: DbSchema;
};

function getMemoryDb(): DbSchema {
  if (!globalForDb.__finsightMemoryDb) {
    globalForDb.__finsightMemoryDb = withHashedSeedUsers(getInitialSeedData());
  }
  return globalForDb.__finsightMemoryDb;
}

export function getSupabaseClient(): SupabaseClient {
  if (cachedClient) return cachedClient;

  const { supabaseUrl, serviceRoleKey } = getSupabaseCredentials();

  if (!supabaseUrl || !serviceRoleKey) {
    throw new DatabaseConfigError(
      'Database Supabase belum dikonfigurasi. Tambahkan SUPABASE_URL dan SUPABASE_SERVICE_ROLE_KEY pada environment variables.',
      503
    );
  }

  cachedClient = createClient(supabaseUrl, serviceRoleKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });

  return cachedClient;
}

function isMissingThemeColumnError(error: any): boolean {
  const msg = String(error?.message || '');
  return (
    (error?.code === 'PGRST204' || msg.includes('schema cache') || msg.includes('column')) &&
    msg.includes('theme_preference')
  );
}

function isMissingReportPaymentsTableError(error: any): boolean {
  const code = String(error?.code || '');
  const msg = String(error?.message || '').toLowerCase();
  return (
    (code === 'PGRST205' || code === '42P01' || msg.includes('schema cache') || msg.includes('does not exist')) &&
    msg.includes('report_payments')
  );
}

function throwIfDbError(error: any, context: string): never {
  console.error(`[Supabase ${context}]`, error);
  const msg = String(error?.message || '');
  const code = String(error?.code || '');

  if (code === 'PGRST205' || msg.includes('schema cache')) {
    throw new DatabaseConfigError(
      "Tabel database di Supabase belum dibuat atau cache skema belum diperbarui. Pastikan Anda sudah menjalankan isi supabase/schema.sql di SQL Editor pada project Supabase yang sama dengan SUPABASE_URL di Vercel, lalu jalankan: NOTIFY pgrst, 'reload schema';",
      503
    );
  }

  if (code === '42501' || msg.toLowerCase().includes('row-level security')) {
    throw new DatabaseConfigError(
      'Akses database ditolak oleh kebijakan Row Level Security (RLS). Pastikan environment SUPABASE_SERVICE_ROLE_KEY pada server menggunakan Service Role key (secret), bukan Publishable/Anon key.',
      503
    );
  }

  if (msg.toLowerCase().includes('invalid api key') || code === 'PGRST301') {
    throw new DatabaseConfigError(
      'Konfigurasi SUPABASE_SERVICE_ROLE_KEY tidak valid. Periksa Project Settings -> API di dashboard Supabase Anda.',
      503
    );
  }

  throw new Error(msg || `Gagal mengakses database (${context}).`);
}

// -----------------------------------------------------------------------------
// Row <-> Domain Mappers (snake_case PostgreSQL <-> camelCase API/UI)
// -----------------------------------------------------------------------------

function mapUserRow(row: any): DbUser {
  return {
    id: row.id,
    email: row.email,
    passwordHash: row.password_hash,
    fullName: row.full_name,
    businessName: row.business_name,
    businessType: row.business_type,
    phone: row.phone,
    city: row.city,
    qrisMerchantId: row.qris_merchant_id ?? undefined,
    isVerified: Boolean(row.is_verified),
    role: row.role,
    themePreference: row.theme_preference ?? undefined,
    createdAt: row.created_at,
  };
}

function toUserRow(user: DbUser, includeTheme = true) {
  const row: Record<string, any> = {
    id: user.id,
    email: user.email,
    password_hash: user.passwordHash,
    full_name: user.fullName,
    business_name: user.businessName,
    business_type: user.businessType,
    phone: user.phone,
    city: user.city,
    qris_merchant_id: user.qrisMerchantId ?? null,
    is_verified: user.isVerified,
    role: user.role,
    created_at: user.createdAt,
  };
  if (includeTheme && user.themePreference !== undefined) {
    row.theme_preference = user.themePreference;
  }
  return row;
}

function mapTransactionRow(row: any): Transaction {
  return {
    id: row.id,
    userId: row.user_id,
    date: row.date,
    time: row.time ?? undefined,
    description: row.description,
    category: row.category,
    type: row.type,
    amount: Number(row.amount || 0),
    source: row.source || 'manual',
    paymentMethod: row.payment_method || 'Tunai',
    referenceNo: row.reference_no || '',
    receiptImage: row.receipt_image ?? undefined,
    items: Array.isArray(row.items) ? row.items : undefined,
    notes: row.notes ?? undefined,
    createdAt: row.created_at,
  };
}

function toTransactionRow(tx: Transaction) {
  return {
    id: tx.id,
    user_id: tx.userId,
    date: tx.date,
    time: tx.time ?? null,
    description: tx.description,
    category: tx.category,
    type: tx.type,
    amount: Number(tx.amount || 0),
    source: tx.source || 'manual',
    payment_method: tx.paymentMethod || 'Tunai',
    reference_no: tx.referenceNo || '',
    receipt_image: tx.receiptImage ?? null,
    items: tx.items ?? null,
    notes: tx.notes ?? null,
    created_at: tx.createdAt,
  };
}

function mapProductRow(row: any): ProductItem {
  return {
    id: row.id,
    userId: row.user_id,
    name: row.name,
    category: row.category,
    costPrice: Number(row.cost_price || 0),
    sellingPrice: Number(row.selling_price || 0),
    stock: Number(row.stock || 0),
    unit: row.unit || 'Pcs',
  };
}

function toProductRow(prod: ProductItem) {
  return {
    id: prod.id,
    user_id: prod.userId,
    name: prod.name,
    category: prod.category,
    cost_price: Number(prod.costPrice || 0),
    selling_price: Number(prod.sellingPrice || 0),
    stock: Number(prod.stock || 0),
    unit: prod.unit || 'Pcs',
  };
}

function mapNotificationRow(row: any): NotificationItem {
  return {
    id: row.id,
    userId: row.user_id,
    title: row.title,
    message: row.message,
    type: row.type,
    amount: row.amount !== null && row.amount !== undefined ? Number(row.amount) : undefined,
    isRead: Boolean(row.is_read),
    createdAt: row.created_at,
  };
}

function toNotificationRow(notif: NotificationItem) {
  return {
    id: notif.id,
    user_id: notif.userId,
    title: notif.title,
    message: notif.message,
    type: notif.type,
    amount: notif.amount ?? null,
    is_read: notif.isRead,
    created_at: notif.createdAt,
  };
}

function mapSupportChatRow(row: any): SupportChatThread {
  return {
    id: row.id,
    userId: row.user_id ?? undefined,
    guestName: row.guest_name,
    guestEmail: row.guest_email || '',
    guestPhone: row.guest_phone || '',
    businessName: row.business_name || '',
    topic: row.topic || 'Umum',
    status: row.status,
    escalatedToAdmin: Boolean(row.escalated_to_admin),
    unreadByAdmin: Boolean(row.unread_by_admin),
    messages: Array.isArray(row.messages) ? (row.messages as SupportChatMessage[]) : [],
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function toSupportChatRow(thread: SupportChatThread) {
  return {
    id: thread.id,
    user_id: thread.userId ?? null,
    guest_name: thread.guestName,
    guest_email: thread.guestEmail || '',
    guest_phone: thread.guestPhone || '',
    business_name: thread.businessName || '',
    topic: thread.topic || 'Umum',
    status: thread.status,
    escalated_to_admin: thread.escalatedToAdmin,
    unread_by_admin: thread.unreadByAdmin,
    messages: thread.messages,
    created_at: thread.createdAt,
    updated_at: thread.updatedAt,
  };
}

function mapEmailVerificationRow(row: any): DbEmailVerification {
  return {
    id: row.id,
    email: row.email,
    code: row.code,
    purpose: row.purpose,
    sentAt: row.sent_at,
    expiresAt: row.expires_at,
    isUsed: Boolean(row.is_used),
  };
}

function mapTokenRow(row: any): DbTokenRecord {
  return {
    id: row.id,
    email: row.email,
    token: row.token,
    sentAt: row.sent_at,
    expiresAt: row.expires_at,
    isUsed: Boolean(row.is_used),
  };
}

function mapReportPaymentRow(row: any): ReportPaymentRequest {
  return {
    id: row.id,
    userId: row.user_id,
    userName: row.user_name,
    userEmail: row.user_email,
    businessName: row.business_name || 'Usaha Mandiri',
    amount: Number(row.amount || 10000),
    paymentMethod: 'QRIS',
    payerName: row.payer_name ?? undefined,
    paymentNote: row.payment_note ?? undefined,
    status: (row.status as ReportPaymentStatus) || 'pending',
    adminNote: row.admin_note ?? undefined,
    verifiedBy: row.verified_by ?? undefined,
    verifiedAt: row.verified_at ?? undefined,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function toReportPaymentRow(rec: ReportPaymentRequest) {
  return {
    id: rec.id,
    user_id: rec.userId,
    user_name: rec.userName,
    user_email: rec.userEmail,
    business_name: rec.businessName,
    amount: Number(rec.amount || 10000),
    payment_method: rec.paymentMethod || 'QRIS',
    payer_name: rec.payerName ?? null,
    payment_note: rec.paymentNote ?? null,
    status: rec.status,
    admin_note: rec.adminNote ?? null,
    verified_by: rec.verifiedBy ?? null,
    verified_at: rec.verifiedAt ?? null,
    created_at: rec.createdAt,
    updated_at: rec.updatedAt,
  };
}

// Automatically seeds baseline accounts & sample records into empty or pre-existing Supabase DBs
async function ensureSupabaseSeeded(): Promise<void> {
  if (!isSupabaseConfigured()) return;
  if (supabaseSeedPromise) return supabaseSeedPromise;

  supabaseSeedPromise = (async () => {
    try {
      const supabase = getSupabaseClient();
      const { data: existingUsers, error } = await supabase
        .from('users')
        .select('id, email, role, city');

      if (error) {
        throwIfDbError(error, 'ensureSupabaseSeeded:check');
      }

      const existingRows = existingUsers || [];
      const isInitialEmpty = existingRows.length === 0;
      const existingUserIds = new Set(existingRows.map((r: any) => String(r.id)));
      const existingEmails = new Set(
        existingRows.map((r: any) => String(r.email || '').toLowerCase().trim())
      );

      const seed = withHashedSeedUsers(getInitialSeedData());

      // Upgrade previous business-named seed emails (if present from an earlier build) to the updated 4 personal @gmail.com UMKM accounts
      const legacyEmailSet = new Set<string>(LEGACY_GMAIL_SEED_EMAILS);
      const legacyUserRowsToUpgrade = existingRows.filter(
        (r: any) =>
          NEW_GMAIL_UMKM_USER_IDS.includes(String(r.id) as any) &&
          legacyEmailSet.has(String(r.email || '').toLowerCase().trim())
      );
      if (legacyUserRowsToUpgrade.length > 0) {
        const upgradeIds = legacyUserRowsToUpgrade.map((r: any) => String(r.id));
        await supabase.from('users').delete().in('id', upgradeIds);
        for (const row of legacyUserRowsToUpgrade) {
          existingUserIds.delete(String(row.id));
          existingEmails.delete(String(row.email || '').toLowerCase().trim());
        }
      }

      // Sync existing seeded owner accounts so their city is updated to Malang
      const seedOwnerIds = new Set(
        seed.users.filter((u) => u.role === 'owner').map((u) => u.id)
      );
      const ownerIdsToMalang = existingRows
        .filter(
          (r: any) =>
            seedOwnerIds.has(String(r.id)) &&
            String(r.role || '') === 'owner' &&
            String(r.city || '') !== 'Malang'
        )
        .map((r: any) => String(r.id));
      if (ownerIdsToMalang.length > 0) {
        await supabase.from('users').update({ city: 'Malang' }).in('id', ownerIdsToMalang);
      }

      // Restore user_anonymous email to anonymous@finsight.id and keep sari.lestari89@gmail.com
      const demoEmailUpgrades: Array<{ id: string; legacyEmail: string; nextEmail: string }> = [
        {
          id: 'user_anonymous',
          legacyEmail: 'anonymous.umkm@gmail.com',
          nextEmail: 'anonymous@finsight.id',
        },
        {
          id: 'user_demo_02',
          legacyEmail: 'sari.roti@finsight.id',
          nextEmail: 'sari.lestari89@gmail.com',
        },
      ];
      for (const item of demoEmailUpgrades) {
        const matchRow = existingRows.find(
          (r: any) =>
            String(r.id) === item.id &&
            String(r.email || '').toLowerCase().trim() === item.legacyEmail
        );
        if (matchRow && !existingEmails.has(item.nextEmail)) {
          await supabase.from('users').update({ email: item.nextEmail }).eq('id', item.id);
          existingEmails.delete(item.legacyEmail);
          existingEmails.add(item.nextEmail);
        }
      }

      // Insert only seed users that do not conflict with existing ids or emails
      const missingUsers = seed.users.filter(
        (u) =>
          !existingUserIds.has(u.id) &&
          !existingEmails.has(u.email.toLowerCase().trim())
      );

      const newlyAddedUserIds = new Set<string>();
      if (missingUsers.length > 0) {
        let { error: usersUpsertErr } = await supabase
          .from('users')
          .upsert(missingUsers.map((u) => toUserRow(u, true)), {
            onConflict: 'id',
            ignoreDuplicates: true,
          });
        if (usersUpsertErr && isMissingThemeColumnError(usersUpsertErr)) {
          const retry = await supabase
            .from('users')
            .upsert(missingUsers.map((u) => toUserRow(u, false)), {
              onConflict: 'id',
              ignoreDuplicates: true,
            });
          usersUpsertErr = retry.error;
        }
        if (usersUpsertErr) {
          throwIfDbError(usersUpsertErr, 'ensureSupabaseSeeded:users');
        }
        for (const u of missingUsers) {
          existingUserIds.add(u.id);
          newlyAddedUserIds.add(u.id);
        }
      }

      const gmailUserIdSet = new Set<string>(NEW_GMAIL_UMKM_USER_IDS);
      const malangUserIdSet = new Set<string>(NEW_MALANG_DEMO_USER_IDS);
      const day11TxIdSet = new Set<string>(UNTIL_DATE_11_TX_IDS);

      if (isInitialEmpty) {
        if (seed.emailVerifications.length > 0) {
          const { error: evErr } = await supabase.from('email_verifications').upsert(
            seed.emailVerifications.map((ev) => ({
              id: ev.id,
              email: ev.email,
              code: ev.code,
              purpose: ev.purpose,
              sent_at: ev.sentAt,
              expires_at: ev.expiresAt,
              is_used: ev.isUsed,
            })),
            { onConflict: 'id', ignoreDuplicates: true }
          );
          if (evErr) console.warn('[Supabase Seed email_verifications]', evErr.message);
        }
        if (seed.products.length > 0) {
          const { error: prodErr } = await supabase
            .from('products')
            .upsert(seed.products.map(toProductRow), { onConflict: 'id', ignoreDuplicates: true });
          if (prodErr) console.warn('[Supabase Seed products]', prodErr.message);
        }
        if (seed.transactions.length > 0) {
          const { error: txErr } = await supabase
            .from('transactions')
            .upsert(seed.transactions.map(toTransactionRow), {
              onConflict: 'id',
              ignoreDuplicates: true,
            });
          if (txErr) console.warn('[Supabase Seed transactions]', txErr.message);
        }
        if (seed.notifications.length > 0) {
          const { error: notifErr } = await supabase
            .from('notifications')
            .upsert(seed.notifications.map(toNotificationRow), {
              onConflict: 'id',
              ignoreDuplicates: true,
            });
          if (notifErr) console.warn('[Supabase Seed notifications]', notifErr.message);
        }
        if (seed.supportChats.length > 0) {
          const { error: chatErr } = await supabase
            .from('support_chats')
            .upsert(seed.supportChats.map(toSupportChatRow), {
              onConflict: 'id',
              ignoreDuplicates: true,
            });
          if (chatErr) console.warn('[Supabase Seed support_chats]', chatErr.message);
        }
        return;
      }

      // Database already had users: idempotently sync missing data for new @gmail.com UMKM accounts,
      // new Malang demo accounts, missing Anonymous demo account data, and newly added day-9..11 transactions.
      let needsAnonDemoRestore = newlyAddedUserIds.has('user_anonymous');
      if (!needsAnonDemoRestore && existingUserIds.has('user_anonymous')) {
        const { count: anonTxCount, error: anonCntErr } = await supabase
          .from('transactions')
          .select('id', { count: 'exact', head: true })
          .eq('user_id', 'user_anonymous');
        if (!anonCntErr && (anonTxCount ?? 0) === 0) {
          needsAnonDemoRestore = true;
        }
      }

      const candidateProducts = seed.products.filter(
        (p) =>
          existingUserIds.has(p.userId) &&
          (newlyAddedUserIds.has(p.userId) ||
            gmailUserIdSet.has(p.userId) ||
            malangUserIdSet.has(p.userId) ||
            (needsAnonDemoRestore && p.userId === 'user_anonymous'))
      );
      if (candidateProducts.length > 0) {
        const { error: prodErr } = await supabase
          .from('products')
          .upsert(candidateProducts.map(toProductRow), {
            onConflict: 'id',
            ignoreDuplicates: true,
          });
        if (prodErr) console.warn('[Supabase Sync products]', prodErr.message);
      }

      const candidateTxs = seed.transactions.filter(
        (t) =>
          existingUserIds.has(t.userId) &&
          (newlyAddedUserIds.has(t.userId) ||
            gmailUserIdSet.has(t.userId) ||
            malangUserIdSet.has(t.userId) ||
            day11TxIdSet.has(t.id) ||
            (needsAnonDemoRestore && t.userId === 'user_anonymous'))
      );
      if (candidateTxs.length > 0) {
        const { error: txErr } = await supabase
          .from('transactions')
          .upsert(candidateTxs.map(toTransactionRow), {
            onConflict: 'id',
            ignoreDuplicates: true,
          });
        if (txErr) console.warn('[Supabase Sync transactions]', txErr.message);
      }

      const candidateNotifs = seed.notifications.filter(
        (n) =>
          existingUserIds.has(n.userId) &&
          (newlyAddedUserIds.has(n.userId) ||
            gmailUserIdSet.has(n.userId) ||
            malangUserIdSet.has(n.userId) ||
            (needsAnonDemoRestore && n.userId === 'user_anonymous'))
      );
      if (candidateNotifs.length > 0) {
        const { error: notifErr } = await supabase
          .from('notifications')
          .upsert(candidateNotifs.map(toNotificationRow), {
            onConflict: 'id',
            ignoreDuplicates: true,
          });
        if (notifErr) console.warn('[Supabase Sync notifications]', notifErr.message);
      }
    } catch (err) {
      supabaseSeedPromise = null;
      if (err instanceof DatabaseConfigError) {
        throw err;
      }
      console.warn('[Supabase AutoSeed Warning]:', err);
    }
  })();

  return supabaseSeedPromise;
}

export async function testDatabaseConnection(): Promise<{
  mode: 'supabase' | 'memory';
  ok: boolean;
  userCount: number;
  error?: string;
}> {
  if (!isSupabaseConfigured()) {
    return {
      mode: 'memory',
      ok: true,
      userCount: getMemoryDb().users.length,
    };
  }
  try {
    await ensureSupabaseSeeded();
    const supabase = getSupabaseClient();
    const { count, error } = await supabase
      .from('users')
      .select('id', { count: 'exact', head: true });
    if (error) throwIfDbError(error, 'healthCheck');
    return {
      mode: 'supabase',
      ok: true,
      userCount: Number(count || 0),
    };
  } catch (err: any) {
    return {
      mode: 'supabase',
      ok: false,
      userCount: 0,
      error: err?.message || 'Gagal terhubung ke database Supabase.',
    };
  }
}

export function normalizePhoneDigits(phone: string): string {
  const digits = String(phone || '').replace(/[^0-9]/g, '');
  if (!digits) return '';
  if (digits.startsWith('62') && digits.length >= 10) {
    return '0' + digits.slice(2);
  }
  if (digits.startsWith('8') && digits.length >= 9) {
    return '0' + digits;
  }
  return digits;
}

function escapeIlikePattern(val: string): string {
  return val.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

// -----------------------------------------------------------------------------
// Users
// -----------------------------------------------------------------------------

export async function getAllUsers(): Promise<DbUser[]> {
  if (!isSupabaseConfigured()) {
    return [...getMemoryDb().users].sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
  }
  await ensureSupabaseSeeded();
  const supabase = getSupabaseClient();
  const { data, error } = await supabase
    .from('users')
    .select('*')
    .order('created_at', { ascending: false });
  if (error) throwIfDbError(error, 'getAllUsers');
  return (data || []).map(mapUserRow);
}

export async function findUserById(userId: string): Promise<DbUser | null> {
  if (!isSupabaseConfigured()) {
    return getMemoryDb().users.find((u) => u.id === userId) || null;
  }
  await ensureSupabaseSeeded();
  const supabase = getSupabaseClient();
  const { data, error } = await supabase.from('users').select('*').eq('id', userId).maybeSingle();
  if (error) throwIfDbError(error, 'findUserById');
  return data ? mapUserRow(data) : null;
}

export async function findUserByEmail(email: string): Promise<DbUser | null> {
  const cleanEmail = email.toLowerCase().trim();
  if (!cleanEmail) return null;
  if (!isSupabaseConfigured()) {
    return getMemoryDb().users.find((u) => u.email.toLowerCase().trim() === cleanEmail) || null;
  }
  await ensureSupabaseSeeded();
  const supabase = getSupabaseClient();
  const { data, error } = await supabase
    .from('users')
    .select('*')
    .ilike('email', escapeIlikePattern(cleanEmail))
    .limit(1)
    .maybeSingle();
  if (error) throwIfDbError(error, 'findUserByEmail');
  return data ? mapUserRow(data) : null;
}

export async function findUserByEmailOrPhone(input: string): Promise<DbUser | null> {
  const cleanInput = input.toLowerCase().trim();
  if (!cleanInput) return null;
  const lookupEmail = cleanInput === 'anonymous' ? 'anonymous@finsight.id' : cleanInput;

  const byEmail = await findUserByEmail(lookupEmail);
  if (byEmail) return byEmail;

  const normalizedTarget = normalizePhoneDigits(cleanInput);
  if (normalizedTarget.length < 8) return null;

  const allUsers = await getAllUsers();
  return (
    allUsers.find((u) => u.phone && normalizePhoneDigits(u.phone) === normalizedTarget) || null
  );
}

export async function isPhoneRegistered(phone: string, excludeUserId?: string): Promise<boolean> {
  const normalizedTarget = normalizePhoneDigits(phone);
  if (!normalizedTarget) return false;

  if (!isSupabaseConfigured()) {
    return getMemoryDb().users.some(
      (u) =>
        u.id !== excludeUserId && u.phone && normalizePhoneDigits(u.phone) === normalizedTarget
    );
  }

  await ensureSupabaseSeeded();
  const supabase = getSupabaseClient();
  const { data, error } = await supabase.from('users').select('id, phone');
  if (error) throwIfDbError(error, 'isPhoneRegistered');

  return (data || []).some(
    (row: any) =>
      row.id !== excludeUserId &&
      row.phone &&
      normalizePhoneDigits(String(row.phone)) === normalizedTarget
  );
}

export async function createUser(user: DbUser): Promise<DbUser> {
  const normalizedUser: DbUser = {
    ...user,
    email: user.email.toLowerCase().trim(),
    passwordHash: isPasswordHashed(user.passwordHash)
      ? user.passwordHash
      : hashPassword(user.passwordHash),
  };

  if (!isSupabaseConfigured()) {
    getMemoryDb().users.push(normalizedUser);
    return normalizedUser;
  }
  await ensureSupabaseSeeded();
  const supabase = getSupabaseClient();
  let { data, error } = await supabase
    .from('users')
    .insert(toUserRow(normalizedUser, true))
    .select('*')
    .single();
  if (error && isMissingThemeColumnError(error)) {
    const retry = await supabase
      .from('users')
      .insert(toUserRow(normalizedUser, false))
      .select('*')
      .single();
    data = retry.data;
    error = retry.error;
  }
  if (error) throwIfDbError(error, 'createUser');
  return mapUserRow(data);
}

export async function updateUser(
  userId: string,
  patch: Partial<
    Pick<
      DbUser,
      | 'fullName'
      | 'businessName'
      | 'businessType'
      | 'phone'
      | 'city'
      | 'isVerified'
      | 'passwordHash'
      | 'themePreference'
    >
  >
): Promise<DbUser | null> {
  const safePasswordHash =
    patch.passwordHash !== undefined
      ? isPasswordHashed(patch.passwordHash)
        ? patch.passwordHash
        : hashPassword(patch.passwordHash)
      : undefined;

  if (!isSupabaseConfigured()) {
    const user = getMemoryDb().users.find((u) => u.id === userId);
    if (!user) return null;
    if (patch.fullName !== undefined) user.fullName = patch.fullName;
    if (patch.businessName !== undefined) user.businessName = patch.businessName;
    if (patch.businessType !== undefined) user.businessType = patch.businessType;
    if (patch.phone !== undefined) user.phone = patch.phone;
    if (patch.city !== undefined) user.city = patch.city;
    if (patch.isVerified !== undefined) user.isVerified = patch.isVerified;
    if (safePasswordHash !== undefined) user.passwordHash = safePasswordHash;
    if (patch.themePreference !== undefined) user.themePreference = patch.themePreference;
    return user;
  }

  await ensureSupabaseSeeded();
  const supabase = getSupabaseClient();
  const updatePayload: Record<string, any> = {};
  if (patch.fullName !== undefined) updatePayload.full_name = patch.fullName;
  if (patch.businessName !== undefined) updatePayload.business_name = patch.businessName;
  if (patch.businessType !== undefined) updatePayload.business_type = patch.businessType;
  if (patch.phone !== undefined) updatePayload.phone = patch.phone;
  if (patch.city !== undefined) updatePayload.city = patch.city;
  if (patch.isVerified !== undefined) updatePayload.is_verified = patch.isVerified;
  if (safePasswordHash !== undefined) updatePayload.password_hash = safePasswordHash;
  if (patch.themePreference !== undefined) updatePayload.theme_preference = patch.themePreference;

  if (Object.keys(updatePayload).length === 0) {
    return findUserById(userId);
  }

  let { data, error } = await supabase
    .from('users')
    .update(updatePayload)
    .eq('id', userId)
    .select('*')
    .maybeSingle();
  if (error && isMissingThemeColumnError(error)) {
    delete updatePayload.theme_preference;
    if (Object.keys(updatePayload).length === 0) {
      return findUserById(userId);
    }
    const retry = await supabase
      .from('users')
      .update(updatePayload)
      .eq('id', userId)
      .select('*')
      .maybeSingle();
    data = retry.data;
    error = retry.error;
  }
  if (error) throwIfDbError(error, 'updateUser');
  return data ? mapUserRow(data) : null;
}

export async function ensureSeedAccountByEmail(email: string): Promise<DbUser | null> {
  const clean = email.toLowerCase().trim();
  const existingByEmail = await findUserByEmail(clean);
  if (existingByEmail) return existingByEmail;

  const seedMatch = getInitialSeedData().users.find((u) => u.email.toLowerCase() === clean);
  if (!seedMatch) return null;

  const existingById = await findUserById(seedMatch.id);
  if (existingById) return existingById;

  let created: DbUser;
  try {
    created = await createUser(seedMatch);
  } catch (err: any) {
    const recovered = (await findUserByEmail(clean)) || (await findUserById(seedMatch.id));
    if (!recovered) throw err;
    created = recovered;
  }
  await ensureSeedAssetsForUser(seedMatch.id, created.id);
  return created;
}

async function ensureSeedAssetsForUser(seedUserId: string, targetUserId: string): Promise<void> {
  const seed = getInitialSeedData();
  const seedProducts = seed.products
    .filter((p) => p.userId === seedUserId)
    .map((p) => ({ ...p, userId: targetUserId }));
  const seedTxs = seed.transactions
    .filter((t) => t.userId === seedUserId)
    .map((t) => ({ ...t, userId: targetUserId }));
  const seedNotifs = seed.notifications
    .filter((n) => n.userId === seedUserId)
    .map((n) => ({ ...n, userId: targetUserId }));

  if (!isSupabaseConfigured()) {
    const mem = getMemoryDb();
    const existingTxCount = mem.transactions.filter((t) => t.userId === targetUserId).length;
    if (existingTxCount > 0) return;

    const existingProdIds = new Set(mem.products.map((p) => p.id));
    for (const p of seedProducts) {
      if (!existingProdIds.has(p.id)) mem.products.push(p);
    }
    const existingTxIds = new Set(mem.transactions.map((t) => t.id));
    for (const t of seedTxs) {
      if (!existingTxIds.has(t.id)) mem.transactions.push(t);
    }
    const existingNotifIds = new Set(mem.notifications.map((n) => n.id));
    for (const n of seedNotifs) {
      if (!existingNotifIds.has(n.id)) mem.notifications.push(n);
    }
    return;
  }

  const supabase = getSupabaseClient();
  const { count: txCount, error: cntErr } = await supabase
    .from('transactions')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', targetUserId);
  if (cntErr || (txCount ?? 0) > 0) return;

  if (seedProducts.length > 0) {
    await supabase
      .from('products')
      .upsert(seedProducts.map(toProductRow), { onConflict: 'id', ignoreDuplicates: true });
  }
  if (seedTxs.length > 0) {
    await supabase
      .from('transactions')
      .upsert(seedTxs.map(toTransactionRow), { onConflict: 'id', ignoreDuplicates: true });
  }
  if (seedNotifs.length > 0) {
    await supabase
      .from('notifications')
      .upsert(seedNotifs.map(toNotificationRow), { onConflict: 'id', ignoreDuplicates: true });
  }
}

async function ensureAnonymousDemoAssets(targetUserId: string): Promise<void> {
  await ensureSeedAssetsForUser('user_anonymous', targetUserId);
}

export async function ensureDefaultAnonymousUser(): Promise<DbUser> {
  let anonUser =
    (await findUserById('user_anonymous')) ||
    (await findUserByEmail('anonymous@finsight.id'));

  if (!anonUser) {
    const seedAnon = getInitialSeedData().users.find((u) => u.id === 'user_anonymous')!;
    try {
      anonUser = await createUser(seedAnon);
    } catch (err: any) {
      const recovered =
        (await findUserById('user_anonymous')) ||
        (await findUserByEmail('anonymous@finsight.id'));
      if (!recovered) throw err;
      anonUser = recovered;
    }
  }

  await ensureAnonymousDemoAssets(anonUser.id);
  return anonUser;
}

// -----------------------------------------------------------------------------
// Email Verifications, Magic Links, Password Resets
// -----------------------------------------------------------------------------

export async function createEmailVerification(record: DbEmailVerification): Promise<void> {
  if (!isSupabaseConfigured()) {
    getMemoryDb().emailVerifications.push(record);
    return;
  }
  const supabase = getSupabaseClient();
  const { error } = await supabase.from('email_verifications').insert({
    id: record.id,
    email: record.email,
    code: record.code,
    purpose: record.purpose,
    sent_at: record.sentAt,
    expires_at: record.expiresAt,
    is_used: record.isUsed,
  });
  if (error) throwIfDbError(error, 'createEmailVerification');
}

export async function findLatestUnusedVerification(
  email: string
): Promise<DbEmailVerification | null> {
  const cleanEmail = email.toLowerCase().trim();
  if (!isSupabaseConfigured()) {
    return (
      getMemoryDb()
        .emailVerifications.filter((v) => v.email.toLowerCase() === cleanEmail && !v.isUsed)
        .sort((a, b) => new Date(b.sentAt).getTime() - new Date(a.sentAt).getTime())[0] || null
    );
  }
  const supabase = getSupabaseClient();
  const { data, error } = await supabase
    .from('email_verifications')
    .select('*')
    .eq('email', cleanEmail)
    .eq('is_used', false)
    .order('sent_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throwIfDbError(error, 'findLatestUnusedVerification');
  return data ? mapEmailVerificationRow(data) : null;
}

export async function markVerificationUsed(id: string): Promise<void> {
  if (!isSupabaseConfigured()) {
    const rec = getMemoryDb().emailVerifications.find((v) => v.id === id);
    if (rec) rec.isUsed = true;
    return;
  }
  const supabase = getSupabaseClient();
  const { error } = await supabase
    .from('email_verifications')
    .update({ is_used: true })
    .eq('id', id);
  if (error) throwIfDbError(error, 'markVerificationUsed');
}

export async function getRecentEmailVerifications(
  email?: string,
  limit = 10
): Promise<DbEmailVerification[]> {
  if (!isSupabaseConfigured()) {
    let logs = [...getMemoryDb().emailVerifications].reverse();
    if (email) {
      const clean = email.toLowerCase().trim();
      logs = logs.filter((l) => l.email.toLowerCase() === clean);
    }
    return logs.slice(0, limit);
  }
  const supabase = getSupabaseClient();
  let query = supabase
    .from('email_verifications')
    .select('*')
    .order('sent_at', { ascending: false })
    .limit(limit);

  if (email) {
    query = query.eq('email', email.toLowerCase().trim());
  }

  const { data, error } = await query;
  if (error) throwIfDbError(error, 'getRecentEmailVerifications');
  return (data || []).map(mapEmailVerificationRow);
}

export async function createMagicLink(record: DbTokenRecord): Promise<void> {
  if (!isSupabaseConfigured()) {
    getMemoryDb().magicLinks.push(record);
    return;
  }
  const supabase = getSupabaseClient();
  const { error } = await supabase.from('magic_links').insert({
    id: record.id,
    email: record.email,
    token: record.token,
    sent_at: record.sentAt,
    expires_at: record.expiresAt,
    is_used: record.isUsed,
  });
  if (error) throwIfDbError(error, 'createMagicLink');
}

export async function findUnusedMagicLink(token: string): Promise<DbTokenRecord | null> {
  if (!isSupabaseConfigured()) {
    return getMemoryDb().magicLinks.find((m) => m.token === token && !m.isUsed) || null;
  }
  const supabase = getSupabaseClient();
  const { data, error } = await supabase
    .from('magic_links')
    .select('*')
    .eq('token', token)
    .eq('is_used', false)
    .maybeSingle();
  if (error) throwIfDbError(error, 'findUnusedMagicLink');
  return data ? mapTokenRow(data) : null;
}

export async function markMagicLinkUsed(id: string): Promise<void> {
  if (!isSupabaseConfigured()) {
    const rec = getMemoryDb().magicLinks.find((m) => m.id === id);
    if (rec) rec.isUsed = true;
    return;
  }
  const supabase = getSupabaseClient();
  const { error } = await supabase.from('magic_links').update({ is_used: true }).eq('id', id);
  if (error) throwIfDbError(error, 'markMagicLinkUsed');
}

export async function createPasswordReset(record: DbTokenRecord): Promise<void> {
  if (!isSupabaseConfigured()) {
    getMemoryDb().passwordResets.push(record);
    return;
  }
  const supabase = getSupabaseClient();
  const { error } = await supabase.from('password_resets').insert({
    id: record.id,
    email: record.email,
    token: record.token,
    sent_at: record.sentAt,
    expires_at: record.expiresAt,
    is_used: record.isUsed,
  });
  if (error) throwIfDbError(error, 'createPasswordReset');
}

export async function findUnusedPasswordReset(token: string): Promise<DbTokenRecord | null> {
  if (!isSupabaseConfigured()) {
    return getMemoryDb().passwordResets.find((r) => r.token === token && !r.isUsed) || null;
  }
  const supabase = getSupabaseClient();
  const { data, error } = await supabase
    .from('password_resets')
    .select('*')
    .eq('token', token)
    .eq('is_used', false)
    .maybeSingle();
  if (error) throwIfDbError(error, 'findUnusedPasswordReset');
  return data ? mapTokenRow(data) : null;
}

export async function markPasswordResetUsed(id: string): Promise<void> {
  if (!isSupabaseConfigured()) {
    const rec = getMemoryDb().passwordResets.find((r) => r.id === id);
    if (rec) rec.isUsed = true;
    return;
  }
  const supabase = getSupabaseClient();
  const { error } = await supabase.from('password_resets').update({ is_used: true }).eq('id', id);
  if (error) throwIfDbError(error, 'markPasswordResetUsed');
}

// -----------------------------------------------------------------------------
// Transactions
// -----------------------------------------------------------------------------

export async function getTransactionsByUser(userId: string): Promise<Transaction[]> {
  if (!isSupabaseConfigured()) {
    return getMemoryDb()
      .transactions.filter((t) => t.userId === userId)
      .sort(
        (a, b) =>
          new Date(b.date + ' ' + (b.time || '00:00')).getTime() -
          new Date(a.date + ' ' + (a.time || '00:00')).getTime()
      );
  }
  await ensureSupabaseSeeded();
  const supabase = getSupabaseClient();
  const { data, error } = await supabase
    .from('transactions')
    .select('*')
    .eq('user_id', userId)
    .order('date', { ascending: false })
    .order('created_at', { ascending: false });
  if (error) throwIfDbError(error, 'getTransactionsByUser');

  return (data || [])
    .map(mapTransactionRow)
    .sort(
      (a, b) =>
        new Date(b.date + ' ' + (b.time || '00:00')).getTime() -
        new Date(a.date + ' ' + (a.time || '00:00')).getTime()
    );
}

export async function getAllTransactions(): Promise<Transaction[]> {
  if (!isSupabaseConfigured()) {
    return [...getMemoryDb().transactions];
  }
  await ensureSupabaseSeeded();
  const supabase = getSupabaseClient();
  const { data, error } = await supabase
    .from('transactions')
    .select('*')
    .order('date', { ascending: false });
  if (error) throwIfDbError(error, 'getAllTransactions');
  return (data || []).map(mapTransactionRow);
}

export async function createTransaction(tx: Transaction): Promise<Transaction> {
  if (!isSupabaseConfigured()) {
    getMemoryDb().transactions.unshift(tx);
    return tx;
  }
  await ensureSupabaseSeeded();
  const supabase = getSupabaseClient();
  const { data, error } = await supabase
    .from('transactions')
    .insert(toTransactionRow(tx))
    .select('*')
    .single();
  if (error) throwIfDbError(error, 'createTransaction');
  return mapTransactionRow(data);
}

export async function getTransactionById(id: string): Promise<Transaction | null> {
  if (!isSupabaseConfigured()) {
    return getMemoryDb().transactions.find((t) => t.id === id) || null;
  }
  const supabase = getSupabaseClient();
  const { data, error } = await supabase
    .from('transactions')
    .select('*')
    .eq('id', id)
    .maybeSingle();
  if (error) throwIfDbError(error, 'getTransactionById');
  return data ? mapTransactionRow(data) : null;
}

export async function deleteTransactionById(id: string): Promise<boolean> {
  if (!isSupabaseConfigured()) {
    const mem = getMemoryDb();
    const before = mem.transactions.length;
    mem.transactions = mem.transactions.filter((t) => t.id !== id);
    return mem.transactions.length < before;
  }
  const supabase = getSupabaseClient();
  const { data, error } = await supabase
    .from('transactions')
    .delete()
    .eq('id', id)
    .select('id');
  if (error) throwIfDbError(error, 'deleteTransactionById');
  return (data || []).length > 0;
}

// -----------------------------------------------------------------------------
// Products
// -----------------------------------------------------------------------------

export async function getProductsByUser(userId: string): Promise<ProductItem[]> {
  if (!isSupabaseConfigured()) {
    return getMemoryDb().products.filter((p) => p.userId === userId);
  }
  await ensureSupabaseSeeded();
  const supabase = getSupabaseClient();
  const { data, error } = await supabase
    .from('products')
    .select('*')
    .eq('user_id', userId)
    .order('created_at', { ascending: true });
  if (error) throwIfDbError(error, 'getProductsByUser');
  return (data || []).map(mapProductRow);
}

export async function getAllProducts(): Promise<ProductItem[]> {
  if (!isSupabaseConfigured()) {
    return [...getMemoryDb().products];
  }
  await ensureSupabaseSeeded();
  const supabase = getSupabaseClient();
  const { data, error } = await supabase.from('products').select('*');
  if (error) throwIfDbError(error, 'getAllProducts');
  return (data || []).map(mapProductRow);
}

export async function createProducts(items: ProductItem[]): Promise<ProductItem[]> {
  if (items.length === 0) return [];
  if (!isSupabaseConfigured()) {
    getMemoryDb().products.push(...items);
    return items;
  }
  await ensureSupabaseSeeded();
  const supabase = getSupabaseClient();
  const { data, error } = await supabase
    .from('products')
    .insert(items.map(toProductRow))
    .select('*');
  if (error) throwIfDbError(error, 'createProducts');
  return (data || []).map(mapProductRow);
}

export async function updateProductById(
  id: string,
  patch: Partial<Omit<ProductItem, 'id' | 'userId'>>
): Promise<ProductItem | null> {
  if (!isSupabaseConfigured()) {
    const prod = getMemoryDb().products.find((p) => p.id === id);
    if (!prod) return null;
    if (patch.name !== undefined) prod.name = patch.name;
    if (patch.category !== undefined) prod.category = patch.category;
    if (patch.costPrice !== undefined) prod.costPrice = Number(patch.costPrice);
    if (patch.sellingPrice !== undefined) prod.sellingPrice = Number(patch.sellingPrice);
    if (patch.stock !== undefined) prod.stock = Number(patch.stock);
    if (patch.unit !== undefined) prod.unit = patch.unit;
    return prod;
  }
  const supabase = getSupabaseClient();
  const updatePayload: Record<string, any> = {};
  if (patch.name !== undefined) updatePayload.name = patch.name;
  if (patch.category !== undefined) updatePayload.category = patch.category;
  if (patch.costPrice !== undefined) updatePayload.cost_price = Number(patch.costPrice);
  if (patch.sellingPrice !== undefined) updatePayload.selling_price = Number(patch.sellingPrice);
  if (patch.stock !== undefined) updatePayload.stock = Number(patch.stock);
  if (patch.unit !== undefined) updatePayload.unit = patch.unit;

  const { data, error } = await supabase
    .from('products')
    .update(updatePayload)
    .eq('id', id)
    .select('*')
    .maybeSingle();
  if (error) throwIfDbError(error, 'updateProductById');
  return data ? mapProductRow(data) : null;
}

export async function getProductById(id: string): Promise<ProductItem | null> {
  if (!isSupabaseConfigured()) {
    return getMemoryDb().products.find((p) => p.id === id) || null;
  }
  const supabase = getSupabaseClient();
  const { data, error } = await supabase
    .from('products')
    .select('*')
    .eq('id', id)
    .maybeSingle();
  if (error) throwIfDbError(error, 'getProductById');
  return data ? mapProductRow(data) : null;
}

export async function deleteProductById(id: string): Promise<void> {
  if (!isSupabaseConfigured()) {
    const mem = getMemoryDb();
    mem.products = mem.products.filter((p) => p.id !== id);
    return;
  }
  const supabase = getSupabaseClient();
  const { error } = await supabase.from('products').delete().eq('id', id);
  if (error) throwIfDbError(error, 'deleteProductById');
}

export async function decrementProductStock(
  userId: string,
  cartItems: Array<{ productId?: string; qty?: number }>
): Promise<void> {
  if (!isSupabaseConfigured()) {
    const mem = getMemoryDb();
    for (const ci of cartItems) {
      if (!ci.productId) continue;
      const prod = mem.products.find((p) => p.id === ci.productId && p.userId === userId);
      if (prod) {
        prod.stock = Math.max(0, Number(prod.stock || 0) - Number(ci.qty || 0));
      }
    }
    return;
  }
  const supabase = getSupabaseClient();
  for (const ci of cartItems) {
    if (!ci.productId) continue;
    const { data, error } = await supabase
      .from('products')
      .select('id, stock')
      .eq('id', ci.productId)
      .eq('user_id', userId)
      .maybeSingle();
    if (error) throwIfDbError(error, 'decrementProductStock:read');
    if (data) {
      const nextStock = Math.max(0, Number(data.stock || 0) - Number(ci.qty || 0));
      const { error: upErr } = await supabase
        .from('products')
        .update({ stock: nextStock })
        .eq('id', data.id);
      if (upErr) throwIfDbError(upErr, 'decrementProductStock:update');
    }
  }
}

// -----------------------------------------------------------------------------
// Notifications
// -----------------------------------------------------------------------------

export async function getNotificationsByUser(userId: string): Promise<NotificationItem[]> {
  if (!isSupabaseConfigured()) {
    return getMemoryDb()
      .notifications.filter((n) => n.userId === userId && (n.type as string) !== 'report_payment_state')
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }
  await ensureSupabaseSeeded();
  const supabase = getSupabaseClient();
  const { data, error } = await supabase
    .from('notifications')
    .select('*')
    .eq('user_id', userId)
    .neq('type', 'report_payment_state')
    .order('created_at', { ascending: false });
  if (error) throwIfDbError(error, 'getNotificationsByUser');
  return (data || []).map(mapNotificationRow);
}

export async function createNotification(notif: NotificationItem): Promise<NotificationItem> {
  if (!isSupabaseConfigured()) {
    getMemoryDb().notifications.unshift(notif);
    return notif;
  }
  await ensureSupabaseSeeded();
  const supabase = getSupabaseClient();
  const { data, error } = await supabase
    .from('notifications')
    .insert(toNotificationRow(notif))
    .select('*')
    .single();
  if (error) throwIfDbError(error, 'createNotification');
  return mapNotificationRow(data);
}

export async function markNotificationsRead(userId: string, notifId?: string): Promise<void> {
  if (!isSupabaseConfigured()) {
    const notifs = getMemoryDb().notifications;
    if (notifId) {
      const target = notifs.find((n) => n.id === notifId);
      if (target) target.isRead = true;
    } else {
      notifs.filter((n) => n.userId === userId).forEach((n) => (n.isRead = true));
    }
    return;
  }
  const supabase = getSupabaseClient();
  let query = supabase.from('notifications').update({ is_read: true });
  if (notifId) {
    query = query.eq('id', notifId);
  } else {
    query = query.eq('user_id', userId);
  }
  const { error } = await query;
  if (error) throwIfDbError(error, 'markNotificationsRead');
}

// -----------------------------------------------------------------------------
// Support Chats
// -----------------------------------------------------------------------------

export async function getSupportChatById(threadId: string): Promise<SupportChatThread | null> {
  if (!isSupabaseConfigured()) {
    return getMemoryDb().supportChats.find((c) => c.id === threadId) || null;
  }
  await ensureSupabaseSeeded();
  const supabase = getSupabaseClient();
  const { data, error } = await supabase
    .from('support_chats')
    .select('*')
    .eq('id', threadId)
    .maybeSingle();
  if (error) throwIfDbError(error, 'getSupportChatById');
  return data ? mapSupportChatRow(data) : null;
}

export async function getSupportChatsByUser(userId: string): Promise<SupportChatThread[]> {
  if (!isSupabaseConfigured()) {
    return getMemoryDb()
      .supportChats.filter((c) => c.userId === userId)
      .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
  }
  await ensureSupabaseSeeded();
  const supabase = getSupabaseClient();
  const { data, error } = await supabase
    .from('support_chats')
    .select('*')
    .eq('user_id', userId)
    .order('updated_at', { ascending: false });
  if (error) throwIfDbError(error, 'getSupportChatsByUser');
  return (data || []).map(mapSupportChatRow);
}

export async function getLatestSupportChatByUser(
  userId: string
): Promise<SupportChatThread | null> {
  if (!isSupabaseConfigured()) {
    return (await getSupportChatsByUser(userId))[0] || null;
  }
  await ensureSupabaseSeeded();
  const supabase = getSupabaseClient();
  const { data, error } = await supabase
    .from('support_chats')
    .select('*')
    .eq('user_id', userId)
    .order('updated_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throwIfDbError(error, 'getLatestSupportChatByUser');
  return data ? mapSupportChatRow(data) : null;
}

export async function getAllSupportChats(): Promise<SupportChatThread[]> {
  if (!isSupabaseConfigured()) {
    return [...getMemoryDb().supportChats].sort(
      (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
    );
  }
  await ensureSupabaseSeeded();
  const supabase = getSupabaseClient();
  const { data, error } = await supabase
    .from('support_chats')
    .select('*')
    .order('updated_at', { ascending: false });
  if (error) throwIfDbError(error, 'getAllSupportChats');
  return (data || []).map(mapSupportChatRow);
}

export async function upsertSupportChat(
  thread: SupportChatThread
): Promise<SupportChatThread> {
  if (!isSupabaseConfigured()) {
    const mem = getMemoryDb();
    const idx = mem.supportChats.findIndex((c) => c.id === thread.id);
    if (idx >= 0) {
      mem.supportChats[idx] = thread;
    } else {
      mem.supportChats.unshift(thread);
    }
    return thread;
  }
  await ensureSupabaseSeeded();
  const supabase = getSupabaseClient();
  const { data, error } = await supabase
    .from('support_chats')
    .upsert(toSupportChatRow(thread), { onConflict: 'id' })
    .select('*')
    .single();
  if (error) throwIfDbError(error, 'upsertSupportChat');
  return mapSupportChatRow(data);
}

// -----------------------------------------------------------------------------
// Report Payments (QRIS Rp 10.000 Verification for Excel Download)
// -----------------------------------------------------------------------------

const FALLBACK_PAYMENT_NOTIF_TYPE = 'report_payment_state';

function parseFallbackPaymentNotification(row: any): ReportPaymentRequest | null {
  try {
    const parsed = JSON.parse(String(row?.message || ''));
    if (parsed && typeof parsed === 'object' && parsed.id && parsed.userId) {
      return parsed as ReportPaymentRequest;
    }
    return null;
  } catch {
    return null;
  }
}

async function getFallbackPaymentsFromNotifications(): Promise<ReportPaymentRequest[]> {
  const supabase = getSupabaseClient();
  const { data, error } = await supabase
    .from('notifications')
    .select('*')
    .eq('type', FALLBACK_PAYMENT_NOTIF_TYPE)
    .order('created_at', { ascending: false });
  if (error) throwIfDbError(error, 'getFallbackPaymentsFromNotifications');
  const parsed: ReportPaymentRequest[] = [];
  for (const row of data || []) {
    const item = parseFallbackPaymentNotification(row);
    if (item) parsed.push(item);
  }
  return parsed.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
}

export async function getAllReportPayments(): Promise<ReportPaymentRequest[]> {
  if (!isSupabaseConfigured()) {
    return [...getMemoryDb().reportPayments].sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
  }
  await ensureSupabaseSeeded();
  const supabase = getSupabaseClient();
  const { data, error } = await supabase
    .from('report_payments')
    .select('*')
    .order('created_at', { ascending: false });
  if (error) {
    if (isMissingReportPaymentsTableError(error)) {
      return getFallbackPaymentsFromNotifications();
    }
    throwIfDbError(error, 'getAllReportPayments');
  }
  return (data || []).map(mapReportPaymentRow);
}

export async function getReportPaymentsByUser(userId: string): Promise<ReportPaymentRequest[]> {
  if (!isSupabaseConfigured()) {
    return getMemoryDb()
      .reportPayments.filter((p) => p.userId === userId)
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }
  await ensureSupabaseSeeded();
  const supabase = getSupabaseClient();
  const { data, error } = await supabase
    .from('report_payments')
    .select('*')
    .eq('user_id', userId)
    .order('created_at', { ascending: false });
  if (error) {
    if (isMissingReportPaymentsTableError(error)) {
      const all = await getFallbackPaymentsFromNotifications();
      return all.filter((p) => p.userId === userId);
    }
    throwIfDbError(error, 'getReportPaymentsByUser');
  }
  return (data || []).map(mapReportPaymentRow);
}

export async function getReportPaymentById(id: string): Promise<ReportPaymentRequest | null> {
  if (!isSupabaseConfigured()) {
    return getMemoryDb().reportPayments.find((p) => p.id === id) || null;
  }
  await ensureSupabaseSeeded();
  const supabase = getSupabaseClient();
  const { data, error } = await supabase
    .from('report_payments')
    .select('*')
    .eq('id', id)
    .maybeSingle();
  if (error) {
    if (isMissingReportPaymentsTableError(error)) {
      const all = await getFallbackPaymentsFromNotifications();
      return all.find((p) => p.id === id) || null;
    }
    throwIfDbError(error, 'getReportPaymentById');
  }
  return data ? mapReportPaymentRow(data) : null;
}

export async function createReportPayment(
  record: ReportPaymentRequest
): Promise<ReportPaymentRequest> {
  if (!isSupabaseConfigured()) {
    getMemoryDb().reportPayments.unshift(record);
    return record;
  }
  await ensureSupabaseSeeded();
  const supabase = getSupabaseClient();
  const { data, error } = await supabase
    .from('report_payments')
    .insert(toReportPaymentRow(record))
    .select('*')
    .single();
  if (error) {
    if (isMissingReportPaymentsTableError(error)) {
      const { error: fbErr } = await supabase.from('notifications').insert({
        id: record.id,
        user_id: record.userId,
        title: `QRIS Payment ${record.status}`,
        message: JSON.stringify(record),
        type: FALLBACK_PAYMENT_NOTIF_TYPE,
        amount: record.amount,
        is_read: true,
        created_at: record.createdAt,
      });
      if (fbErr) throwIfDbError(fbErr, 'createReportPayment:fallback');
      return record;
    }
    throwIfDbError(error, 'createReportPayment');
  }
  return mapReportPaymentRow(data);
}

export async function updateReportPaymentStatus(
  id: string,
  patch: {
    status: ReportPaymentStatus;
    adminNote?: string;
    verifiedBy?: string;
    verifiedAt?: string;
    updatedAt: string;
  }
): Promise<ReportPaymentRequest | null> {
  if (!isSupabaseConfigured()) {
    const rec = getMemoryDb().reportPayments.find((p) => p.id === id);
    if (!rec) return null;
    rec.status = patch.status;
    if (patch.adminNote !== undefined) rec.adminNote = patch.adminNote;
    if (patch.verifiedBy !== undefined) rec.verifiedBy = patch.verifiedBy;
    if (patch.verifiedAt !== undefined) rec.verifiedAt = patch.verifiedAt;
    rec.updatedAt = patch.updatedAt;
    return rec;
  }
  await ensureSupabaseSeeded();
  const supabase = getSupabaseClient();
  const updatePayload: Record<string, any> = {
    status: patch.status,
    updated_at: patch.updatedAt,
  };
  if (patch.adminNote !== undefined) updatePayload.admin_note = patch.adminNote;
  if (patch.verifiedBy !== undefined) updatePayload.verified_by = patch.verifiedBy;
  if (patch.verifiedAt !== undefined) updatePayload.verified_at = patch.verifiedAt;

  const { data, error } = await supabase
    .from('report_payments')
    .update(updatePayload)
    .eq('id', id)
    .select('*')
    .maybeSingle();

  if (error) {
    if (isMissingReportPaymentsTableError(error)) {
      const existing = await getReportPaymentById(id);
      if (!existing) return null;
      const updated: ReportPaymentRequest = {
        ...existing,
        status: patch.status,
        adminNote: patch.adminNote !== undefined ? patch.adminNote : existing.adminNote,
        verifiedBy: patch.verifiedBy !== undefined ? patch.verifiedBy : existing.verifiedBy,
        verifiedAt: patch.verifiedAt !== undefined ? patch.verifiedAt : existing.verifiedAt,
        updatedAt: patch.updatedAt,
      };
      const { error: fbErr } = await supabase
        .from('notifications')
        .update({
          title: `QRIS Payment ${updated.status}`,
          message: JSON.stringify(updated),
        })
        .eq('id', id)
        .eq('type', FALLBACK_PAYMENT_NOTIF_TYPE);
      if (fbErr) throwIfDbError(fbErr, 'updateReportPaymentStatus:fallback');
      return updated;
    }
    throwIfDbError(error, 'updateReportPaymentStatus');
  }

  return data ? mapReportPaymentRow(data) : null;
}

// -----------------------------------------------------------------------------
// Full Reset to Seed Data
// -----------------------------------------------------------------------------

export async function resetDatabaseToSeed(): Promise<void> {
  const seed = withHashedSeedUsers(getInitialSeedData());

  if (!isSupabaseConfigured()) {
    globalForDb.__finsightMemoryDb = seed;
    return;
  }

  const supabase = getSupabaseClient();

  for (const table of [
    'report_payments',
    'support_chats',
    'notifications',
    'products',
    'transactions',
    'email_verifications',
    'magic_links',
    'password_resets',
    'users',
  ]) {
    const { error } = await supabase.from(table).delete().neq('id', '');
    if (error) {
      if (table === 'report_payments' && isMissingReportPaymentsTableError(error)) {
        continue;
      }
      throwIfDbError(error, `resetDatabaseToSeed:clear_${table}`);
    }
  }

  let { error: usersErr } = await supabase
    .from('users')
    .insert(seed.users.map((u) => toUserRow(u, true)));
  if (usersErr && isMissingThemeColumnError(usersErr)) {
    const retry = await supabase
      .from('users')
      .insert(seed.users.map((u) => toUserRow(u, false)));
    usersErr = retry.error;
  }
  if (usersErr) throwIfDbError(usersErr, 'resetDatabaseToSeed:users');

  if (seed.emailVerifications.length > 0) {
    const { error } = await supabase.from('email_verifications').insert(
      seed.emailVerifications.map((ev) => ({
        id: ev.id,
        email: ev.email,
        code: ev.code,
        purpose: ev.purpose,
        sent_at: ev.sentAt,
        expires_at: ev.expiresAt,
        is_used: ev.isUsed,
      }))
    );
    if (error) throwIfDbError(error, 'resetDatabaseToSeed:email_verifications');
  }

  if (seed.products.length > 0) {
    const { error } = await supabase.from('products').insert(seed.products.map(toProductRow));
    if (error) throwIfDbError(error, 'resetDatabaseToSeed:products');
  }

  if (seed.transactions.length > 0) {
    const { error } = await supabase
      .from('transactions')
      .insert(seed.transactions.map(toTransactionRow));
    if (error) throwIfDbError(error, 'resetDatabaseToSeed:transactions');
  }

  if (seed.notifications.length > 0) {
    const { error } = await supabase
      .from('notifications')
      .insert(seed.notifications.map(toNotificationRow));
    if (error) throwIfDbError(error, 'resetDatabaseToSeed:notifications');
  }

  if (seed.supportChats.length > 0) {
    const { error } = await supabase
      .from('support_chats')
      .insert(seed.supportChats.map(toSupportChatRow));
    if (error) throwIfDbError(error, 'resetDatabaseToSeed:support_chats');
  }
}
