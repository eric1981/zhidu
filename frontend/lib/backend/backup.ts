/**
 * 数据备份: 导出全部数据为 JSON 文件 (Android 走 Filesystem + 系统分享面板,
 * Web 走浏览器下载), 以及从 JSON 文件导入恢复.
 */
import { Capacitor } from '@capacitor/core';
import {
  exportAllData,
  importAllData,
  type BackupData,
} from './db';

function dateStamp(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
}

/**
 * 导出备份.
 * @returns { mode: 'shared' | 'downloaded' } shared=已调起系统分享面板, downloaded=Web 已下载
 */
export async function exportBackup(): Promise<{
  mode: 'shared' | 'downloaded';
  filename: string;
  count: number;
}> {
  const data = await exportAllData();
  const json = JSON.stringify(data, null, 2);
  const filename = `zhidu-backup-${dateStamp()}.json`;

  if (Capacitor.isNativePlatform()) {
    const { Directory, Encoding, Filesystem } = await import('@capacitor/filesystem');
    // 注意: v8 filesystem 缺省 encoding 会把 data 当 base64 解码,
    // 纯文本 JSON 必须显式传 Encoding.UTF8, 否则抛
    // "The 'writeFile' input parameters aren't valid." (IllegalArgumentException 映射)
    await Filesystem.writeFile({
      path: filename,
      data: json,
      directory: Directory.Cache,
      encoding: Encoding.UTF8,
    });
    const uri = await Filesystem.getUri({
      path: filename,
      directory: Directory.Cache,
    });
    const { shareFile } = await import('@/lib/share');
    await shareFile(uri.uri, '纸读数据备份', '导出时间: ' + new Date().toLocaleString('zh-CN'));
    return { mode: 'shared', filename, count: data.papers.length };
  }

  // Web 兜底: 浏览器下载
  const blob = new Blob([json], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
  return { mode: 'downloaded', filename, count: data.papers.length };
}

/**
 * 从 File 对象导入备份 (Web 端 file input 或 WebView 文件选择返回的 File).
 * 解析校验后合并恢复, 返回各表导入条数.
 */
export async function importBackup(
  file: File
): Promise<{ papers: number; favorites: number; progress: number }> {
  const text = await file.text();
  let data: BackupData;
  try {
    data = JSON.parse(text) as BackupData;
  } catch {
    throw new Error('备份文件不是有效的 JSON');
  }
  if (!data || typeof data !== 'object' || !Array.isArray(data.papers)) {
    throw new Error('备份文件格式不正确 (缺少 papers 数组)');
  }
  return importAllData(data);
}
