/** Types for the lunch reports. Every report comes back in one generic shape, so one table renders them all. */

export type ReportType = 'summary' | 'departments' | 'employee';

export type Cell = string | number | null;

export interface ReportData {
  report: ReportType;
  title: string;
  range: { from: string; to: string };
  timezone: string;
  generated_at: string;
  generated_by: string;
  note: string;
  filters: [string, string][];
  columns: string[];
  numeric: boolean[];
  rows: { cells: Cell[]; muted: boolean }[];
  totals: Cell[] | null;
  stats: [string, string | number][];
  person?: { id: number; name: string; employee_code: string };
}

export interface ReportOptions {
  today: string;
  timezone: string;
  max_days: number;
}

export interface EmployeeHit {
  id: number;
  name: string;
  employee_code: string;
  status: string;
  department: string | null;
}

export const REPORT_LABEL: Record<ReportType, string> = {
  summary: 'Lunch summary (by day, week or month)',
  departments: 'Lunches by department',
  employee: 'Lunch history of one employee',
};

/** 1 decimal for averages, whole numbers as they are, empty for "not applicable". */
export function formatCell(value: Cell): string {
  if (value === null || value === '') return '';
  if (typeof value === 'number') return Number.isInteger(value) ? String(value) : value.toFixed(1);
  return value;
}
