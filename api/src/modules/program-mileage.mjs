import { ensure } from "../validation.mjs";

const defaults = new Map([
  ["LECTURE_EDU", 30],
  ["CAPSTONE", 100],
  ["CONTEST", 100],
]);

export const maxProgramMileage = 999_999_999;

export function defaultProgramMileage(category) {
  return defaults.get(category) ?? 0;
}

export function programMileage(value) {
  ensure(Number.isInteger(value) && value >= 0 && value <= maxProgramMileage,
    400, `지급 마일리지는 0점부터 ${maxProgramMileage.toLocaleString("ko-KR")}점까지 정수로 입력하세요.`);
  return value;
}

export async function saveProgramMileage(c, program, points) {
  await c.execute(`MERGE INTO mileage_standard m
    USING (SELECT :program program_id, :points points FROM dual) v
    ON (m.program_id=v.program_id AND m.participation_award_type='PARTICIPATION')
    WHEN MATCHED THEN UPDATE SET m.grant_mileage=v.points
    WHEN NOT MATCHED THEN INSERT (standard_id,program_id,participation_award_type,grant_mileage)
      VALUES (program_mileage_standard_seq.NEXTVAL,v.program_id,'PARTICIPATION',v.points)`, { program, points });
}
