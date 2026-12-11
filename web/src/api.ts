let refreshing: Promise<boolean> | null = null;
export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
export async function request<T>(
  path: string,
  options: RequestInit = {},
  retry = true,
): Promise<T> {
  const response = await fetch(`/api${path}`, {
    ...options,
    credentials: "include",
    headers: { "Content-Type": "application/json", ...options.headers },
  });
  if (
    response.status === 401 &&
    retry &&
    (!path.startsWith("/auth/") || path === "/auth/change-password")
  ) {
    refreshing ??= fetch("/api/auth/refresh", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
    })
      .then((r) => r.ok)
      .finally(() => {
        refreshing = null;
      });
    if (await refreshing) return request<T>(path, options, false);
    window.dispatchEvent(new Event("session-expired"));
  }
  const data = await response
    .json()
    .catch(() => ({
      error: response.status >= 500
        ? "API 서버에 연결할 수 없습니다. api/.env의 실제 Oracle 접속 정보를 설정하고 API 서버를 실행해 주세요."
        : "서버 응답을 읽을 수 없습니다.",
    }));
  if (!response.ok)
    throw new ApiError(
      response.status,
      data.error || "요청 처리에 실패했습니다.",
    );
  return data;
}
export const mutate = <T>(path: string, method: string, data: unknown = {}) =>
  request<T>(path, { method, body: JSON.stringify(data) });
