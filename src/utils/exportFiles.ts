import { Platform } from 'react-native';
import { Directory } from 'expo-file-system';
import type { ExportFile } from './trainingExport';

/**
 * Writes export files where the player chooses (Complex Corrections
 * milestone). Local only — no upload, no share sheet, no network:
 *  - Web: each file is a normal browser download.
 *  - Android: the system folder picker (Storage Access Framework); the
 *    files are created in the folder the player picks.
 * Returns how many files were written, or 'cancelled' when the player
 * dismissed the folder picker.
 */
export async function saveExportFiles(files: ExportFile[]): Promise<number | 'cancelled'> {
  if (Platform.OS === 'web') {
    for (const file of files) {
      const blob = new Blob([file.content], { type: `${file.mimeType};charset=utf-8` });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = file.name;
      document.body.appendChild(link);
      link.click();
      link.remove();
      // Give the browser a moment to start the download before the URL goes away.
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
    return files.length;
  }

  let directory: Directory;
  try {
    directory = await Directory.pickDirectoryAsync();
  } catch {
    return 'cancelled';
  }
  if (!directory) return 'cancelled';
  for (const file of files) {
    const created = directory.createFile(file.name, file.mimeType);
    created.write(file.content);
  }
  return files.length;
}
