import { useState, type FormEvent } from "react";
import { Modal, ErrorState } from "../components";
import { mutate } from "../api";
export type Field = {
  name: string;
  label: string;
  type?: string;
  required?: boolean;
  options?: { value: string; label: string }[];
  value?: string | number;
  min?: number;
  max?: number;
  maxLength?: number;
  multiline?: boolean;
};
export type FormSpec = {
  title: string;
  path: string;
  method: string;
  fields: Field[];
  extra?: Record<string, unknown>;
};
export function Fields({ fields }: { fields: Field[] }) {
  return (
    <>
      {fields.map((f) => (
        <label key={f.name}>
          {f.label}
          {f.options ? (
            <select
              name={f.name}
              defaultValue={f.value}
              required={f.required !== false}
            >
              {f.options.map((o) => (
                <option value={o.value} key={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          ) : f.multiline ? (
            <textarea
              name={f.name}
              defaultValue={f.value}
              maxLength={f.maxLength ?? 2000}
              required={f.required !== false}
              rows={5}
            />
          ) : (
            <input
              name={f.name}
              type={f.type || "text"}
              defaultValue={f.value}
              min={f.min}
              max={f.max}
              step={f.type === "number" ? 1 : undefined}
              maxLength={f.maxLength ?? (f.type === "password" ? 72 : 500)}
              autoComplete={f.type === "password" ? "new-password" : "off"}
              required={f.required !== false}
            />
          )}
        </label>
      ))}
    </>
  );
}
export function formValues(form: HTMLFormElement, fields: Field[]) {
  const data = Object.fromEntries(new FormData(form));
  return Object.fromEntries(
    fields.map((f) => [
      f.name,
      f.type === "number" ? Number(data[f.name]) : data[f.name],
    ]),
  );
}
export function EditForm({
  spec,
  onClose,
  onSaved,
  embedded,
  onBusy,
  children,
}: {
  spec: FormSpec;
  onClose: () => void;
  onSaved: (result: Record<string, number>) => void;
  embedded?: boolean;
  onBusy?: (busy: boolean) => void;
  children?: React.ReactNode;
}) {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const data = { ...formValues(e.currentTarget, spec.fields), ...spec.extra };
    setBusy(true);
    onBusy?.(true);
    setError("");
    try {
      const result = await mutate<Record<string, number>>(
        spec.path,
        spec.method,
        data,
      );
      onSaved(result);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
      onBusy?.(false);
    }
  }
  const form = (
    <form className="form-stack" onSubmit={submit}>
      <Fields fields={spec.fields} />
      {children}
      {error && <ErrorState message={error} />}
      <footer>
        <button type="button" disabled={busy} onClick={onClose}>
          취소
        </button>
        <button type="submit" disabled={busy}>
          {busy ? "저장 중" : "저장"}
        </button>
      </footer>
    </form>
  );
  return embedded ? (
    form
  ) : (
    <Modal
      open
      title={spec.title}
      onClose={() => {
        if (!busy) onClose();
      }}
    >
      {form}
    </Modal>
  );
}
