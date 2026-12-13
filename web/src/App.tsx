import { useEffect, useState } from "react";
import {
  TableScope,
  AppLayout,
  Sidebar,
  UserContext,
  LoadingState,
  ErrorState,
  EmptyState,
  ConfirmDialog,
  type User,
  type MenuGroup,
} from "./components";
import { request, mutate, ApiError } from "./api";
import { Auth } from "./pages/Auth";
import { PortalPage } from "./pages/PortalPage";
import { EditForm } from "./pages/Forms";
import { BudgetPage } from "./pages/BudgetPage";
import { ProfessorDashboardPage } from "./pages/ProfessorDashboardPage";
import { StudentChangeRequestsPage } from "./pages/StudentChangeRequestsPage";
import { LectureRequestPage } from "./pages/LectureRequestPage";
import { LectureRequestAdminPage } from "./pages/LectureRequestAdminPage";
import { EngagementPage, PublicLecturePage } from "./pages/EngagementPage";
export const menuGroups = [
  {
    id: "student-mgmt",
    label: "학생 관리",
    icon: "student",
    items: [
      {
        id: "students",
        label: "학생 인적사항",
        permissions: ["STUDENT_SELF_READ", "STUDENT_MANAGE_READ"],
      },
      {
        id: "changes",
        label: "학생정보 변경 요청",
        permissions: ["STUDENT_SELF_READ", "STUDENT_MANAGE_READ"],
      },
      {
        id: "topcit",
        label: "TOPCIT",
        permissions: ["TOPCIT_SELF_READ", "TOPCIT_MANAGE_READ"],
      },
    ],
  },
  {
    id: "budget-mgmt",
    label: "사업비 관리",
    icon: "budget",
    items: [
      {
        id: "budget",
        label: "예산 수립 및 집행",
        permissions: ["BUDGET_READ", "BUDGET_MANAGE", "EXPENSE_SUBMIT", "EXPENSE_PROCESS"],
      },
    ],
  },
  {
    id: "program-ops",
    label: "프로그램 운영",
    icon: "program",
    items: [
      {
        id: "professor",
        label: "교수 성과·예산",
        permissions: ["PROFESSOR_REPORT_SELF", "PROFESSOR_REPORT_COMPARE"],
      },
      { id: "lecture-request", label: "강연 개설 신청", permissions: ["LECTURE_REQUEST_SELF_READ"] },
      { id: "lecture-review", label: "강연 개설 신청 관리", permissions: ["LECTURE_REQUEST_REVIEW"] },
      {
        id: "programs",
        label: "프로그램",
        permissions: ["PROGRAM_READ", "LECTURE_READ", "LECTURE_MANAGE"],
      },
      {
        id: "lectures",
        label: "강연",
        permissions: ["LECTURE_READ", "LECTURE_MANAGE"],
      },
      {
        id: "attendance",
        label: "출석",
        permissions: ["LECTURE_ATTENDANCE_CONFIRM", "LECTURE_MANAGE"],
      },
      {
        id: "mileage",
        label: "마일리지",
        permissions: ["MILEAGE_READ", "MILEAGE_PROCESS"],
      },
      {
        id: "surveys",
        label: "프로그램 만족도 조사",
        permissions: ["SATISFACTION_RESPOND", "SATISFACTION_RESULT_READ", "SATISFACTION_MANAGE"],
      },
    ],
  },
  {
    id: "system-mgmt",
    label: "시스템 관리",
    icon: "system",
    items: [
      { id: "signups", label: "가입 승인", permissions: ["USER_MANAGE"] },
      { id: "users", label: "사용자 관리", permissions: ["USER_MANAGE"] },
    ],
  },
] satisfies MenuGroup[];
export const menu = menuGroups.flatMap((g) => g.items);
export function App() {
  const publicMatch = location.pathname.match(/^\/public\/lectures\/(\d+)\/(register|check-in)$/);
  if (publicMatch)
    return <PublicLecturePage lectureId={Number(publicMatch[1])} mode={publicMatch[2] as "register" | "check-in"} />;
  const [resetRequested] = useState(() => location.hash.startsWith("#reset="));
  const [user, setUser] = useState<User | null>(null),
    [loading, setLoading] = useState(true),
    [error, setError] = useState(""),
    [page, setPage] = useState("students"),
    [password, setPassword] = useState(false),
    [logout, setLogout] = useState(false);
  async function init() {
    if (resetRequested) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError("");
    try {
      setUser((await request<{ user: User }>("/auth/me")).user);
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) {
        try {
          setUser((await mutate<{ user: User }>("/auth/refresh", "POST")).user);
        } catch {
          /* show login */
        }
      } else setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    void init();
    const expired = () => setUser(null);
    window.addEventListener("session-expired", expired);
    return () => window.removeEventListener("session-expired", expired);
  }, []);
  if (loading) return <LoadingState />;
  if (error) return <ErrorState message={error} onRetry={() => void init()} />;
  if (!user) return <Auth onLogin={setUser} />;
  const student = user.role === "STUDENT";
  const groups = menuGroups.map(group => ({
    ...group,
    label: student && group.id === "student-mgmt" ? "마이페이지" : group.label,
    items: group.items.filter(item => {
      if (item.id === "lecture-request") return user.role === "PROFESSOR";
      if (item.id === "lecture-review") return ["ADMIN", "MASTER"].includes(user.role);
      if (item.id === "professor") return user.role === "PROFESSOR"
        ? user.permissions.includes("PROFESSOR_REPORT_SELF")
        : ["ADMIN", "MASTER"].includes(user.role) && user.permissions.includes("PROFESSOR_REPORT_COMPARE");
      return user.role !== "PROFESSOR" || !["budget", "lectures", "attendance", "mileage"].includes(item.id);
    }).map(item => ({
      ...item,
      label: student && item.id === "students" ? "내 정보"
        : student && item.id === "changes" ? "내 정보 변경요청" : item.label,
    })),
  }));
  const available = groups.flatMap(group => group.items).filter((i) =>
    i.permissions.some((p) => user.permissions.includes(p)),
  );
  const current = available.some((i) => i.id === page)
    ? page
    : available[0]?.id;
  return (
    <UserContext.Provider value={user}>
      <TableScope.Provider value={current ?? "portal"}>
      <AppLayout
        sidebar={
          <Sidebar groups={groups} active={current} onSelect={setPage} />
        }
        actions={
          <>
            <span>{user.loginId}</span>
            <button onClick={() => setPassword(true)}>비밀번호 변경</button>
            <button onClick={() => setLogout(true)}>로그아웃</button>
          </>
        }
      >
        {current ? (
          current === "lecture-request" ? (
            <LectureRequestPage key={user.userId} />
          ) : current === "lecture-review" ? (
            <LectureRequestAdminPage key={user.userId} />
          ) : current === "professor" ? (
            <ProfessorDashboardPage key={user.userId} compare={user.role !== "PROFESSOR"} />
          ) : current === "budget" ? (
            <BudgetPage user={user} />
          ) : current === "changes" && student ? (
            <StudentChangeRequestsPage key={user.userId} user={user} />
          ) : ["programs", "lectures", "attendance", "mileage", "surveys"].includes(current) ? (
            <EngagementPage key={current} pageId={current} user={user} />
          ) : (
            <PortalPage key={current} pageId={current} user={user} />
          )
        ) : (
          <EmptyState message="로그인되었습니다. 현재 부여된 업무 권한이 없습니다. 관리자에게 문의하세요." />
        )}
        {password && (
          <EditForm
            spec={{
              title: "비밀번호 변경",
              path: "/auth/change-password",
              method: "POST",
              fields: [
                {
                  name: "oldPassword",
                  label: "현재 비밀번호",
                  type: "password",
                },
                {
                  name: "newPassword",
                  label: "새 비밀번호 (12자 이상)",
                  type: "password",
                },
              ],
            }}
            onClose={() => setPassword(false)}
            onSaved={() => {
              setPassword(false);
              setUser(null);
            }}
          />
        )}
        <ConfirmDialog
          open={logout}
          title="로그아웃"
          onClose={() => setLogout(false)}
          onConfirm={() => {
            void mutate("/auth/logout", "POST")
              .then(() => {
                setLogout(false);
                setUser(null);
              })
              .catch((e) => {
                setLogout(false);
                setError(e.message);
              });
          }}
        >
          로그아웃하시겠습니까?
        </ConfirmDialog>
      </AppLayout>
      </TableScope.Provider>
    </UserContext.Provider>
  );
}
