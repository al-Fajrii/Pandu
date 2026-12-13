export interface ClientEnv {
  apiBaseUrl: string;
  orsApiKey: string;
  sarInviteCode: string;
  adminInviteCode: string;
  magmaMock: boolean;
}

const DEFAULT_DEV_SAR_CODE = 'PANDU-SAR-2026';
const DEFAULT_DEV_ADMIN_CODE = 'PANDU-ADMIN-2026';

export function getClientEnv(): ClientEnv {
  const metaEnv = (import.meta as unknown as { env?: Record<string, string | undefined> }).env ?? {};
  return {
    apiBaseUrl: metaEnv.VITE_API_BASE_URL?.trim() ?? '',
    orsApiKey: metaEnv.VITE_ORS_API_KEY?.trim() ?? '',
    sarInviteCode: metaEnv.VITE_SAR_INVITE_CODE?.trim() || DEFAULT_DEV_SAR_CODE,
    adminInviteCode: metaEnv.VITE_ADMIN_INVITE_CODE?.trim() || DEFAULT_DEV_ADMIN_CODE,
    magmaMock: metaEnv.VITE_MAGMA_MOCK?.trim() === '1',
  };
}
