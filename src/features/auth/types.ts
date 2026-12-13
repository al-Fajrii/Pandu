export type UserRole = 'PUBLIC' | 'SAR' | 'ADMIN';

export interface AuthUser {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  createdAt: string;
}

export interface AuthUserRecord extends AuthUser {
  passwordHash: string;
}

export interface AuthSessionRecord {
  id: string;
  userId: string;
  createdAt: string;
  expiresAt: string;
}

export interface RegisterInput {
  name: string;
  email: string;
  password: string;
  sarInviteCode?: string;
}

export interface LoginInput {
  email: string;
  password: string;
}
