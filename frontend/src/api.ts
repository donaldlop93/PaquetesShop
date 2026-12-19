export interface Branch {
  id: string;
  code: string;
  name: string;
  active: boolean;
  isMain: boolean;
}

export interface AuthUser {
  id: string;
  username: string;
  email: string;
  fullName: string;
  role: string;
  employeeId?: string | null;
}

export interface LoginResponse {
  token: string;
  expiresIn: string;
  user: AuthUser;
  branches: Branch[];
}

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
  ) {
    super(code);
  }
}

async function request<T>(path: string, init: RequestInit): Promise<T> {
  const response = await fetch(path, init);
  const body = (await response.json().catch(() => ({}))) as { error?: string } & T;
  if (!response.ok) {
    throw new ApiError(response.status, body.error ?? 'REQUEST_FAILED');
  }
  return body;
}

export function login(identifier: string, password: string, branchId?: string): Promise<LoginResponse> {
  return request<LoginResponse>('/api/v1/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ identifier, password, ...(branchId ? { branchId } : {}) }),
  });
}
