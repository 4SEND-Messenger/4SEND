const fs = require('fs');
const os = require('os');
const path = require('path');

// Multer пишет файл в эту папку до любой проверки. Если клиент оборвал
// загрузку или процесс упал, файл остаётся навсегда. Убираем старые файлы.
const UPLOAD_TMP_DIR = path.join(os.tmpdir(), '4send_uploads');
const MAX_AGE_MS = 30 * 60 * 1000;
const SWEEP_INTERVAL_MS = 15 * 60 * 1000;

const sweepUploads = async () => {
    let removed = 0;
    try {
        if (!fs.existsSync(UPLOAD_TMP_DIR)) return 0;
        const now = Date.now();
        const names = await fs.promises.readdir(UPLOAD_TMP_DIR);
        for (const name of names) {
            const full = path.join(UPLOAD_TMP_DIR, name);
            try {
                const stat = await fs.promises.stat(full);
                if (!stat.isFile()) continue;
                if (now - stat.mtimeMs > MAX_AGE_MS) {
                    await fs.promises.unlink(full);
                    removed += 1;
                }
            } catch {
                // файл уже удалён или занят — пропускаем
            }
        }
    } catch {
        return removed;
    }
    if (removed > 0) process.stdout.write(`[uploadCleanup] removed ${removed} stale file(s)\n`);
    return removed;
};

const startUploadCleanupJob = () => {
    sweepUploads().catch(() => {});
    setInterval(() => { sweepUploads().catch(() => {}); }, SWEEP_INTERVAL_MS);
};

module.exports = { startUploadCleanupJob, sweepUploads, UPLOAD_TMP_DIR };
