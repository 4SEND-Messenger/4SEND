// Регулярка с флагом g запоминает позицию в lastIndex, поэтому
// .test() отвечает по-разному на один и тот же ввод. Держим две:
// одну только для проверки, другую только для замены.
const HAS_DANGEROUS = /["';<>]/;
const REPLACE_DANGEROUS = /["';<>]/g;

const botDetection = (req, res, next) => {
    ['user-agent', 'referer', 'x-forwarded-for'].forEach(h => {
        if (req.headers[h] && HAS_DANGEROUS.test(req.headers[h])) {
            req.headers[h] = req.headers[h].replace(REPLACE_DANGEROUS, "");
        }
    });
    const ua = req.headers['user-agent'];
    if (!ua || ua.length < 10) return res.status(403).send('Bot detected');
    if (req.headers['content-length'] > 30 * 1024 * 1024) return res.status(413).send('Too large');
    next();
};

module.exports = { botDetection };
