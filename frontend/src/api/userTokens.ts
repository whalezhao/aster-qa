import { http } from './client';

export interface UserToken {
  id: string;
  name: string;
  token_prefix: string;
  scopes: string;
  expires_at: string | null;
  last_used_at: string | null;
  revoked_at: string | null;
  created_at: string;
}

export interface UserTokenCreated extends UserToken {
  token: string;
}

export async function listUserTokens(): Promise<UserToken[]> {
  const { data } = await http.get<UserToken[]>('/api/me/tokens');
  return data;
}

export async function createUserToken(
  name: string,
  expiresInDays: number | null,
): Promise<UserTokenCreated> {
  const { data } = await http.post<UserTokenCreated>('/api/me/tokens', {
    name,
    expires_in_days: expiresInDays,
  });
  return data;
}

export async function revokeUserToken(id: string): Promise<void> {
  await http.delete(`/api/me/tokens/${id}`);
}