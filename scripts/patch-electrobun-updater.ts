import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const LOG_PREFIX = "[patch-electrobun-updater]";
const projectRoot = process.cwd();
const electrobunRoot = join(projectRoot, "node_modules", "electrobun");
const updaterRelativePath = join("api", "bun", "core", "Updater.ts");

const startMarker = '\t\t\t\t\t\tconst parentDir = dirname(runningAppBundlePath);';
const endMarker = '\t\t\t\t\t\tquit();';
const patchedMarker = 'const updateInvokerPath = join(parentDir, "update.vbs");';

function getUpdaterFiles() {
  if (!existsSync(electrobunRoot)) {
    throw new Error(`electrobun was not found at ${electrobunRoot}`);
  }

  const distDirs = readdirSync(electrobunRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name.startsWith("dist-"))
    .map((entry) => join(electrobunRoot, entry.name, updaterRelativePath));

  const candidates = [
    join(electrobunRoot, "dist", updaterRelativePath),
    ...distDirs,
  ];

  return [...new Set(candidates)].filter((path) => existsSync(path));
}

function patchUpdaterSource(source: string) {
  if (source.includes(patchedMarker)) {
    return { updated: source, changed: false };
  }

  const startIndex = source.indexOf(startMarker);
  if (startIndex === -1) {
    throw new Error(`could not find start marker: ${startMarker}`);
  }

  const endIndex = source.indexOf(endMarker, startIndex);
  if (endIndex === -1) {
    throw new Error(`could not find end marker: ${endMarker}`);
  }

  const replacement = [
    '\t\t\t\t\t\tconst parentDir = dirname(runningAppBundlePath);',
    '\t\t\t\t\t\tconst updateScriptPath = join(parentDir, "update.bat");',
    '\t\t\t\t\t\tconst updateInvokerPath = join(parentDir, "update.vbs");',
    '\t\t\t\t\t\tconst launcherPath = join(',
    '\t\t\t\t\t\t\trunningAppBundlePath,',
    '\t\t\t\t\t\t\t"bin",',
    '\t\t\t\t\t\t\t"launcher.exe",',
    '\t\t\t\t\t\t);',
    "",
    '\t\t\t\t\t\t// Convert paths to Windows format',
    '\t\t\t\t\t\tconst runningAppWin = runningAppBundlePath.replace(/\\//g, "\\\\");',
    '\t\t\t\t\t\tconst newAppWin = newAppBundlePath.replace(/\\//g, "\\\\");',
    '\t\t\t\t\t\tconst extractionDirWin = extractionDir.replace(/\\//g, "\\\\");',
    '\t\t\t\t\t\tconst launcherPathWin = launcherPath.replace(/\\//g, "\\\\");',
    '\t\t\t\t\t\tconst scriptPathWin = updateScriptPath.replace(/\\//g, "\\\\");',
    '\t\t\t\t\t\tconst invokerPathWin = updateInvokerPath.replace(/\\//g, "\\\\");',
    "",
    '\t\t\t\t\t\t// Create a batch script that will:',
    '\t\t\t\t\t\t// 1. Wait for the current app to exit',
    '\t\t\t\t\t\t// 2. Remove current app folder',
    '\t\t\t\t\t\t// 3. Move new app to current location',
    '\t\t\t\t\t\t// 4. Launch the new app',
    '\t\t\t\t\t\t// 5. Clean up',
    '\t\t\t\t\t\tconst updateScript = `@echo off',
    "setlocal",
    "",
    ":: Wait for the app to fully exit (check if launcher.exe is still running)",
    ":waitloop",
    'tasklist /FI "IMAGENAME eq launcher.exe" 2>NUL | find /I /N "launcher.exe">NUL',
    'if "%ERRORLEVEL%"=="0" (',
    "    timeout /t 1 /nobreak >nul",
    "    goto waitloop",
    ")",
    "",
    ":: Small extra delay to ensure all file handles are released",
    "timeout /t 2 /nobreak >nul",
    "",
    ":: Remove current app folder",
    'if exist "${runningAppWin}" (',
    '    rmdir /s /q "${runningAppWin}"',
    ")",
    "",
    ":: Move new app to current location",
    'move "${newAppWin}" "${runningAppWin}"',
    "",
    ":: Clean up extraction directory",
    'rmdir /s /q "${extractionDirWin}" 2>nul',
    "",
    ":: Launch the new app",
    'start "" "${launcherPathWin}"',
    "",
    ":: Clean up scheduled tasks starting with ElectrobunUpdate_",
    `for /f "tokens=1" %%t in ('schtasks /query /fo list ^| findstr /i "ElectrobunUpdate_"') do (`,
    '    schtasks /delete /tn "%%t" /f >nul 2>&1',
    ")",
    "",
    ":: Delete helper files after a short delay",
    "ping -n 2 127.0.0.1 >nul",
    'del "${invokerPathWin}" 2>nul',
    'del "%~f0"',
    "`;",
    "",
    '\t\t\t\t\t\tconst updateInvoker = `Set shell = CreateObject("WScript.Shell")',
    'shell.Run "cmd.exe /c ""${scriptPathWin}""", 0, False',
    "`;",
    "",
    '\t\t\t\t\t\tawait Bun.write(updateScriptPath, updateScript);',
    '\t\t\t\t\t\tawait Bun.write(updateInvokerPath, updateInvoker);',
    "",
    '\t\t\t\t\t\t// Use Windows Task Scheduler to run the hidden VBS launcher independently',
    '\t\t\t\t\t\t// This ensures the update runs after the app exits without flashing a console window',
    '\t\t\t\t\t\tconst taskName = `ElectrobunUpdate_${Date.now()}`;',
    "",
    '\t\t\t\t\t\t// Create a scheduled task that runs immediately and deletes itself',
    "\t\t\t\t\t\texecSync(",
    '\t\t\t\t\t\t\t`schtasks /create /tn "${taskName}" /tr "wscript.exe \\"${invokerPathWin}\\"" /sc once /st 00:00 /f`,',
    '\t\t\t\t\t\t\t{ stdio: "ignore" },',
    '\t\t\t\t\t\t);',
    '\t\t\t\t\t\texecSync(`schtasks /run /tn "${taskName}"`, { stdio: "ignore" });',
    '\t\t\t\t\t\t// The task will be cleaned up by Windows after it runs, or we delete it in the batch script',
    "",
    '\t\t\t\t\t\t// Use quit() for graceful shutdown - this closes all windows and processes',
    '\t\t\t\t\t\tquit();',
  ].join("\n");

  const updated =
    source.slice(0, startIndex) +
    replacement +
    source.slice(endIndex + endMarker.length);

  return { updated, changed: true };
}

function main() {
  const updaterFiles = getUpdaterFiles();
  if (updaterFiles.length === 0) {
    throw new Error("no Electrobun updater sources were found");
  }

  let changedFiles = 0;

  for (const updaterFile of updaterFiles) {
    const source = readFileSync(updaterFile, "utf8");
    const { updated, changed } = patchUpdaterSource(source);
    if (!changed) {
      console.log(`${LOG_PREFIX} already patched ${updaterFile}`);
      continue;
    }

    writeFileSync(updaterFile, updated);
    changedFiles += 1;
    console.log(`${LOG_PREFIX} patched ${updaterFile}`);
  }

  if (changedFiles === 0) {
    console.log(`${LOG_PREFIX} no changes were needed`);
  }
}

main();
