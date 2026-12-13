import { PermissionGuard } from "../components";
import { RequestList } from "./LectureRequestPage";

export function LectureRequestAdminPage() {
  return (
    <PermissionGuard anyOf={["LECTURE_REQUEST_REVIEW"]}>
      <RequestList review />
    </PermissionGuard>
  );
}
