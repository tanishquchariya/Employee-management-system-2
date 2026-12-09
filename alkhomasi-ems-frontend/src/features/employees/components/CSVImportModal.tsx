import React, { useState } from 'react';
import { Upload, FileSpreadsheet, Download, Trash2, CheckCircle2, AlertTriangle, XCircle } from 'lucide-react';
import { Dialog } from '../../../components/ui/Dialog';
import { Button } from '../../../components/ui/Button';
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from '../../../components/ui/Table';
import { Employee } from '../../../types/employee';
import { useToast } from '../../../context/ToastContext';
import { parseCSVLine, validateCSVImportRow, CSVRowValidationResult } from '../../../utils/employeeValidation';
import { departmentService } from '../../../services/department.service';
import { ApiError, ApiErrorItem } from '../../../services/types/api';
import { errorMessage } from '../../../lib/errorHandler';

/** Index into the submitted rows that a server error refers to, or null. */
function submittedIndexOf(item: ApiErrorItem): number | null {
  // Bulk-import service errors carry a 1-based `row`; schema errors a path like body.employees.3.email.
  if (typeof item.row === 'number') return item.row - 1;
  const match = /employees\.(\d+)(?:\.(.+))?$/.exec(item.field ?? '');
  return match ? Number(match[1]) : null;
}

function describeServerError(item: ApiErrorItem): string {
  const message = item.message || 'This row was rejected.';
  if (typeof item.row === 'number') return message;
  const field = /employees\.\d+\.(.+)$/.exec(item.field ?? '')?.[1];
  return field ? `${field}: ${message}` : message;
}

interface CSVImportModalProps {
  isOpen: boolean;
  onClose: () => void;
  onImport: (data: Partial<Employee>[]) => Promise<void>;
}

export const CSVImportModal: React.FC<CSVImportModalProps> = ({
  isOpen,
  onClose,
  onImport,
}) => {
  const { addToast } = useToast();
  const [validationResults, setValidationResults] = useState<CSVRowValidationResult[]>([]);
  const [fileName, setFileName] = useState<string>('');
  const [isImporting, setIsImporting] = useState<boolean>(false);

  const validResults = validationResults.filter((r) => r.isValid && r.rowData);
  const validRows = validResults.map((r) => r.rowData!);
  const invalidRowsCount = validationResults.filter((r) => !r.isValid).length;

  const handleDownloadSample = () => {
    /*
     * Template rows use Indian phone numbers and locations. They previously
     * showed US numbers (+1 (555) …) and US cities, which is the format an HR
     * user then copies — and the employee schema rejects a +1 number, so the
     * sample file taught a shape the importer refuses.
     */
    // Probation columns are optional. Allocation is derived from project assignments, so it is not a column.
    const csvContent =
      'FirstName,LastName,Email,Phone,Department,Designation,EmploymentType,Status,JoinDate,BaseSalary,Location,Probation,ProbationEndDate,ResignationDate,ExitDate\n' +
      'Arjun,Sharma,arjun.sharma@company.com,9876543210,Engineering,Staff Engineer,Full-Time,Active,2026-10-01,1450000,"Gwalior, Madhya Pradesh",No,,,\n' +
      'Priya,Nair,priya.nair@company.com,9812345678,Marketing & Sales,Growth Specialist,Full-Time,Active,2026-10-01,820000,"Bengaluru, Karnataka",Yes,2027-03-31,,\n' +
      'Rahul,Verma,rahul.verma@company.com,7700112233,Operations,Process Analyst,Full-Time,Notice Period,2024-06-03,980000,"Indore, Madhya Pradesh",No,,2026-09-15,2026-11-14';

    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', 'employees_import_template.csv');
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const processCSVContent = async (text: string) => {
    const lines = text.split('\n').filter((l) => l.trim().length > 0);
    if (lines.length < 2) {
      addToast({
        title: 'Empty CSV File',
        message: 'The uploaded file does not contain any data rows.',
        type: 'warning',
      });
      return;
    }

    // Departments are a small, complete list. Existing-employee duplicates are
    // not pre-checked here: the server sees every record and reports them per row.
    const depts = await departmentService.getDepartments();

    const headers = parseCSVLine(lines[0]).map((h) => h.replace(/^"|"$/g, ''));
    const results: CSVRowValidationResult[] = [];
    const seenEmailsInBatch = new Set<string>();

    for (let i = 1; i < lines.length; i++) {
      const values = parseCSVLine(lines[i]);
      if (values.length < 2) continue;

      const rowObj: Record<string, string> = {};
      headers.forEach((h, idx) => {
        rowObj[h] = values[idx] || '';
      });

      const res = validateCSVImportRow(rowObj, i, depts, seenEmailsInBatch);
      results.push(res);
    }

    setValidationResults(results);

    const validCount = results.filter((r) => r.isValid).length;
    const invalidCount = results.filter((r) => !r.isValid).length;

    addToast({
      title: 'CSV Validated',
      message: `Found ${validCount} valid record(s) and ${invalidCount} row(s) with validation errors.`,
      type: invalidCount > 0 ? 'warning' : 'success',
    });
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setFileName(file.name);
    const reader = new FileReader();
    reader.onload = async (event) => {
      const content = event.target?.result as string;
      if (content) {
        await processCSVContent(content);
      }
    };
    reader.readAsText(file);
  };

  const handleConfirmImport = async () => {
    if (validRows.length === 0) return;

    try {
      setIsImporting(true);
      await onImport(validRows);
      addToast({
        title: 'Bulk Import Successful',
        message: `Successfully imported ${validRows.length} employee(s).`,
        type: 'success',
      });
      setValidationResults([]);
      setFileName('');
      onClose();
    } catch (err) {
      const rowErrors = err instanceof ApiError ? err.errors ?? [] : [];
      const byRowIndex = new Map<number, string[]>();
      const unplaced: string[] = [];
      for (const item of rowErrors) {
        const target = validResults[submittedIndexOf(item) ?? -1];
        if (!target) {
          unplaced.push(describeServerError(item));
          continue;
        }
        byRowIndex.set(target.rowIndex, [...(byRowIndex.get(target.rowIndex) ?? []), describeServerError(item)]);
      }

      if (byRowIndex.size > 0) {
        // Show the server's verdict against the rows it rejected; the rest stay importable.
        setValidationResults((prev) =>
          prev.map((r) => {
            const serverErrors = byRowIndex.get(r.rowIndex);
            return serverErrors ? { ...r, isValid: false, errors: [...r.errors, ...serverErrors] } : r;
          })
        );
      }

      if (!(err instanceof ApiError && err.notified) || unplaced.length > 0) {
        addToast({
          title: 'Import Failed',
          message: [
            errorMessage(err, 'Failed to import CSV records.'),
            ...unplaced,
          ].join(' '),
          type: 'error',
        });
      }
    } finally {
      setIsImporting(false);
    }
  };

  return (
    <Dialog
      isOpen={isOpen}
      onClose={onClose}
      title="Import Employees via CSV"
      description="Upload a CSV file or use our template to import multiple employee profiles at once with automatic integrity validation."
      size="lg"
      footer={
        <div className="flex items-center justify-between w-full">
          <Button variant="outline" size="sm" onClick={handleDownloadSample} className="gap-1.5 text-xs">
            <Download className="h-3.5 w-3.5" /> Sample CSV Template
          </Button>
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" onClick={onClose} disabled={isImporting}>
              Cancel
            </Button>
            <Button
              onClick={handleConfirmImport}
              size="sm"
              disabled={validRows.length === 0 || isImporting}
              className="gap-1.5"
            >
              <CheckCircle2 className="h-4 w-4" />
              {isImporting ? 'Importing...' : `Import ${validRows.length} Valid Record(s)`}
            </Button>
          </div>
        </div>
      }
    >
      <div className="space-y-4">
        {/* Upload Drop Area */}
        <div className="border-2 border-dashed rounded-xl p-6 text-center hover:border-primary/50 transition-colors bg-muted/20">
          <FileSpreadsheet className="h-10 w-10 text-primary mx-auto mb-2" />
          <h4 className="text-sm font-bold text-foreground">Upload Employee CSV File</h4>
          <p className="text-xs text-muted-foreground mt-1 mb-3">
            Select a .csv file containing FirstName, LastName, Email, Phone, Department, Designation, EmploymentType, JoinDate, BaseSalary.
            Optional: Status (Active, On Leave, Notice Period), Probation, ProbationEndDate, ResignationDate, ExitDate. Allocation is derived from project assignments.
          </p>
          <label className="inline-flex items-center gap-2 px-4 py-2 text-xs font-bold bg-primary text-primary-foreground rounded-lg cursor-pointer hover:bg-primary/90 transition-colors shadow-xs">
            <Upload className="h-4 w-4" /> Choose File
            <input type="file" accept=".csv" onChange={handleFileUpload} className="hidden" />
          </label>
          {fileName && (
            <span className="block text-xs font-mono text-emerald-600 dark:text-emerald-400 font-bold mt-2">
              Selected: {fileName}
            </span>
          )}
        </div>

        {/* Validation Summary Stats & Rows */}
        {validationResults.length > 0 && (
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-3">
                <span className="text-xs font-bold text-foreground">
                  Total Parsed: {validationResults.length}
                </span>
                <span className="text-xs font-bold text-emerald-600 dark:text-emerald-400 flex items-center gap-1">
                  <CheckCircle2 className="h-3.5 w-3.5" /> {validRows.length} Valid
                </span>
                {invalidRowsCount > 0 && (
                  <span className="text-xs font-bold text-rose-600 dark:text-rose-400 flex items-center gap-1">
                    <AlertTriangle className="h-3.5 w-3.5" /> {invalidRowsCount} Invalid
                  </span>
                )}
              </div>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setValidationResults([]);
                  setFileName('');
                }}
                className="text-xs text-destructive hover:text-destructive gap-1"
              >
                <Trash2 className="h-3.5 w-3.5" /> Clear
              </Button>
            </div>

            <div className="max-h-60 overflow-y-auto border rounded-xl bg-card">
              <Table className="text-xs">
                <TableHeader className="bg-muted border-b font-bold text-muted-foreground sticky top-0">
                  <TableRow>
                    <TableHead className="p-2 w-12">Row</TableHead>
                    <TableHead className="p-2">Status</TableHead>
                    <TableHead className="p-2">Name / Email</TableHead>
                    <TableHead className="p-2">Department</TableHead>
                    <TableHead className="p-2">Validation Details</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {validationResults.map((res) => (
                    <TableRow
                      key={res.rowIndex}
                      className={res.isValid ? 'hover:bg-muted/30' : 'bg-rose-500/5 hover:bg-rose-500/10'}
                    >
                      <TableCell className="p-2 font-mono font-bold text-muted-foreground">#{res.rowIndex}</TableCell>
                      <TableCell className="p-2">
                        {res.isValid ? (
                          <span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-600 dark:text-emerald-400 bg-emerald-500/10 px-2 py-0.5 rounded-full">
                            <CheckCircle2 className="h-3 w-3" /> Valid
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-[11px] font-bold text-rose-600 dark:text-rose-400 bg-rose-500/10 px-2 py-0.5 rounded-full">
                            <XCircle className="h-3 w-3" /> Failed
                          </span>
                        )}
                      </TableCell>
                      <TableCell className="p-2">
                        <div className="font-bold text-foreground">
                          {res.rowData?.fullName || 'N/A'}
                        </div>
                        <div className="text-[10px] font-mono text-muted-foreground">
                          {res.rowData?.email || 'Missing Email'}
                        </div>
                      </TableCell>
                      <TableCell className="p-2">{res.rowData?.departmentName || 'N/A'}</TableCell>
                      <TableCell className="p-2">
                        {res.isValid ? (
                          <span className="text-[11px] text-muted-foreground">Ready for import</span>
                        ) : (
                          <ul className="list-disc list-inside text-[11px] text-rose-600 dark:text-rose-400 font-semibold space-y-0.5">
                            {res.errors.map((err, idx) => (
                              <li key={idx}>{err}</li>
                            ))}
                          </ul>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </div>
        )}
      </div>
    </Dialog>
  );
};
