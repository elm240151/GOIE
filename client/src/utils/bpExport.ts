// 纯 BP 战报导出与剪贴板工具（含 HTTP 非安全上下文 execCommand 兜底）
import { buildBpRoomCsvData, formatBpRoomSummaryText, type BpRoomReport } from '@gdys/shared';

function csvCell(v: string | number | boolean | null | undefined): string {
  const s = v == null ? '' : String(v);
  if (/[",\r\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

export function downloadCsvFile(
  filename: string,
  headers: string[],
  rows: (string | number | boolean | null | undefined)[][],
): void {
  const lines = [headers.map(csvCell).join(','), ...rows.map((r) => r.map(csvCell).join(','))];
  const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function exportBpRoomCsv(report: BpRoomReport): void {
  const { headers, rows } = buildBpRoomCsvData(report);
  downloadCsvFile(`干瞪眼_BP整场战报_${report.bpRoomId}.csv`, headers, rows);
}

export async function copyTextWithFallback(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* 退回 execCommand */
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.left = '-9999px';
    ta.style.top = '0';
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

export function copyBpRoomSummary(report: BpRoomReport): Promise<boolean> {
  return copyTextWithFallback(formatBpRoomSummaryText(report));
}
