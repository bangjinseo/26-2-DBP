import { useEffect, useState, type FormEvent } from "react";
import { ErrorState, useToast, type User } from "../components";
import { mutate } from "../api";
import { Fields, formValues, type Field } from "./Forms";
export function Auth({ onLogin }: { onLogin: (u: User) => void }) {
  const [resetToken] = useState(() => {
    const t = window.location.hash.startsWith("#reset=")
      ? window.location.hash.slice(7)
      : "";
    return t;
  });
  useEffect(() => {
    if (resetToken) history.replaceState(null, "", location.pathname);
  }, [resetToken]);
  const [mode, setMode] = useState(resetToken ? "reset-password" : "login"),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const toast = useToast();
  const titles: Record<string, string> = {
    login: "로그인",
    register: "가입 신청",
    "forgot-password": "비밀번호 찾기",
    "reset-password": "비밀번호 재설정",
  };
  const fields: Field[] =
    mode === "login"
      ? [
          { name: "loginId", label: "아이디", maxLength: 50 },
          { name: "password", label: "비밀번호", type: "password" },
        ]
      : mode === "register"
        ? [
            {
              name: "loginId",
              label: "아이디 (영문·숫자·._- 4~50자)",
              maxLength: 50,
            },
            { name: "displayName", label: "이름", maxLength: 50 },
            { name: "email", label: "이메일", type: "email", maxLength: 254 },
            {
              name: "password",
              label: "비밀번호 (12자 이상, 72바이트 이하)",
              type: "password",
            },
            {
              name: "role",
              label: "신청 역할",
              options: [
                { value: "ADMIN", label: "일반관리자" },
                { value: "PROFESSOR", label: "담당 교수" },
              ],
            },
          ]
        : mode === "forgot-password"
          ? [
              {
                name: "email",
                label: "가입 이메일",
                type: "email",
                maxLength: 254,
              },
            ]
          : [
              {
                name: "newPassword",
                label: "새 비밀번호 (12자 이상, 72바이트 이하)",
                type: "password",
              },
            ];
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const values = formValues(e.currentTarget, fields);
    setBusy(true);
    setError("");
    try {
      const result = await mutate<{ user?: User; message?: string }>(
        `/auth/${mode}`,
        "POST",
        {
          ...values,
          ...(mode === "reset-password" ? { token: resetToken } : {}),
        },
      );
      if (result.user) onLogin(result.user);
      else {
        toast(result.message || "처리되었습니다.");
        setMode("login");
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="auth">
      <p>SW중심대학 통합 운영 포털</p>
      <h1>{titles[mode]}</h1>
      <p>
        {mode === "register"
          ? "일반관리자·담당 교수는 마스터관리자 승인 후 로그인할 수 있습니다. 학생은 학교에서 발급한 계정을 사용합니다."
          : "승인된 계정으로 서비스를 이용하세요."}
      </p>
      <form className="form-stack" key={mode} onSubmit={submit}>
        <Fields fields={fields} />
        {error && <ErrorState message={error} />}
        <button type="submit" disabled={busy}>
          {busy ? "처리 중" : titles[mode]}
        </button>
      </form>
      <div className="auth-links">
        {Object.entries(titles)
          .filter(([k]) => k !== mode && k !== "reset-password")
          .map(([k, v]) => (
            <button
              key={k}
              onClick={() => {
                setMode(k);
                setError("");
              }}
            >
              {v}
            </button>
          ))}
      </div>
    </main>
  );
}
