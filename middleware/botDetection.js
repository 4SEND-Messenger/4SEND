// Регулярка с флагом g запоминает позицию в lastIndex, поэтому
// .test() отвечает по-разному на один и тот же ввод. Держим две:
// одну только для проверки, другую только для замены.
const KNOWN_BOT = /(bot|crawler|spider|scrapy|curl\/|wget\/|python-requests|go-http-client|java\/|libwww|headlesschrome|phantomjs|semrush|ahrefs|mj12)/i;

const HAS_DANGEROUS = /["';<>]/;
const REPLACE_DANGEROUS = /["';<>]/g;

const botDetection = (req, res, next) => {
    ['user-agent', 'referer', 'x-forwarded-for'].forEach(h => {
        if (req.headers[h] && HAS_DANGEROUS.test(req.headers[h])) {
            req.headers[h] = req.headers[h].replace(REPLACE_DANGEROUS, "");
        }
    });
    // Запрос без User-Agent больше не блокируется: так ходят некоторые
    // браузеры с защитой приватности и серверные клиенты. Блокируем только
    // явно известных ботов и сканеры.
    const ua = String(req.headers['user-agent'] || '');
    if (ua && KNOWN_BOT.test(ua)) return res.status(403).send('Bot detected');
    if (req.headers['content-length'] > 30 * 1024 * 1024) return res.status(413).send('Too large');
    next();
};

module.exports = { botDetection };
