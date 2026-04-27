/**
 * ZIP pre-extraction handler.
 * Lists contents, extracts supported files to temp dir.
 * NEVER extracts executables (.exe, .js, .sh).
 */

const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');
const os = require('os');

const SUPPORTED_EXTENSIONS = ['.csv', '.xlsx', '.xls', '.pdf'];
const BLOCKED_EXTENSIONS = ['.exe', '.js', '.sh', '.bat', '.cmd', '.ps1', '.py'];

async function preExtractZip(zipPath) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'god-sfp-'));

  try {
    // List contents without extracting
    const listOutput = execSync(`unzip -l "${zipPath}"`, { encoding: 'utf8' });
    const lines = listOutput.split('\n');

    const entries = [];
    for (const line of lines) {
      // unzip -l format: "  Length  Date  Time  Name"
      const match = line.match(/\d+\s+\d{2}-\d{2}-\d{2,4}\s+\d{2}:\d{2}\s+(.+)/);
      if (match) {
        const entryName = match[1].trim();
        if (entryName && !entryName.endsWith('/')) {
          entries.push(entryName);
        }
      }
    }

    const results = [];
    for (const entry of entries) {
      const ext = path.extname(entry).toLowerCase();

      if (BLOCKED_EXTENSIONS.includes(ext)) {
        console.log(`[ZIP_HANDLER] BLOCKED: ${entry} (executable)`);
        continue;
      }

      if (!SUPPORTED_EXTENSIONS.includes(ext)) {
        console.log(`[ZIP_HANDLER] SKIPPED: ${entry} (unsupported type)`);
        continue;
      }

      // Extract this single file
      execSync(`unzip -o -j "${zipPath}" "${entry}" -d "${tmpDir}"`, { encoding: 'utf8' });

      const extractedPath = path.join(tmpDir, path.basename(entry));
      if (fs.existsSync(extractedPath)) {
        const typeMap = {
          '.csv': 'csv',
          '.xlsx': 'xlsx',
          '.xls': 'xlsx',
          '.pdf': 'pdf',
        };

        results.push({
          path: extractedPath,
          type: typeMap[ext] || ext.slice(1),
          originalName: entry,
        });
      }
    }

    return results;
  } catch (err) {
    console.error(`[ZIP_HANDLER] Error extracting ${zipPath}:`, err.message);
    return [];
  }
}

module.exports = { preExtractZip };
