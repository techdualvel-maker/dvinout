import { useQueryClient } from '@tanstack/react-query';
import { FileUp } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import SalesTabs from '../../components/sales/SalesTabs';
import { Button, Card, Chip, ErrorNote, PageHead } from '../../components/ui';
import { useFeedback } from '../../components/ui/feedback';
import { api } from '../../lib/api';

const STATUS_COLOR = { ok: '#16a34a', duplicate: '#d97706', error: '#dc2626' };
const TEMPLATE = 'Name,Company,Phone,Email,Lead Source,Interested Service,Priority,Estimated Value,Status,Assigned To,Notes\n'
  + 'Priya Raman,Raman Textiles,9876543210,priya@raman.in,Referral,Website,high,45000,New,,Met at expo\n';

export default function ImportLeads() {
  const toast = useFeedback();
  const queryClient = useQueryClient();
  const [file, setFile] = useState(null);
  const [preview, setPreview] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  const send = async (dryRun) => {
    setBusy(true);
    setError(null);
    const form = new FormData();
    form.append('file', file);
    form.append('dry_run', dryRun ? 'true' : 'false');
    try {
      const result = await api('/api/leads/import', { method: 'POST', form });
      if (dryRun) setPreview(result);
      else {
        toast.ok(`Imported ${result.created} lead(s).`);
        setPreview(null);
        setFile(null);
        queryClient.invalidateQueries({ predicate: (q) => String(q.queryKey[0]).startsWith('/api/leads') });
      }
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  const templateHref = `data:text/csv;charset=utf-8,${encodeURIComponent(TEMPLATE)}`;
  return (
    <>
      <SalesTabs />
      <PageHead title="Import leads" subtitle="Upload a CSV. You see what will happen before anything is saved; duplicates are skipped." />
      <Card>
        <div className="grid gap-4">
          <p className="text-text-soft">
            Columns are matched by name: <b>Name</b> (required), Company, Phone, Email, Lead Source, Interested Service,
            Priority, Estimated Value, Status, Assigned To (their work email) and Notes.{' '}
            <a href={templateHref} download="leads-template.csv" className="font-semibold text-gold-ink underline">Download a template</a>.
          </p>
          <label className="flex cursor-pointer flex-col items-center gap-2 rounded-[18px] border-2 border-dashed border-gold-line bg-gold-tint/40 px-4 py-8 text-center hover:bg-gold-tint">
            <FileUp className="size-7 text-gold-ink" />
            <b>{file ? file.name : 'Choose a CSV file'}</b>
            <span className="muted">Up to 5 MB and 5000 rows</span>
            <input type="file" accept=".csv,text/csv" className="sr-only" onChange={(e) => { setFile(e.target.files[0] || null); setPreview(null); }} />
          </label>
          <ErrorNote error={error} />
          <div className="flex flex-wrap justify-end gap-2.5">
            <Button disabled={!file} loading={busy && !preview} onClick={() => send(true)}>Check file</Button>
            <Button variant="gold" disabled={!preview || !preview.summary.ok} loading={busy && !!preview} onClick={() => send(false)}>
              Import {preview ? preview.summary.ok : ''} lead(s)
            </Button>
          </div>
        </div>
      </Card>
      {preview && (
        <Card title="Check before importing">
          <div className="mb-3 flex flex-wrap gap-2">
            <Chip color={STATUS_COLOR.ok}>{preview.summary.ok} ready</Chip>
            <Chip color={STATUS_COLOR.duplicate}>{preview.summary.duplicate} duplicates skipped</Chip>
            <Chip color={STATUS_COLOR.error}>{preview.summary.error} with problems</Chip>
          </div>
          <p className="muted mb-3">Matched columns: {Object.entries(preview.columns).map(([k, v]) => `${v} → ${k.replace('_', ' ')}`).join(', ')}</p>
          <div className="max-h-[420px] overflow-auto">
            <table className="data-table">
              <thead><tr><th>Row</th><th>Result</th><th>Details</th></tr></thead>
              <tbody>
                {preview.rows.map((r) => (
                  <tr key={r.line}>
                    <td className="tabular-nums">{r.line}</td>
                    <td><Chip color={STATUS_COLOR[r.status]}>{r.status}</Chip></td>
                    <td>{r.message}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="muted mt-3">After importing, find them in <Link to="/leads" className="font-semibold text-gold-ink underline">Leads</Link>.</p>
        </Card>
      )}
    </>
  );
}
