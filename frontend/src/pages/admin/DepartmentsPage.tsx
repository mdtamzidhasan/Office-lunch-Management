import { useCallback, useEffect, useState } from 'react';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { Alert, Button, EmptyState, LoadingState, PageHeading, TextField } from '../../components/ui';
import { api, ApiError } from '../../lib/api';
import { describeError } from '../../lib/errors';
import { firstErrors, useFocusHeading, usePageTitle } from '../../lib/hooks';
import type { AdminDepartment } from '../../lib/types';

type Dialog =
  | { kind: 'form'; department: AdminDepartment | null } // null = add
  | { kind: 'toggle'; department: AdminDepartment }
  | null;

export default function DepartmentsPage() {
  usePageTitle('Departments');
  const heading = useFocusHeading<HTMLHeadingElement>();

  const [rows, setRows] = useState<AdminDepartment[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [dialogError, setDialogError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setRows((await api.get<AdminDepartment[]>('/admin/departments')).data);
    } catch (e) {
      setError(describeError(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  function open(next: Dialog) {
    setFieldErrors({});
    setDialogError(null);
    if (next?.kind === 'form') {
      setName(next.department?.name ?? '');
      setCode(next.department?.code ?? '');
    }
    setDialog(next);
  }

  async function submit() {
    if (!dialog) return;
    setBusy(true);
    setDialogError(null);
    setFieldErrors({});
    try {
      if (dialog.kind === 'form') {
        if (!name.trim()) {
          setFieldErrors({ name: 'Enter a department name.' });
          return;
        }
        const body = { name: name.trim(), code: code.trim() || null };
        if (dialog.department) {
          await api.put(`/admin/departments/${dialog.department.id}`, { ...body, is_active: dialog.department.is_active });
          setMessage(`${body.name} was updated.`);
        } else {
          await api.post('/admin/departments', body);
          setMessage(`${body.name} was added.`);
        }
      } else {
        const d = dialog.department;
        await api.put(`/admin/departments/${d.id}`, { name: d.name, code: d.code, is_active: !d.is_active });
        setMessage(`${d.name} was ${d.is_active ? 'deactivated' : 'activated'}.`);
      }
      setDialog(null);
      setBusy(false); // the save is done; do not keep the next dialog "busy" while the list reloads
      await load();
    } catch (e) {
      if (e instanceof ApiError && e.code === 'validation_failed') setFieldErrors(firstErrors(e.details));
      else setDialogError(describeError(e));
    } finally {
      setBusy(false);
    }
  }

  const form = dialog?.kind === 'form' ? dialog : null;
  const toggle = dialog?.kind === 'toggle' ? dialog.department : null;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <PageHeading headingRef={heading} info="Departments are never deleted, because employees and their history refer to them. Deactivate one to stop new assignments.">Departments</PageHeading>
        <Button onClick={() => open({ kind: 'form', department: null })}>Add department</Button>
      </div>

      <div aria-live="polite">{message ? <Alert kind="success" live={false}>{message}</Alert> : null}</div>
      {error ? (
        <Alert kind="error">
          {error}{' '}
          <button type="button" className="font-semibold underline" onClick={() => void load()}>Try again</button>
        </Alert>
      ) : null}

      {loading ? (
        <LoadingState label="Loading departments..." />
      ) : !error && rows.length === 0 ? (
        <EmptyState title="No departments yet">Add the first one with the button above.</EmptyState>
      ) : !error ? (
        <div role="region" aria-label="Department list" tabIndex={0} className="relative overflow-x-auto card">
          <table className="w-full min-w-[36rem] border-collapse text-left">
            <caption className="sr-only">Departments, {rows.length} in total</caption>
            <thead className="bg-fern-100">
              <tr>
                <th scope="col" className="px-4 py-3">Name</th>
                <th scope="col" className="px-4 py-3">Code</th>
                <th scope="col" className="px-4 py-3">Employees</th>
                <th scope="col" className="px-4 py-3">Status</th>
                <th scope="col" className="px-4 py-3">Actions</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((d) => (
                <tr key={d.id} className="border-t border-fern-300">
                  <th scope="row" className="px-4 py-3 font-semibold">{d.name}</th>
                  <td className="px-4 py-3">{d.code ?? '-'}</td>
                  <td className="px-4 py-3">{d.users_count}</td>
                  <td className="px-4 py-3">
                    <span className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-sm font-semibold ${d.is_active ? 'border-fern-700 bg-fern-100 text-fern-900' : 'border-neutral-700 bg-neutral-100 text-neutral-700'}`}>
                      <span aria-hidden="true">{d.is_active ? '✓' : '⊖'}</span>
                      {d.is_active ? 'Active' : 'Inactive'}
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex flex-wrap gap-2">
                      <Button variant="secondary" onClick={() => open({ kind: 'form', department: d })}>
                        Edit{' '}<span className="sr-only">{d.name}</span>
                      </Button>
                      <Button variant="secondary" onClick={() => open({ kind: 'toggle', department: d })}>
                        {d.is_active ? 'Deactivate' : 'Activate'}{' '}<span className="sr-only">{d.name}</span>
                      </Button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}

      <ConfirmDialog
        open={Boolean(form)}
        title={form?.department ? 'Edit department' : 'Add department'}
        confirmLabel="Save"
        busy={busy}
        error={dialogError}
        onConfirm={() => void submit()}
        onClose={() => setDialog(null)}
      >
        <div className="flex flex-col gap-3">
          <TextField name="name" label="Name" required value={name} onChange={(e) => setName(e.target.value)} error={fieldErrors.name} />
          <TextField name="code" label="Code (optional)" value={code} onChange={(e) => setCode(e.target.value)} error={fieldErrors.code} />
        </div>
      </ConfirmDialog>

      <ConfirmDialog
        open={Boolean(toggle)}
        title={toggle?.is_active ? 'Deactivate this department?' : 'Activate this department?'}
        confirmLabel={toggle?.is_active ? 'Deactivate department' : 'Activate department'}
        danger={Boolean(toggle?.is_active)}
        busy={busy}
        error={dialogError}
        onConfirm={() => void submit()}
        onClose={() => setDialog(null)}
      >
        <p>
          {toggle?.is_active
            ? `${toggle?.name} can no longer be chosen for new employees. The ${toggle?.users_count} employee(s) already in it keep it.`
            : `${toggle?.name} can be chosen for employees again.`}
        </p>
      </ConfirmDialog>
    </div>
  );
}
