import { ensure, id } from "../validation.mjs";

// Reuse the same predicate for lists, totals and direct detail requests.
export const scope = `WITH scoped AS (
  SELECT p.professor_id, p.name professor_name, p.affiliation
  FROM professor p
  WHERE (:prof IS NULL OR p.professor_id=:prof)
    AND (:compare=1 OR EXISTS (
      SELECT 1 FROM lecture_professor_user pu
      WHERE pu.professor_id=p.professor_id AND pu.user_id=:actor
    ))
)`;

export function reportScope(req) {
  const { role, permissions } = req.user;
  const compare = ["ADMIN", "MASTER"].includes(role) && permissions.includes("PROFESSOR_REPORT_COMPARE");
  const own = role === "PROFESSOR" && permissions.includes("PROFESSOR_REPORT_SELF");
  ensure(compare || own, 403, "교수 보고서 조회 권한이 없습니다.");
  ensure(["GET", "HEAD"].includes(req.method), 403, "조회만 가능합니다.");
  return {
    actor: req.user.userId,
    compare: Number(compare),
    prof: req.query.professorId === undefined ? null : id(req.query.professorId),
  };
}
