import { useCallback, useEffect, useMemo, useState } from 'react';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { Alert, Button, LoadingState, PageHeading, FieldsetTitle } from '../../components/ui';
import { api } from '../../lib/api';
import { describeError } from '../../lib/errors';
import { useFocusHeading, usePageTitle } from '../../lib/hooks';
import type { AccessOverview, AccessRole, PermissionDef } from '../../lib/types';

const GROUP_LABELS: Record<string, string> = {
  users: 'Employees and accounts',
  access: 'Roles and departments',
  settings: 'Settings and calendar',
  meals: 'Lunches',
  orders: 'Restaurants and orders',
  reports: 'Reports',
  audit: 'Audit log',
};

const sorted = (a: Iterable<string>) => [...a].sort();

export default function AccessPage() {
  usePageTitle('Roles and access');
  const heading = useFocusHeading<HTMLHeadingElement>();

  const [data, setData] = useState<AccessOverview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [draft, setDraft] = useState<Set<string>>(new Set());
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const load = useCallback(async (keepSelection?: number) => {
    try {
      const res = await api.get<AccessOverview>('/admin/access');
      setData(res.data);
      const pick = res.data.roles.find((r) => r.id === keepSelection) ?? res.data.roles.find((r) => !r.locked) ?? res.data.roles[0];
      setSelectedId(pick?.id ?? null);
      setDraft(new Set(pick?.permissions ?? []));
    } catch (e) {
      setError(describeError(e));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const role: AccessRole | undefined = data?.roles.find((r) => r.id === selectedId);

  const groups = useMemo(() => {
    const out = new Map<string, PermissionDef[]>();
    for (const p of data?.permissions ?? []) out.set(p.group, [...(out.get(p.group) ?? []), p]);
    return [...out.entries()];
  }, [data]);

  const added = role ? sorted([...draft].filter((k) => !role.permissions.includes(k))) : [];
  const removed = role ? sorted(role.permissions.filter((k) => !draft.has(k))) : [];
  const changed = added.length + removed.length > 0;
  const describe = (key: string) => data?.permissions.find((p) => p.key === key)?.description ?? key;

  function choose(id: number) {
    const next = data?.roles.find((r) => r.id === id);
    setSelectedId(id);
    setDraft(new Set(next?.permissions ?? []));
    setMessage(null);
    setSaveError(null);
  }

  function toggle(key: string) {
    setDraft((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  async function save() {
    if (!role) return;
    setBusy(true);
    setSaveError(null);
    try {
      await api.put(`/admin/roles/${role.id}/permissions`, { permissions: sorted(draft) });
      setConfirm(false);
      setMessage(`Access for ${role.label} was saved. It applies to everyone in that role straight away.`);
      await load(role.id);
    } catch (e) {
      setSaveError(describeError(e));
    } finally {
      setBusy(false);
    }
  }

  if (error) {
    return (
      <div className="flex flex-col gap-4">
        <PageHeading headingRef={heading}>Roles and access</PageHeading>
        <Alert kind="error">{error}</Alert>
      </div>
    );
  }
  if (!data || !role) return <LoadingState label="Loading roles..." />;

  return (
    <div className="flex flex-col gap-6">
      <PageHeading headingRef={heading} info={<>Choose a role, then tick what people in it may do. Changes apply at once to everyone in the role and are recorded
        in the audit log. The server checks these permissions on every request.</>}>Roles and access</PageHeading>

      <div aria-live="polite">{message ? <Alert kind="success" live={false}>{message}</Alert> : null}</div>

      <fieldset className="card card-top flex flex-col gap-3 p-4">
        <FieldsetTitle icon="users">Role</FieldsetTitle>
        <div className="flex flex-wrap gap-3">
          {data.roles.map((r) => (
            <label
              key={r.id}
              className={`inline-flex min-h-9 cursor-pointer items-center gap-2 rounded-full border px-4 text-sm font-semibold ${
                r.id === selectedId ? 'border-fern-900 bg-fern-900 text-white' : 'border-fern-700 bg-white text-fern-900 hover:bg-fern-100'
              }`}
            >
              <input type="radio" name="role" className="size-5 accent-fern-700" checked={r.id === selectedId} onChange={() => choose(r.id)} />
              {r.label}
              <span className="text-sm font-normal">({r.users_count} {r.users_count === 1 ? 'person' : 'people'})</span>
            </label>
          ))}
        </div>
      </fieldset>

      {role.locked ? (
        <Alert kind="info" title="The Admin role is fixed" live={false}>
          Admins always keep every permission, so the system can never be locked out. It is shown here for reference.
        </Alert>
      ) : null}

      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (changed) setConfirm(true);
        }}
        className="flex flex-col gap-5"
      >
        {groups.map(([group, perms]) => (
          <fieldset key={group} className="card card-top flex flex-col gap-3 p-4">
            <FieldsetTitle icon="shield">{GROUP_LABELS[group] ?? group}</FieldsetTitle>
            <ul className="flex flex-col gap-3">
              {perms.map((p) => {
                const checked = role.locked || draft.has(p.key);
                return (
                  <li key={p.key}>
                    <label className="flex min-h-9 items-start gap-3">
                      <input
                        type="checkbox"
                        className="mt-1 size-5 shrink-0 accent-fern-700"
                        checked={checked}
                        disabled={role.locked}
                        onChange={() => toggle(p.key)}
                        aria-describedby={`desc-${p.key}`}
                      />
                      <span>
                        <span className="font-semibold">{p.key}</span>
                        <span id={`desc-${p.key}`} className="block text-sm text-fern-700">{p.description}</span>
                      </span>
                    </label>
                  </li>
                );
              })}
            </ul>
          </fieldset>
        ))}

        {role.locked ? null : (
          <div className="flex flex-wrap items-center gap-3">
            <Button type="submit" disabled={!changed}>Review and save</Button>
            <p aria-live="polite" className="text-fern-900">
              {changed ? `${added.length} to add, ${removed.length} to remove` : 'No changes'}
            </p>
            {changed ? (
              <Button type="button" variant="secondary" onClick={() => setDraft(new Set(role.permissions))}>Undo changes</Button>
            ) : null}
          </div>
        )}
      </form>

      <ConfirmDialog
        open={confirm}
        title={`Save access for ${role.label}?`}
        confirmLabel="Save access"
        danger={removed.length > 0}
        busy={busy}
        error={saveError}
        onConfirm={() => void save()}
        onClose={() => setConfirm(false)}
      >
        <p>This applies immediately to {role.users_count} {role.users_count === 1 ? 'person' : 'people'}.</p>
        {added.length ? (
          <>
            <h3 className="mt-3 font-bold">Will be allowed</h3>
            <ul className="list-disc pl-6">{added.map((k) => <li key={k}>{describe(k)}</li>)}</ul>
          </>
        ) : null}
        {removed.length ? (
          <>
            <h3 className="mt-3 font-bold">Will no longer be allowed</h3>
            <ul className="list-disc pl-6">{removed.map((k) => <li key={k}>{describe(k)}</li>)}</ul>
          </>
        ) : null}
      </ConfirmDialog>
    </div>
  );
}
