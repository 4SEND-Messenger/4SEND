


const KNOWN_BOT = /(bot|crawler|spider|scrapy|curl\/|wget\/|python-requests|go-http-client|java\/|libwww|headlesschrome|phantomjs|semrush|ahrefs|mj12)/i;

const HAS_DANGEROUS = /["';<>]/;
const REPLACE_DANGEROUS = /["';<>]/g;



const NATIVE_APP_UA = /^(4send|4sendmobile|expo|okhttp|cfnetwork|darwin)/i;

const botDetection = (req, res, next) => {
    ['user-agent', 'referer', 'x-forwarded-for'].forEach(h => {
        if (req.headers[h] && HAS_DANGEROUS.test(req.headers[h])) {
            req.headers[h] = req.headers[h].replace(REPLACE_DANGEROUS, "");
        }
    });
    
    
    
    const ua = String(req.headers['user-agent'] || '');
    if (ua && NATIVE_APP_UA.test(ua)) return next();
    if (ua && KNOWN_BOT.test(ua)) return res.status(403).send('Bot detected');
    if (req.headers['content-length'] > 30 * 1024 * 1024) return res.status(413).send('Too large');
    next();
};

module.exports = { botDetection };
