import { Hono } from 'hono';
import { onError, onNotFound } from './middleware/error';
import { jsonRequest } from './middleware/json-request';
import { rateLimit } from './middleware/rate-limit';
import { requestMeta } from './middleware/request-meta';
import { sameOrigin } from './middleware/same-origin';
import { securityHeaders } from './middleware/security-headers';
import { checkoutRoute } from './routes/checkout';
import { contactRoute } from './routes/contact';
import { videoRoute } from './routes/video';
import { whatsappRoute } from './routes/whatsapp';
import { scheduled } from './scheduled';
import type { AppBindings } from './types';

const app = new Hono<AppBindings>();

app.onError(onError);
app.notFound(onNotFound);

const api = new Hono<AppBindings>();

api.use('*', securityHeaders());
api.use('*', sameOrigin());
api.use('*', requestMeta());

api.get('/health', (c) => c.json({ ok: true }));

api.use('/contact', rateLimit(), jsonRequest());
api.use('/checkout/session', jsonRequest());
api.use('/checkout/resume', rateLimit(), jsonRequest());

api.route('/checkout', checkoutRoute);
api.route('/contact', contactRoute);
api.route('/whatsapp', whatsappRoute);

app.route('/api', api);
app.route('/video', videoRoute);

export default Object.assign(app, { scheduled });
