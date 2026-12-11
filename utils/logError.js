// Раньше обработчики сокета молча глотали ошибки (`catch {}`),
// поэтому сбой не было видно ни в логах, ни пользователю.
const logError = (context, err) => {
    try {
        const message = err && err.message ? err.message : String(err);
        process.stderr.write(`[${context}] ${message}\n`);
    } catch {
        // логировать не удалось — молчим, чтобы не уронить обработчик
    }
};

module.exports = { logError };
