import { Router } from "express";
import QRCode from "qrcode";
import { rows, one, outNumber, audit } from "../db.mjs";
import { authenticated, optionalAuthenticated, permit, master } from "../security.mjs";
import { paging, pageResult } from "../validation.mjs";
import { id, text, date, choice, ensure, optionalText, timestamp, token, tokenHash, csv, csvText } from "./operations-common.mjs";
import { defaultProgramMileage, maxProgramMileage, programMileage, saveProgramMileage } from "./program-mileage.mjs";

const readPermissions = ["LECTURE_READ", "LECTURE_MANAGE", "LECTURE_ATTENDANCE_CONFIRM"];

async function programCategory(c, value) {
  const code = text(value, "프로그램 유형", 30).toUpperCase();
  ensure(await one(c, "SELECT category_code FROM program_type WHERE category_code=:code AND is_active='Y'", { code }), 400, "사용할 수 없는 프로그램 유형입니다.");
  return code;
}

async function lectureReader(c, user, lectureId) {
  const allowed = await one(c,
    `SELECT COUNT(*) allowed FROM lecture_event e WHERE e.lecture_id=:lecture AND
      (EXISTS(SELECT 1 FROM user_account u WHERE u.user_id=:actor AND u.is_active='Y' AND u.user_type IN ('ADMIN','MASTER'))
       OR EXISTS(SELECT 1 FROM lecture_professor_user pu WHERE pu.professor_id=e.professor_id AND pu.user_id=:actor))`,
    { lecture: lectureId, actor: user.userId },
  );
  ensure(Number(allowed?.ALLOWED) === 1, 403, "담당 강연만 조회할 수 있습니다.");
}

async function lectureOperationsSummary(c, lectureId) {
  return one(c,
    `SELECT
       (SELECT COUNT(*) FROM lecture_registration r WHERE r.lecture_id=:lecture AND r.status='REGISTERED'
          AND NOT EXISTS(SELECT 1 FROM lecture_attendance a WHERE a.lecture_id=r.lecture_id AND a.registration_id=r.registration_id AND a.is_unregistered='Y')) registration_count,
       (SELECT COUNT(*) FROM lecture_registration r WHERE r.lecture_id=:lecture AND r.status='REGISTERED' AND r.participant_type='STUDENT'
          AND NOT EXISTS(SELECT 1 FROM lecture_attendance a WHERE a.lecture_id=r.lecture_id AND a.registration_id=r.registration_id AND a.is_unregistered='Y')) student_registration_count,
       (SELECT COUNT(*) FROM lecture_registration r WHERE r.lecture_id=:lecture AND r.status='REGISTERED' AND r.participant_type='GUEST'
          AND NOT EXISTS(SELECT 1 FROM lecture_attendance a WHERE a.lecture_id=r.lecture_id AND a.registration_id=r.registration_id AND a.is_unregistered='Y')) guest_registration_count,
       (SELECT COUNT(*) FROM lecture_attendance a WHERE a.lecture_id=:lecture) attendance_count,
       (SELECT COUNT(*) FROM lecture_attendance a WHERE a.lecture_id=:lecture AND a.is_unregistered='Y') unregistered_count,
       (SELECT COUNT(*) FROM lecture_attendance a WHERE a.lecture_id=:lecture AND a.confirmation_status='PENDING') pending_count,
       (SELECT COUNT(*) FROM lecture_attendance a WHERE a.lecture_id=:lecture AND a.confirmation_status='CONFIRMED') confirmed_count,
       (SELECT COUNT(*) FROM lecture_attendance a WHERE a.lecture_id=:lecture AND a.confirmation_status='REJECTED') rejected_count,
       (SELECT COUNT(*) FROM lecture_registration r WHERE r.lecture_id=:lecture AND r.status='REGISTERED'
          AND NOT EXISTS(SELECT 1 FROM lecture_attendance a WHERE a.lecture_id=r.lecture_id AND a.registration_id=r.registration_id)) absent_count
       FROM dual`, { lecture: lectureId },
  );
}

export function publicLecturesRouter(db) {
  const r = Router();
  r.get("/public/lectures/:id", async (req, res) => {
    const checkIn = req.query.mode === "check-in";
    const lecture = await db.transaction((c) => one(c,
      `SELECT e.lecture_id,e.title,e.lecturer_name,e.location,e.lecture_start_at,e.lecture_end_at,e.capacity,
              p.detail_program_name program_name
         FROM lecture_event e JOIN program p ON p.program_id=e.program_id
        WHERE e.lecture_id=:lecture AND (e.status='RECRUITING' OR (:check_in=1 AND e.status='ATTENDANCE'))`,
      { lecture: id(req.params.id), check_in: checkIn ? 1 : 0 },
    ));
    ensure(lecture, 404, checkIn ? "현재 출석을 받는 강연이 아닙니다." : "현재 참가 신청을 받는 강연이 아닙니다.");
    res.json({ lecture });
  });

  r.post("/lectures/:id/registrations", optionalAuthenticated(db), async (req, res) => {
    ensure(req.user?.role !== "PROFESSOR", 403, "교수는 담당 강연만 조회할 수 있습니다.");
    const lecture = id(req.params.id);
    const kind = choice(req.body.participantType || (req.user?.role === "STUDENT" ? "STUDENT" : "GUEST"), ["STUDENT", "GUEST"]);
    const result = await db.transaction((c) => {
      if (kind === "STUDENT") {
        ensure(req.user, 401, "학생 참가 신청은 로그인이 필요합니다.");
        const student = req.user.role === "STUDENT" ? req.user.studentId : id(req.body.studentId);
        ensure(student, 403, "로그인 계정과 연결된 학생이 없습니다.");
        return c.execute("BEGIN lecture_workflow.register_student(:lecture,:student,:actor,:out_id); END;", {
          lecture, student, actor: req.user.userId, out_id: outNumber(),
        });
      }
      return c.execute("BEGIN lecture_workflow.register_guest(:lecture,:name,:contact,:out_id); END;", {
        lecture, name: text(req.body.participantName, "참가자 이름", 100),
        contact: text(req.body.contactInfo, "연락처", 200), out_id: outNumber(),
      });
    });
    res.status(201).json({ registrationId: result.outBinds.out_id });
  });

  r.post("/lectures/:id/check-in", optionalAuthenticated(db), async (req, res) => {
    const lecture = id(req.params.id);
    const student = req.user?.role === "STUDENT" ? req.user.studentId : null;
    if (req.user) ensure(student, 403, "학생 계정만 본인 QR 출석을 처리할 수 있습니다.");
    const result = await db.transaction((c) => c.execute(
      "BEGIN lecture_workflow.check_in(:actor,:lecture,:hash,:registration,:student,:name,:contact,:out_id); END;", {
        actor: req.user?.userId ?? null, lecture, hash: tokenHash(text(req.body.token, "QR 토큰", 100)),
        registration: req.body.registrationId ? id(req.body.registrationId) : null,
        student,
        name: student ? null : text(req.body.participantName, "참가자 이름", 100),
        contact: student ? null : text(req.body.contactInfo, "연락처", 200),
        out_id: outNumber(),
      },
    ));
    res.status(201).json({ attendanceId: result.outBinds.out_id, confirmationStatus: "PENDING" });
  });
  return r;
}

export function lecturesRouter(db) {
  const r = Router();
  r.use(["/programs", "/lectures", "/admin/lecture-logs"], authenticated(db));

  r.get("/programs", permit("PROGRAM_READ", ...readPermissions), async (req, res) => {
    const q = optionalText(req.query.q, 100);
    const category = optionalText(req.query.category, 30);
    const form = req.query.form ? choice(req.query.form, ["SINGLE", "COMPOSITE"]) : null;
    const status = req.query.status ? choice(req.query.status, ["PLANNED", "ONGOING", "COMPLETED", "CANCELLED"]) : null;
    const year = req.query.year ? id(req.query.year) : null;
    const month = req.query.month ? Number(choice(String(req.query.month), Array.from({ length: 12 }, (_, i) => String(i + 1)))) : null;
    res.json(await db.transaction(async (c) => pageResult(await rows(c,
      `SELECT p.program_id,p.detail_program_name program_name,p.program_type,p.program_category_code,
              t.category_name program_category,p.operating_form,NVL(p.operating_start_date,p.program_date) operating_start_date,
              NVL(p.operating_end_date,p.program_date) operating_end_date,
              p.program_status,p.host_org,p.manager_name,p.description,p.parent_program_id,
              (SELECT COUNT(*) FROM program child WHERE child.parent_program_id=p.program_id) activity_count,
              (SELECT COUNT(*) FROM lecture_event e WHERE e.program_id=p.program_id OR e.program_id IN
                 (SELECT child.program_id FROM program child WHERE child.parent_program_id=p.program_id)) lecture_count,
              (SELECT COUNT(*) FROM lecture_registration r JOIN lecture_event e ON e.lecture_id=r.lecture_id
                WHERE (e.program_id=p.program_id OR e.program_id IN
                  (SELECT child.program_id FROM program child WHERE child.parent_program_id=p.program_id))
                  AND r.status='REGISTERED') participant_count
         FROM program p LEFT JOIN program_type t ON t.category_code=p.program_category_code
        WHERE p.parent_program_id IS NULL
          AND (:q IS NULL OR UPPER(p.detail_program_name) LIKE :like_q)
          AND (:category IS NULL OR p.program_category_code=:category)
          AND (:form IS NULL OR p.operating_form=:form)
          AND (:status IS NULL OR p.program_status=:status)
          AND (:year IS NULL OR EXTRACT(YEAR FROM NVL(p.operating_start_date,p.program_date))=:year)
          AND (:month IS NULL OR EXTRACT(MONTH FROM NVL(p.operating_start_date,p.program_date))=:month)
        ORDER BY NVL(p.operating_start_date,p.program_date) DESC,p.program_id DESC
        OFFSET :offset ROWS FETCH NEXT :limit ROWS ONLY`,
      { q, like_q: `%${(q || "").toUpperCase()}%`, category, form, status, year, month, ...paging(req.query) },
    ))));
  });

  r.get("/programs/types", permit("PROGRAM_READ", ...readPermissions), async (req, res) => {
    const items = await db.transaction((c) => rows(c,
      "SELECT category_code,category_name,is_active,sort_order FROM program_type WHERE is_active='Y' ORDER BY sort_order,category_code"));
    res.json({
      items: items.map((item) => ({ ...item, DEFAULT_MILEAGE: defaultProgramMileage(item.CATEGORY_CODE) })),
      maxMileage: maxProgramMileage,
    });
  });

  r.get("/programs/:id", permit("PROGRAM_READ", ...readPermissions), async (req, res) => {
    const programId = id(req.params.id);
    res.json(await db.transaction(async (c) => {
      const program = await one(c,
        `SELECT p.program_id,p.program_type,p.detail_program_name program_name,p.program_date,p.host_org,p.program_category_code,
                p.operating_form,NVL(p.operating_start_date,p.program_date) operating_start_date,
                NVL(p.operating_end_date,p.program_date) operating_end_date,p.manager_name,p.description,
                p.program_status,p.parent_program_id,t.category_name program_category,m.grant_mileage mileage_points
           FROM program p LEFT JOIN program_type t ON t.category_code=p.program_category_code
           LEFT JOIN mileage_standard m ON m.program_id=p.program_id AND m.participation_award_type='PARTICIPATION'
          WHERE p.program_id=:program`,
        { program: programId });
      ensure(program, 404, "프로그램이 없습니다.");
      const activities = await rows(c,
        `SELECT p.program_id,p.detail_program_name program_name,p.program_type,p.program_category_code,
                t.category_name program_category,NVL(p.operating_start_date,p.program_date) operating_start_date,
                NVL(p.operating_end_date,p.program_date) operating_end_date,p.program_status,
                p.host_org,p.manager_name,
                (SELECT COUNT(*) FROM lecture_event e WHERE e.program_id=p.program_id) lecture_count
           FROM program p LEFT JOIN program_type t ON t.category_code=p.program_category_code
          WHERE p.parent_program_id=:program ORDER BY NVL(p.operating_start_date,p.program_date),p.program_id`,
        { program: programId });
      const lectures = await rows(c,
        `SELECT v.* FROM v_lecture_admin v JOIN program p ON p.program_id=v.program_id
          WHERE p.program_id=:program OR p.parent_program_id=:program
          ORDER BY v.lecture_start_at DESC,v.lecture_id DESC`,
        { program: programId });
      return { program, activities, lectures };
    }));
  });

  r.post("/programs", permit("LECTURE_MANAGE"), async (req, res) => {
    const form = choice(req.body.operatingForm || "SINGLE", ["SINGLE", "COMPOSITE"]);
    const start = date(req.body.startDate, "운영 시작일");
    const end = date(req.body.endDate, "운영 종료일");
    ensure(start <= end, 400, "종료일은 시작일 이후여야 합니다.");
    const name = text(req.body.programName, "프로그램명", 100);
    const status = choice(req.body.status || "PLANNED", ["PLANNED", "ONGOING", "COMPLETED", "CANCELLED"]);
    const points = req.body.mileagePoints === undefined ? undefined : programMileage(req.body.mileagePoints);
    const idOut = await db.transaction(async (c) => {
      const category = await programCategory(c, req.body.categoryCode);
      const result = await c.execute(`INSERT INTO program(program_id,program_type,detail_program_name,program_date,host_org,
        program_category_code,operating_form,operating_start_date,operating_end_date,manager_name,description,program_status)
        VALUES(program_seq.NEXTVAL,:legacyType,:name,TO_DATE(:startDate,'YYYY-MM-DD'),:host,:category,:form,
          TO_DATE(:startDate,'YYYY-MM-DD'),TO_DATE(:endDate,'YYYY-MM-DD'),:manager,:description,:status)
        RETURNING program_id INTO :out_id`, {
        legacyType: category, name, startDate: start, host: optionalText(req.body.hostOrg, 100), category, form,
        endDate: end, manager: optionalText(req.body.managerName, 100), description: optionalText(req.body.description, 2000), status,
        out_id: outNumber(),
      });
      const [programId] = result.outBinds.out_id;
      await saveProgramMileage(c, programId, points ?? defaultProgramMileage(category));
      await audit(c, req.user.userId, "PROGRAM", programId, "CREATE", null, name, "Program created");
      return programId;
    });
    res.status(201).json({ programId: idOut });
  });

  r.patch("/programs/:id", permit("LECTURE_MANAGE"), async (req, res) => {
    const programId = id(req.params.id);
    const form = choice(req.body.operatingForm, ["SINGLE", "COMPOSITE"]);
    const start = date(req.body.startDate, "운영 시작일"), end = date(req.body.endDate, "운영 종료일");
    ensure(start <= end, 400, "종료일은 시작일 이후여야 합니다.");
    const status = choice(req.body.status, ["PLANNED", "ONGOING", "COMPLETED", "CANCELLED"]);
    const name = text(req.body.programName, "프로그램명", 100);
    const points = req.body.mileagePoints === undefined ? undefined : programMileage(req.body.mileagePoints);
    await db.transaction(async (c) => {
      const category = await programCategory(c, req.body.categoryCode);
      const current = await one(c, "SELECT detail_program_name,operating_form FROM program WHERE program_id=:program AND parent_program_id IS NULL FOR UPDATE", { program: programId });
      ensure(current, 404, "상위 프로그램을 찾을 수 없습니다.");
      const activityCount = await one(c, "SELECT COUNT(*) activity_count FROM program WHERE parent_program_id=:program", { program: programId });
      ensure(form === "COMPOSITE" || Number(activityCount.ACTIVITY_COUNT) === 0, 409, "세부 활동이 있는 프로그램은 복합 형태를 유지해야 합니다.");
      await c.execute(`UPDATE program SET program_type=:legacyType,detail_program_name=:name,program_date=TO_DATE(:startDate,'YYYY-MM-DD'),
        host_org=:host,program_category_code=:category,operating_form=:form,operating_start_date=TO_DATE(:startDate,'YYYY-MM-DD'),
        operating_end_date=TO_DATE(:endDate,'YYYY-MM-DD'),manager_name=:manager,description=:description,program_status=:status
        WHERE program_id=:program`, {
        legacyType: category, name, startDate: start, host: optionalText(req.body.hostOrg, 100), category, form,
        endDate: end, manager: optionalText(req.body.managerName, 100), description: optionalText(req.body.description, 2000), status, program: programId,
      });
      if (points !== undefined) await saveProgramMileage(c, programId, points);
      await audit(c, req.user.userId, "PROGRAM", programId, "UPDATE", current.DETAIL_PROGRAM_NAME, name, "Program updated");
    });
    res.json({ message: "프로그램을 수정했습니다." });
  });

  r.post("/programs/:id/activities", permit("LECTURE_MANAGE"), async (req, res) => {
    const parentId = id(req.params.id);
    const start = date(req.body.startDate, "활동 시작일"), end = date(req.body.endDate, "활동 종료일");
    ensure(start <= end, 400, "종료일은 시작일 이후여야 합니다.");
    const name = text(req.body.programName, "활동명", 100);
    const result = await db.transaction(async (c) => {
      const category = await programCategory(c, req.body.categoryCode);
      const parent = await one(c, "SELECT program_id,operating_form FROM program WHERE program_id=:program AND parent_program_id IS NULL FOR UPDATE", { program: parentId });
      ensure(parent, 404, "상위 프로그램을 찾을 수 없습니다.");
      const out = await c.execute(`INSERT INTO program(program_id,program_type,detail_program_name,program_date,host_org,
        program_category_code,operating_form,operating_start_date,operating_end_date,manager_name,description,program_status,parent_program_id)
        VALUES(program_seq.NEXTVAL,:legacyType,:name,TO_DATE(:startDate,'YYYY-MM-DD'),:host,:category,'SINGLE',
          TO_DATE(:startDate,'YYYY-MM-DD'),TO_DATE(:endDate,'YYYY-MM-DD'),:manager,:description,:status,:parent)
        RETURNING program_id INTO :out_id`, {
        legacyType: category, name, startDate: start, host: optionalText(req.body.hostOrg, 100), category,
        endDate: end, manager: optionalText(req.body.managerName, 100), description: optionalText(req.body.description, 2000),
        status: choice(req.body.status || "PLANNED", ["PLANNED", "ONGOING", "COMPLETED", "CANCELLED"]), parent: parentId,
        out_id: outNumber(),
      });
      await c.execute("UPDATE program SET operating_form='COMPOSITE' WHERE program_id=:parent", { parent: parentId });
      if (parent.OPERATING_FORM !== "COMPOSITE")
        await audit(c, req.user.userId, "PROGRAM", parentId, "UPDATE", parent.OPERATING_FORM, "COMPOSITE", "Program activity added");
      await audit(c, req.user.userId, "PROGRAM_ACTIVITY", out.outBinds.out_id, "CREATE", null, name, "Program activity created");
      return out.outBinds.out_id;
    });
    res.status(201).json({ activityId: result });
  });

  r.get("/lectures", permit(...readPermissions), async (req, res) => {
    const q = optionalText(req.query.q, 100);
    const status = req.query.status ? choice(req.query.status, ["DRAFT", "RECRUITING", "ATTENDANCE", "COMPLETED", "CANCELLED"]) : null;
    const program = req.query.programId ? id(req.query.programId) : null;
    res.json(await db.transaction(async (c) => pageResult(await rows(c,
      `SELECT v.* FROM v_lecture_admin v
        WHERE (:status IS NULL OR v.status=:status)
          AND (:program IS NULL OR EXISTS(SELECT 1 FROM program p WHERE p.program_id=v.program_id AND (p.program_id=:program OR p.parent_program_id=:program)))
          AND (:from_date IS NULL OR v.lecture_start_at>=TO_TIMESTAMP(:from_date,'YYYY-MM-DD'))
          AND (:to_date IS NULL OR v.lecture_start_at<TO_TIMESTAMP(:to_date,'YYYY-MM-DD')+INTERVAL '1' DAY)
          AND (:q IS NULL OR UPPER(v.title) LIKE :like_q OR UPPER(v.lecturer_name) LIKE :like_q OR UPPER(v.location) LIKE :like_q)
          AND (EXISTS(SELECT 1 FROM user_account u WHERE u.user_id=:actor AND u.is_active='Y' AND u.user_type IN ('ADMIN','MASTER'))
               OR EXISTS(SELECT 1 FROM lecture_event e JOIN lecture_professor_user pu ON pu.professor_id=e.professor_id
                          WHERE e.lecture_id=v.lecture_id AND pu.user_id=:actor))
        ORDER BY v.lecture_start_at
        OFFSET :offset ROWS FETCH NEXT :limit ROWS ONLY`, {
        status, program, from_date: req.query.from ? date(req.query.from) : null, to_date: req.query.to ? date(req.query.to) : null,
        q, like_q: `%${(q || "").toUpperCase()}%`, actor: req.user.userId, ...paging(req.query),
      },
    ))));
  });

  r.get("/lectures/summary", permit(...readPermissions), async (req, res) => {
    const from = req.query.from ? date(req.query.from) : null;
    const to = req.query.to ? date(req.query.to) : null;
    const program = req.query.programId ? id(req.query.programId) : null;
    ensure(!from || !to || from <= to, 400, "조회 기간을 확인하세요.");
    const summary = await db.transaction(async (c) => one(c,
      `SELECT COUNT(*) lecture_count,
              NVL(SUM(x.registration_count),0) registration_count,
              NVL(SUM(x.confirmed_count),0) confirmed_count,
              NVL(SUM(x.pending_count),0) pending_count
         FROM (
           SELECT e.lecture_id,
             (SELECT COUNT(*) FROM lecture_registration r
               WHERE r.lecture_id=e.lecture_id AND r.status='REGISTERED'
                 AND NOT EXISTS(SELECT 1 FROM lecture_attendance a WHERE a.lecture_id=r.lecture_id
                                  AND a.registration_id=r.registration_id AND a.is_unregistered='Y')) registration_count,
             (SELECT COUNT(*) FROM lecture_attendance a
               WHERE a.lecture_id=e.lecture_id AND a.confirmation_status='CONFIRMED') confirmed_count,
             (SELECT COUNT(*) FROM lecture_attendance a
               WHERE a.lecture_id=e.lecture_id AND a.confirmation_status='PENDING') pending_count
            FROM lecture_event e
           WHERE (:from_date IS NULL OR e.lecture_start_at>=TO_TIMESTAMP(:from_date,'YYYY-MM-DD'))
             AND (:to_date IS NULL OR e.lecture_start_at<TO_TIMESTAMP(:to_date,'YYYY-MM-DD')+INTERVAL '1' DAY)
             AND (:program IS NULL OR EXISTS(SELECT 1 FROM program p WHERE p.program_id=e.program_id AND (p.program_id=:program OR p.parent_program_id=:program)))
             AND (EXISTS(SELECT 1 FROM user_account u WHERE u.user_id=:actor AND u.is_active='Y' AND u.user_type IN ('ADMIN','MASTER'))
                  OR EXISTS(SELECT 1 FROM lecture_professor_user pu JOIN lecture_event pe ON pe.professor_id=pu.professor_id
                             WHERE pe.lecture_id=e.lecture_id AND pu.user_id=:actor))
         ) x`,
      { from_date: from, to_date: to, program, actor: req.user.userId },
    ));
    res.json({ summary });
  });

  r.get("/lectures/options", permit("LECTURE_MANAGE"), async (req, res) => res.json(await db.transaction(async (c) => ({
    programs: await rows(c, "SELECT program_id,detail_program_name program_name,program_date FROM program ORDER BY program_date DESC"),
    mileageStandards: await rows(c, `SELECT m.standard_id,m.program_id,m.participation_award_type,m.grant_mileage,p.detail_program_name program_name FROM mileage_standard m JOIN program p ON p.program_id=m.program_id ORDER BY m.program_id,m.standard_id`),
    professors: await rows(c, `SELECT p.professor_id,p.name,p.affiliation,MAX(pu.user_id) user_id FROM professor p LEFT JOIN lecture_professor_user pu ON pu.professor_id=p.professor_id WHERE p.is_active='Y' GROUP BY p.professor_id,p.name,p.affiliation ORDER BY p.name`),
  }))));

  r.post("/lectures", permit("LECTURE_MANAGE"), async (req, res) => {
    const program = id(req.body.programId);
    const selectedStandard = req.body.mileageStandardId;
    const useDefault = selectedStandard === undefined || selectedStandard === "PROGRAM_DEFAULT";
    const result = await db.transaction(async (c) => {
      const standard = useDefault
        ? (await one(c, `SELECT standard_id FROM mileage_standard WHERE program_id=:program
            AND participation_award_type='PARTICIPATION'`, { program }))?.STANDARD_ID ?? null
        : selectedStandard ? id(selectedStandard) : null;
      return c.execute(
        `BEGIN lecture_workflow.create_lecture(:actor,:program,:title,:lecturer,:location,:start_at,:end_at,:capacity,:standard,:out_id); END;`, {
        actor: req.user.userId, program, title: text(req.body.title, "강연명", 150),
        lecturer: text(req.body.lecturerName, "강사명", 100), location: text(req.body.location, "장소", 200),
        start_at: timestamp(req.body.lectureStartAt, "시작 일시"), end_at: timestamp(req.body.lectureEndAt, "종료 일시"),
        capacity: id(req.body.capacity), standard,
        out_id: outNumber(),
      });
    });
    res.status(201).json({ lectureId: result.outBinds.out_id });
  });

  r.get("/lectures/:id", permit(...readPermissions), async (req, res) => {
    const lectureId = id(req.params.id);
    res.json(await db.transaction(async (c) => {
      await lectureReader(c, req.user, lectureId);
      const lecture = await one(c, "SELECT * FROM v_lecture_admin WHERE lecture_id=:lecture", { lecture: lectureId });
      ensure(lecture, 404, "강연이 없습니다.");
      return { lecture, summary: await lectureOperationsSummary(c, lectureId) };
    }));
  });

  r.get("/lectures/:id/summary", permit(...readPermissions), async (req, res) => {
    const lectureId = id(req.params.id);
    const summary = await db.transaction(async (c) => {
      await lectureReader(c, req.user, lectureId);
      return lectureOperationsSummary(c, lectureId);
    });
    res.json({ summary });
  });

  r.patch("/lectures/:id", permit("LECTURE_MANAGE"), async (req, res) => {
    await db.transaction((c) => c.execute(
      `BEGIN lecture_workflow.update_lecture(:actor,:lecture,:title,:lecturer,:location,:start_at,:end_at,:capacity,:standard); END;`, {
        actor: req.user.userId, lecture: id(req.params.id), title: text(req.body.title, "강연명", 150),
        lecturer: text(req.body.lecturerName, "강사명", 100), location: text(req.body.location, "장소", 200),
        start_at: timestamp(req.body.lectureStartAt, "시작 일시"), end_at: timestamp(req.body.lectureEndAt, "종료 일시"),
        capacity: id(req.body.capacity), standard: req.body.mileageStandardId ? id(req.body.mileageStandardId) : null,
      },
    ));
    res.json({ message: "강연이 수정되었습니다." });
  });

  r.post("/lectures/:id/professor", permit("LECTURE_MANAGE"), async (req, res) => {
    ensure((req.body.professorId && req.body.userId) || (!req.body.professorId && !req.body.userId), 400, "교수와 사용자 계정을 함께 선택하세요.");
    await db.transaction((c) => c.execute("BEGIN lecture_workflow.assign_professor(:actor,:lecture,:professor,:user_id); END;", {
      actor: req.user.userId, lecture: id(req.params.id), professor: req.body.professorId ? id(req.body.professorId) : null, user_id: req.body.userId ? id(req.body.userId) : null,
    }));
    res.json({ message: "담당 교수가 변경되었습니다." });
  });

  r.post("/lectures/:id/:action", permit("LECTURE_MANAGE"), async (req, res, next) => {
    if (!["open", "start-attendance", "cancel"].includes(req.params.action)) return next();
    const status = { open: "RECRUITING", "start-attendance": "ATTENDANCE", cancel: "CANCELLED" }[req.params.action];
    await db.transaction((c) => c.execute("BEGIN lecture_workflow.set_lecture_status(:actor,:lecture,:status,:reason); END;", {
      actor: req.user.userId, lecture: id(req.params.id), status, reason: text(req.body.reason || `강연 상태 ${status}`, "변경 사유"),
    }));
    res.json({ message: "강연 상태가 변경되었습니다." });
  });

  r.get("/lectures/:id/registrations", permit("LECTURE_MANAGE", "LECTURE_ATTENDANCE_CONFIRM"), async (req, res) => {
    const lecture = id(req.params.id);
    const result = await db.transaction(async (c) => {
      await lectureReader(c, req.user, lecture);
      const registrations = await rows(c,
      `SELECT r.registration_id,r.lecture_id,r.student_id,r.participant_name,r.participant_type,r.contact_info,
              s.student_no,s.student_name,r.registered_at,r.status,a.attendance_id,a.checked_at,a.attendance_type,a.confirmation_status,
              r.status registration_status,CASE WHEN a.is_unregistered='Y' THEN 'UNREGISTERED' ELSE r.status END application_status,
              a.is_unregistered,a.confirmed_by,u.login_id confirmed_by_login_id,a.confirmed_at,
              (SELECT c.status FROM lecture_attendance_correction c
                WHERE c.correction_id=(SELECT MAX(c2.correction_id) FROM lecture_attendance_correction c2
                                        WHERE c2.attendance_id=a.attendance_id)) correction_status
         FROM lecture_registration r LEFT JOIN student s ON s.student_id=r.student_id
         LEFT JOIN lecture_attendance a
           ON a.lecture_id=r.lecture_id AND a.registration_id=r.registration_id
         LEFT JOIN user_account u ON u.user_id=a.confirmed_by
        WHERE r.lecture_id=:lecture ORDER BY r.registered_at`, { lecture },
      );
      return { registrations, summary: await lectureOperationsSummary(c, lecture) };
    });
    if (String(req.query.format).toLowerCase() === "csv") {
      const headers = ["REGISTRATION_ID", "STUDENT_ID", "STUDENT_NO", "STUDENT_NAME", "PARTICIPANT_NAME", "PARTICIPANT_TYPE", "CONTACT_INFO", "REGISTERED_AT", "STATUS", "REGISTRATION_STATUS", "APPLICATION_STATUS", "IS_UNREGISTERED", "ATTENDANCE_ID", "ATTENDANCE_TYPE", "CHECKED_AT", "CONFIRMATION_STATUS", "CONFIRMED_BY", "CONFIRMED_BY_LOGIN_ID", "CONFIRMED_AT"];
      return res.type("text/csv").attachment(`lecture-${lecture}-roster.csv`).send(csvText(headers, result.registrations));
    }
    res.json(result);
  });

  r.post("/lectures/:id/registrations/import", permit("LECTURE_MANAGE"), async (req, res) => {
    const lecture = id(req.params.id), entries = csv(String(req.body.csv || ""));
    const results = await db.transaction(async (c) => {
      const output = [];
      for (const [index, entry] of entries.entries()) {
        try {
          const result = entry.student_id
            ? await c.execute("BEGIN lecture_workflow.register_student(:lecture,:student,:actor,:out_id); END;", { lecture, student: id(entry.student_id), actor: req.user.userId, out_id: outNumber() })
            : await c.execute("BEGIN lecture_workflow.register_guest(:lecture,:name,:contact,:out_id); END;", { lecture, name: text(entry.participant_name || entry.name, "참가자 이름", 100), contact: text(entry.contact_info || entry.contact, "연락처", 200), out_id: outNumber() });
          output.push({ row: index + 2, registrationId: result.outBinds.out_id, status: "IMPORTED" });
        } catch (error) {
          output.push({ row: index + 2, status: "REJECTED", error: error.errorNum ? `DB-${Math.abs(error.errorNum)}` : "INVALID_ROW" });
        }
      }
      return output;
    });
    res.json({ results });
  });

  r.post("/lectures/:id/qr", permit("LECTURE_MANAGE"), async (req, res) => {
    const lecture = id(req.params.id), ttl = Math.min(120, Math.max(1, Number(req.body.ttlMinutes || 15)));
    ensure(Number.isInteger(ttl), 400, "QR 유효시간을 확인하세요.");
    const rawToken = token();
    const base = process.env.PUBLIC_APP_BASE || process.env.APP_ORIGIN || "https://localhost:5173";
    const checkInUrl = new URL(`/public/lectures/${lecture}/check-in?token=${encodeURIComponent(rawToken)}`, base).toString();
    const qrDataUrl = await QRCode.toDataURL(checkInUrl, { errorCorrectionLevel: "M", margin: 2, width: 280 });
    const result = await db.transaction((c) => c.execute(
      "BEGIN lecture_workflow.issue_qr(:actor,:lecture,:hash,:expires,:out_id); END;",
      { actor: req.user.userId, lecture, hash: tokenHash(rawToken), expires: new Date(Date.now() + ttl * 60000), out_id: outNumber() },
    ));
    res.status(201).json({ tokenId: result.outBinds.out_id, token: rawToken, checkInUrl, qrDataUrl, expiresInMinutes: ttl });
  });

  r.patch("/lectures/:lectureId/qr/:tokenId", permit("LECTURE_MANAGE"), async (req, res) => {
    ensure(typeof req.body.active === "boolean", 400, "QR 활성화 여부를 확인하세요.");
    await db.transaction((c) => c.execute("BEGIN lecture_workflow.set_qr_active(:actor,:lecture,:token,:active); END;", {
      actor: req.user.userId, lecture: id(req.params.lectureId), token: id(req.params.tokenId), active: req.body.active ? "Y" : "N",
    }));
    res.json({ message: "QR 상태가 변경되었습니다." });
  });

  r.get("/lectures/:id/attendance", permit("LECTURE_ATTENDANCE_CONFIRM", "LECTURE_MANAGE"), async (req, res) => {
    const lecture = id(req.params.id);
    const result = await db.transaction(async (c) => {
      await lectureReader(c, req.user, lecture);
      const attendance = await rows(c,
      `SELECT a.attendance_id,a.lecture_id,a.registration_id,a.student_id,a.is_unregistered,
              s.student_no,s.student_name,r.participant_name,r.participant_type,r.contact_info,r.status registration_status,
              a.checked_at,a.attendance_type,
              a.confirmation_status,a.confirmed_by,a.confirmed_at,
              u.login_id confirmed_by_login_id,
              (SELECT c.status FROM lecture_attendance_correction c
                WHERE c.correction_id=(SELECT MAX(c2.correction_id) FROM lecture_attendance_correction c2
                                        WHERE c2.attendance_id=a.attendance_id)) correction_status
         FROM lecture_attendance a JOIN lecture_registration r ON r.registration_id=a.registration_id
         LEFT JOIN student s ON s.student_id=a.student_id LEFT JOIN user_account u ON u.user_id=a.confirmed_by
        WHERE a.lecture_id=:lecture ORDER BY a.checked_at`, { lecture },
      );
      return { attendance, summary: await lectureOperationsSummary(c, lecture) };
    });
    res.json(result);
  });

  r.post("/lectures/:lectureId/attendance/:attendanceId/review", permit("LECTURE_ATTENDANCE_CONFIRM"), async (req, res) => {
    await db.transaction((c) => c.execute("BEGIN lecture_workflow.review_attendance(:actor,:attendance,:action,:reason); END;", {
      actor: req.user.userId, attendance: id(req.params.attendanceId),
      action: choice(req.body.action, ["CONFIRMED", "REJECTED"]), reason: text(req.body.reason, "검토 사유"),
    }));
    res.json({ message: "출석이 검토되었습니다." });
  });

  r.post("/lectures/:lectureId/attendance/:attendanceId/correct", permit("LECTURE_ATTENDANCE_CONFIRM"), async (req, res) => {
    await db.transaction(async (c) => {
      const lecture = id(req.params.lectureId);
      await lectureReader(c, req.user, lecture);
      await c.execute("BEGIN lecture_correction_workflow.correct_attendance(:actor,:lecture,:attendance,:reason); END;", {
        actor: req.user.userId, lecture, attendance: id(req.params.attendanceId),
        reason: text(req.body.reason, "정정 사유", 500),
      });
    });
    res.json({ message: "출석 정정과 연결 마일리지 회수가 완료되었습니다." });
  });

  r.post("/lectures/:lectureId/attendance/:attendanceId/reconfirm", permit("LECTURE_ATTENDANCE_CONFIRM"), async (req, res) => {
    await db.transaction(async (c) => {
      const lecture = id(req.params.lectureId);
      await lectureReader(c, req.user, lecture);
      await c.execute("BEGIN lecture_correction_workflow.reconfirm_attendance(:actor,:lecture,:attendance,:reason); END;", {
        actor: req.user.userId, lecture, attendance: id(req.params.attendanceId),
        reason: text(req.body.reason, "재확정 사유", 500),
      });
    });
    res.json({ message: "출석 재확정 처리가 완료되었습니다." });
  });

  r.post("/lectures/:id/confirm-attendance", permit("LECTURE_ATTENDANCE_CONFIRM"), async (req, res) => {
    await db.transaction((c) => c.execute("BEGIN lecture_workflow.confirm_attendance(:actor,:lecture); END;", { actor: req.user.userId, lecture: id(req.params.id) }));
    res.json({ message: "출석이 확정되었습니다." });
  });

  r.get("/lectures/:id/logs", permit("LECTURE_READ", "LECTURE_MANAGE", "LECTURE_ATTENDANCE_CONFIRM", "MILEAGE_READ", "MILEAGE_PROCESS"), async (req, res) => {
    const lecture = id(req.params.id);
    const logs = await db.transaction(async (c) => {
      await lectureReader(c, req.user, lecture);
      return rows(c,
        `SELECT l.log_id,l.actor_user_id,u.login_id actor_login_id,l.target_type,l.target_id,l.action_type,
                DBMS_LOB.SUBSTR(l.old_value,1000,1) old_value,DBMS_LOB.SUBSTR(l.new_value,1000,1) new_value,
                l.processed_at,l.reason
           FROM change_log l LEFT JOIN user_account u ON u.user_id=l.actor_user_id
          WHERE (l.target_type='LECTURE' AND l.target_id=:lecture)
             OR (l.target_type='LECTURE_MILEAGE' AND l.target_id=:lecture)
             OR (l.target_type='MILEAGE' AND l.target_id IN (SELECT application_id FROM mileage_application WHERE lecture_id=:lecture))
             OR (l.target_type='LECTURE_QR' AND l.target_id IN (SELECT token_id FROM lecture_qr_token WHERE lecture_id=:lecture))
             OR (l.target_type='LECTURE_ATTENDANCE' AND l.target_id IN (SELECT attendance_id FROM lecture_attendance WHERE lecture_id=:lecture))
          ORDER BY l.processed_at DESC,l.log_id DESC`, { lecture },
      );
    });
    res.json({ logs });
  });

  r.get("/admin/lecture-logs", master, async (req, res) => {
    const lecture = req.query.lectureId ? id(req.query.lectureId) : null;
    const logs = await db.transaction((c) => rows(c,
      `SELECT l.log_id,l.actor_user_id,l.target_type,l.target_id,l.action_type,
              DBMS_LOB.SUBSTR(l.old_value,1000,1) old_value,DBMS_LOB.SUBSTR(l.new_value,1000,1) new_value,
              l.processed_at,l.reason
         FROM change_log l
        WHERE (l.target_type='LECTURE' AND (:lecture IS NULL OR l.target_id=:lecture))
           OR (l.target_type='LECTURE_MILEAGE' AND (:lecture IS NULL OR l.target_id=:lecture))
           OR (l.target_type='LECTURE_QR' AND (:lecture IS NULL OR l.target_id IN (SELECT token_id FROM lecture_qr_token WHERE lecture_id=:lecture)))
           OR (l.target_type='LECTURE_ATTENDANCE' AND (:lecture IS NULL OR l.target_id IN (SELECT attendance_id FROM lecture_attendance WHERE lecture_id=:lecture)))
        ORDER BY l.processed_at DESC,l.log_id DESC`, { lecture },
    ));
    res.json({ logs });
  });
  return r;
}
