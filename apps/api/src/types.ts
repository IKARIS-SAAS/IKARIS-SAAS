import type { SupabaseClient } from '@supabase/supabase-js';
import type { CompanyContext } from '@ikaris/shared';

export interface AuthInfo {
  userId: string;
  email: string;
  accessToken: string;
  /** Cliente de Supabase que actúa como el usuario (RLS aplicado). */
  db: SupabaseClient;
}

declare global {
  namespace Express {
    interface Request {
      auth?: AuthInfo;
      company?: CompanyContext;
      requestId?: string;
    }
  }
}

export {};
